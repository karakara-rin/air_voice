pub mod audio;
pub mod config;
pub mod formatter;
pub mod paster;
pub mod stt;

use crate::audio::AudioRecorder;
use crate::config::{
    ApiKeyStatus, ApiKeys, AppSettings, ConfigStore, DictionaryEntry, HistoryItem, ToneMode,
    TriggerMode,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub struct AppState {
    pub store: ConfigStore,
    pub recorder: AudioRecorder,
    pub http_client: reqwest::Client,
    pub settings: Mutex<AppSettings>,
    pub dictionary: Mutex<Vec<DictionaryEntry>>,
    pub history: Mutex<Vec<HistoryItem>>,
    pub api_keys: Mutex<ApiKeys>,
    pub status: Mutex<String>,
    pub pipeline_generation: AtomicU64,
    pub active_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

#[derive(Clone, Serialize)]
pub struct PipelineEvent {
    pub status: String,
    pub mode: ToneMode,
    pub message: Option<String>,
}

#[derive(Serialize)]
pub struct BootstrapState {
    pub settings: AppSettings,
    pub key_status: ApiKeyStatus,
    pub dictionary: Vec<DictionaryEntry>,
    pub history: Vec<HistoryItem>,
    pub status: String,
}

#[derive(Deserialize)]
pub struct ApiKeysPatch {
    pub groq: Option<String>,
    pub openai: Option<String>,
    pub gemini: Option<String>,
}

fn emit_status(app: &AppHandle, state: &AppState, status: &str, message: Option<String>) {
    if let Ok(mut s) = state.status.lock() {
        *s = status.to_string();
    }
    let (mode, show_overlay) = state
        .settings
        .lock()
        .map(|s| (s.tone_mode.clone(), s.show_overlay))
        .unwrap_or((ToneMode::Chat, true));

    let payload = PipelineEvent {
        status: status.to_string(),
        mode,
        message,
    };
    let _ = app.emit("pipeline-status", payload);

    if show_overlay {
        if let Some(overlay) = app.get_webview_window("overlay") {
            match status {
                "recording" | "transcribing" | "formatting" | "done" | "error" | "cancelled" => {
                    if let Ok(Some(monitor)) = overlay.current_monitor() {
                        let size = monitor.size();
                        let scale = monitor.scale_factor();
                        let win_w = (360.0 * scale) as i32;
                        let win_h = (62.0 * scale) as i32;
                        let x = (size.width as i32 - win_w) / 2;
                        let y = size.height as i32 - win_h - (68.0 * scale) as i32;
                        let _ = overlay.set_position(PhysicalPosition::new(x, y));
                    }
                    let _ = overlay.show();
                }
                _ => {
                    let _ = overlay.hide();
                }
            }
        }
    }
}

fn schedule_overlay_hide(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1400)).await;
        let state = app.state::<Arc<AppState>>();
        let current = state
            .status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|_| "idle".to_string());
        if current == "done" || current == "error" || current == "cancelled" {
            emit_status(&app, &state, "idle", None);
        }
    });
}

fn start_recording_internal(app: &AppHandle, state: &Arc<AppState>) {
    if state.recorder.is_recording() {
        return;
    }
    let is_busy = state
        .status
        .lock()
        .map(|s| s.as_str() == "transcribing" || s.as_str() == "formatting")
        .unwrap_or(false);
    if is_busy {
        return;
    }
    let app_handle = app.clone();
    match state.recorder.start(move |level| {
        let _ = app_handle.emit("audio-level", level);
    }) {
        Ok(()) => emit_status(app, state, "recording", None),
        Err(e) => {
            emit_status(app, state, "error", Some(e.to_string()));
            schedule_overlay_hide(app.clone());
        }
    }
}

fn stop_and_process_internal(app: AppHandle, state: Arc<AppState>) {
    if !state.recorder.is_recording() {
        return;
    }

    let vad_enabled = state
        .settings
        .lock()
        .map(|s| s.vad_enabled)
        .unwrap_or(true);

    let recording = match state.recorder.stop(vad_enabled) {
        Ok(res) => res,
        Err(e) => {
            emit_status(&app, &state, "error", Some(e.to_string()));
            schedule_overlay_hide(app);
            return;
        }
    };

    if !recording.has_speech {
        emit_status(
            &app,
            &state,
            "error",
            Some("音声が検出されませんでした（無音スキップ）".to_string()),
        );
        schedule_overlay_hide(app);
        return;
    }

    let wav_bytes = recording.wav_bytes;
    let gen = state.pipeline_generation.fetch_add(1, Ordering::SeqCst) + 1;
    emit_status(&app, &state, "transcribing", None);

    let app_clone = app.clone();
    let state_clone = Arc::clone(&state);
    let handle = tauri::async_runtime::spawn(async move {
        let app = app_clone;
        let state = state_clone;

        let is_cancelled = || state.pipeline_generation.load(Ordering::SeqCst) != gen;

        let settings = state
            .settings
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let keys = state
            .api_keys
            .lock()
            .map(|k| k.clone())
            .unwrap_or_default();
        let dictionary = state
            .dictionary
            .lock()
            .map(|d| d.clone())
            .unwrap_or_default();

        let stt_start = Instant::now();
        let raw_text =
            match stt::transcribe_wav(&state.http_client, wav_bytes, &settings, &keys, &dictionary)
                .await
            {
                Ok(t) => t,
                Err(e) => {
                    if !is_cancelled() {
                        emit_status(&app, &state, "error", Some(e.to_string()));
                        schedule_overlay_hide(app);
                    }
                    return;
                }
            };
        let stt_ms = stt_start.elapsed().as_millis() as u64;

        if is_cancelled() {
            return;
        }

        if raw_text.trim().is_empty() {
            emit_status(&app, &state, "error", Some("音声が認識されませんでした".to_string()));
            schedule_overlay_hide(app);
            return;
        }

        emit_status(&app, &state, "formatting", None);

        let fmt_start = Instant::now();
        let formatted_text = match formatter::format_transcript(
            &state.http_client,
            &raw_text,
            &settings,
            &keys,
            &dictionary,
            None,
        )
        .await
        {
            Ok(t) if !t.trim().is_empty() => t,
            Ok(_) => raw_text.clone(),
            Err(e) => {
                if !is_cancelled() {
                    emit_status(&app, &state, "error", Some(e.to_string()));
                    schedule_overlay_hide(app);
                }
                return;
            }
        };
        let format_ms = fmt_start.elapsed().as_millis() as u64;

        if is_cancelled() {
            return;
        }

        let item = HistoryItem {
            id: format!("{}", Utc::now().timestamp_millis()),
            created_at: Utc::now().to_rfc3339(),
            raw_text,
            formatted_text: formatted_text.clone(),
            mode: settings.tone_mode.clone(),
            stt_ms,
            format_ms,
        };

        if let Ok(mut history) = state.history.lock() {
            history.insert(0, item);
            if history.len() > 100 {
                history.truncate(100);
            }
            let _ = state.store.save_history(&history);
        }
        let _ = app.emit("history-updated", ());

        if settings.auto_paste {
            let restore = settings.restore_clipboard;
            if let Err(e) = paster::paste_text(&formatted_text, restore) {
                emit_status(&app, &state, "error", Some(format!("貼り付け失敗: {e}")));
                schedule_overlay_hide(app);
                return;
            }
        }

        emit_status(&app, &state, "done", Some(formatted_text));
        schedule_overlay_hide(app);
    });

    if let Ok(mut task_guard) = state.active_task.lock() {
        if let Some(prev) = task_guard.take() {
            prev.abort();
        }
        *task_guard = Some(handle);
    }
}

fn register_hotkey(app: &AppHandle, hotkey_str: &str) -> Result<(), String> {
    let shortcut: Shortcut = hotkey_str
        .parse()
        .map_err(|e| format!("ショートカットの形式が不正です ({hotkey_str}): {e:?}"))?;

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    gs.on_shortcut(shortcut, |app_handle, _shortcut, event| {
        let state = app_handle.state::<Arc<AppState>>().inner().clone();
        let trigger_mode = state
            .settings
            .lock()
            .map(|s| s.trigger_mode.clone())
            .unwrap_or(TriggerMode::Toggle);

        match trigger_mode {
            TriggerMode::Toggle => {
                if event.state == ShortcutState::Pressed {
                    if state.recorder.is_recording() {
                        stop_and_process_internal(app_handle.clone(), state);
                    } else {
                        start_recording_internal(app_handle, &state);
                    }
                }
            }
            TriggerMode::PushToTalk => match event.state {
                ShortcutState::Pressed => start_recording_internal(app_handle, &state),
                ShortcutState::Released => stop_and_process_internal(app_handle.clone(), state),
            },
        }
    })
    .map_err(|e| format!("グローバルショートカットの登録に失敗しました: {e}"))?;

    Ok(())
}

#[tauri::command]
fn get_bootstrap_state(state: State<'_, Arc<AppState>>) -> Result<BootstrapState, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    let key_status = state
        .api_keys
        .lock()
        .map_err(|e| e.to_string())?
        .status(state.store.has_plaintext_fallback());
    let dictionary = state.dictionary.lock().map_err(|e| e.to_string())?.clone();
    let history = state.history.lock().map_err(|e| e.to_string())?.clone();
    let status = state.status.lock().map_err(|e| e.to_string())?.clone();

    Ok(BootstrapState {
        settings,
        key_status,
        dictionary,
        history,
        status,
    })
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    new_settings: AppSettings,
) -> Result<(), String> {
    if !formatter::is_valid_model_id(&new_settings.stt_model) {
        return Err("不正なSTTモデル名です".to_string());
    }
    if !formatter::is_valid_model_id(&new_settings.llm_model) {
        return Err("不正なLLMモデル名です".to_string());
    }
    let lang = new_settings.language.trim();
    if lang.len() > 16
        || !lang
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err("不正な言語コードです".to_string());
    }

    if new_settings.custom_prompts.chat.chars().count() > 4000
        || new_settings.custom_prompts.email.chars().count() > 4000
        || new_settings.custom_prompts.memo.chars().count() > 4000
    {
        return Err("カスタムプロンプトは4000文字以内で入力してください".to_string());
    }

    let old_hotkey = state
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .hotkey
        .clone();

    if old_hotkey != new_settings.hotkey {
        if let Err(err) = register_hotkey(&app, &new_settings.hotkey) {
            let _ = register_hotkey(&app, &old_hotkey);
            return Err(err);
        }
    }

    state
        .store
        .save_settings(&new_settings)
        .map_err(|e| e.to_string())?;

    let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
    *guard = new_settings;
    Ok(())
}

#[tauri::command]
fn save_api_keys(
    state: State<'_, Arc<AppState>>,
    patch: ApiKeysPatch,
) -> Result<ApiKeyStatus, String> {
    let mut keys = state.api_keys.lock().map_err(|e| e.to_string())?;
    if let Some(v) = patch.groq {
        keys.groq = if v.trim().is_empty() { None } else { Some(v.trim().to_string()) };
    }
    if let Some(v) = patch.openai {
        keys.openai = if v.trim().is_empty() { None } else { Some(v.trim().to_string()) };
    }
    if let Some(v) = patch.gemini {
        keys.gemini = if v.trim().is_empty() { None } else { Some(v.trim().to_string()) };
    }

    state.store.save_api_keys(&keys).map_err(|e| e.to_string())?;
    Ok(keys.status(state.store.has_plaintext_fallback()))
}

#[tauri::command]
fn save_dictionary(
    state: State<'_, Arc<AppState>>,
    entries: Vec<DictionaryEntry>,
) -> Result<(), String> {
    if entries.len() > 500 {
        return Err("辞書は最大500件まで登録できます".to_string());
    }
    for entry in &entries {
        if entry.word.chars().count() > 200
            || entry.reading.as_ref().is_some_and(|r| r.chars().count() > 200)
            || entry.note.as_ref().is_some_and(|n| n.chars().count() > 200)
        {
            return Err("辞書の各項目は200文字以内で入力してください".to_string());
        }
    }
    state
        .store
        .save_dictionary(&entries)
        .map_err(|e| e.to_string())?;
    let mut guard = state.dictionary.lock().map_err(|e| e.to_string())?;
    *guard = entries;
    Ok(())
}

#[tauri::command]
fn clear_history(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let mut guard = state.history.lock().map_err(|e| e.to_string())?;
    guard.clear();
    state.store.save_history(&guard).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn delete_history_item(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let mut guard = state.history.lock().map_err(|e| e.to_string())?;
    guard.retain(|item| item.id != id);
    state.store.save_history(&guard).map_err(|e| e.to_string())?;
    let _ = app.emit("history-updated", ());
    Ok(())
}

#[tauri::command]
fn toggle_recording(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let arc = state.inner().clone();
    if arc.recorder.is_recording() {
        stop_and_process_internal(app, arc);
    } else {
        start_recording_internal(&app, &arc);
    }
    Ok(())
}

#[tauri::command]
fn cancel_pipeline(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let arc = state.inner().clone();
    arc.pipeline_generation.fetch_add(1, Ordering::SeqCst);

    let was_recording = arc.recorder.is_recording();
    if was_recording {
        let _ = arc.recorder.cancel();
    }

    let mut had_task = false;
    if let Ok(mut task_guard) = arc.active_task.lock() {
        if let Some(handle) = task_guard.take() {
            handle.abort();
            had_task = true;
        }
    }

    let current_status = arc
        .status
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "idle".to_string());

    if was_recording
        || had_task
        || current_status == "recording"
        || current_status == "transcribing"
        || current_status == "formatting"
    {
        emit_status(&app, &arc, "cancelled", None);
        schedule_overlay_hide(app);
    }

    Ok(())
}

#[tauri::command]
async fn reformat_history_item(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    mode: ToneMode,
) -> Result<HistoryItem, String> {
    let raw_text = {
        let history = state.history.lock().map_err(|e| e.to_string())?;
        history
            .iter()
            .find(|h| h.id == id)
            .map(|h| h.raw_text.clone())
            .ok_or_else(|| "履歴が見つかりません".to_string())?
    };

    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    let keys = state.api_keys.lock().map_err(|e| e.to_string())?.clone();
    let dictionary = state.dictionary.lock().map_err(|e| e.to_string())?.clone();

    let fmt_start = Instant::now();
    let formatted = formatter::format_transcript(
        &state.http_client,
        &raw_text,
        &settings,
        &keys,
        &dictionary,
        Some(&mode),
    )
    .await
    .map_err(|e| e.to_string())?;
    let format_ms = fmt_start.elapsed().as_millis() as u64;

    let mut updated_item = None;
    {
        let mut history = state.history.lock().map_err(|e| e.to_string())?;
        if let Some(item) = history.iter_mut().find(|h| h.id == id) {
            item.formatted_text = formatted;
            item.mode = mode;
            item.format_ms = format_ms;
            updated_item = Some(item.clone());
        }
        let _ = state.store.save_history(&history);
    }
    let _ = app.emit("history-updated", ());

    updated_item.ok_or_else(|| "履歴の更新に失敗しました".to_string())
}

#[tauri::command]
fn copy_to_clipboard(text: String) -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_text(text).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data directory");
            let store = ConfigStore::new(data_dir).expect("Failed to initialize config store");

            let settings = store.load_settings();
            let dictionary = store.load_dictionary();
            let history = store.load_history();
            let api_keys = store.load_api_keys();

            let initial_hotkey = settings.hotkey.clone();
            let http_client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(30))
                .build()
                .expect("Failed to initialize HTTP client");

            let state = Arc::new(AppState {
                store,
                recorder: AudioRecorder::new(),
                http_client,
                settings: Mutex::new(settings),
                dictionary: Mutex::new(dictionary),
                history: Mutex::new(history),
                api_keys: Mutex::new(api_keys),
                status: Mutex::new("idle".to_string()),
                pipeline_generation: AtomicU64::new(0),
                active_task: Mutex::new(None),
            });
            app.manage(state);
            let _ = app.emit("bootstrap-ready", ());

            if let Err(e) = register_hotkey(app.handle(), &initial_hotkey) {
                eprintln!("Initial hotkey registration warning: {e}");
            }

            // System tray setup
            let open_item = MenuItem::with_id(app, "open", "Air Voice を開く", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Air Voice - 日本語音声入力");

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }

            tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            save_settings,
            save_api_keys,
            save_dictionary,
            clear_history,
            delete_history_item,
            toggle_recording,
            cancel_pipeline,
            reformat_history_item,
            copy_to_clipboard
        ])
        .run(tauri::generate_context!())
        .expect("error while running Air Voice");
}
