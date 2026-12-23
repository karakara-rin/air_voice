use anyhow::{Context, Result};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SttProvider {
    Groq,
    OpenAi,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LlmProvider {
    Groq,
    OpenAi,
    Gemini,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ToneMode {
    Chat,
    Email,
    Memo,
    Raw,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TriggerMode {
    Toggle,
    PushToTalk,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomPrompts {
    pub chat: String,
    pub email: String,
    pub memo: String,
}

impl Default for CustomPrompts {
    fn default() -> Self {
        Self {
            chat: "SlackやLINE等のチャット向け。自然で親しみやすい文体にし、語尾は元の話者のニュアンス（「〜です」「〜だね」等）を尊重して簡潔に整える。".to_string(),
            email: "ビジネスメール向け。丁寧な敬語（「お世話になっております」「ご確認いただけますと幸いです」等）と適切な改行で整える。".to_string(),
            memo: "議事録・メモ向け。要点を整理し、必要に応じて箇条書き（「・」）や見出しを使って読みやすく構造化する。".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub stt_provider: SttProvider,
    pub stt_model: String,
    pub llm_provider: LlmProvider,
    pub llm_model: String,
    pub tone_mode: ToneMode,
    pub hotkey: String,
    pub trigger_mode: TriggerMode,
    pub auto_paste: bool,
    pub restore_clipboard: bool,
    pub show_overlay: bool,
    #[serde(default = "default_true")]
    pub vad_enabled: bool,
    pub language: String,
    pub custom_prompts: CustomPrompts,
}

fn default_true() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            stt_provider: SttProvider::Groq,
            stt_model: "whisper-large-v3-turbo".to_string(),
            llm_provider: LlmProvider::Groq,
            llm_model: "llama-3.3-70b-versatile".to_string(),
            tone_mode: ToneMode::Chat,
            hotkey: "Ctrl+Shift+Space".to_string(),
            trigger_mode: TriggerMode::Toggle,
            auto_paste: true,
            restore_clipboard: true,
            show_overlay: true,
            vad_enabled: true,
            language: "ja".to_string(),
            custom_prompts: CustomPrompts::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictionaryEntry {
    pub id: String,
    pub word: String,
    pub reading: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryItem {
    pub id: String,
    pub created_at: String,
    pub raw_text: String,
    pub formatted_text: String,
    pub mode: ToneMode,
    pub stt_ms: u64,
    pub format_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ApiKeys {
    pub groq: Option<String>,
    pub openai: Option<String>,
    pub gemini: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ApiKeyStatus {
    pub groq: bool,
    pub openai: bool,
    pub gemini: bool,
    #[serde(default)]
    pub using_plaintext_fallback: bool,
}

impl ApiKeys {
    pub fn status(&self, using_plaintext_fallback: bool) -> ApiKeyStatus {
        ApiKeyStatus {
            groq: self.groq.as_deref().is_some_and(|s| !s.trim().is_empty()),
            openai: self.openai.as_deref().is_some_and(|s| !s.trim().is_empty()),
            gemini: self.gemini.as_deref().is_some_and(|s| !s.trim().is_empty()),
            using_plaintext_fallback,
        }
    }
}

pub struct ConfigStore {
    data_dir: PathBuf,
}

impl ConfigStore {
    pub fn new(data_dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&data_dir).context("Failed to create app data directory")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&data_dir, fs::Permissions::from_mode(0o700));
        }
        Ok(Self { data_dir })
    }

    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    fn dictionary_path(&self) -> PathBuf {
        self.data_dir.join("dictionary.json")
    }

    fn history_path(&self) -> PathBuf {
        self.data_dir.join("history.json")
    }

    fn fallback_keys_path(&self) -> PathBuf {
        self.data_dir.join("keys.json")
    }

    pub fn load_settings(&self) -> AppSettings {
        read_json_or_default(&self.settings_path())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        write_json(&self.settings_path(), settings)
    }

    pub fn load_dictionary(&self) -> Vec<DictionaryEntry> {
        read_json_or_default(&self.dictionary_path())
    }

    pub fn save_dictionary(&self, entries: &[DictionaryEntry]) -> Result<()> {
        write_json(&self.dictionary_path(), &entries)
    }

    pub fn load_history(&self) -> Vec<HistoryItem> {
        read_json_or_default(&self.history_path())
    }

    pub fn save_history(&self, items: &[HistoryItem]) -> Result<()> {
        // Keep latest 100 entries
        let trimmed: Vec<&HistoryItem> = items.iter().take(100).collect();
        write_json(&self.history_path(), &trimmed)
    }

    pub fn load_api_keys(&self) -> ApiKeys {
        let mut keys = ApiKeys {
            groq: get_keyring("groq_api_key"),
            openai: get_keyring("openai_api_key"),
            gemini: get_keyring("gemini_api_key"),
        };

        // Fallback if OS keyring is unavailable (e.g., headless Linux)
        let fallback: ApiKeys = read_json_or_default(&self.fallback_keys_path());
        if keys.groq.is_none() {
            keys.groq = fallback.groq;
        }
        if keys.openai.is_none() {
            keys.openai = fallback.openai;
        }
        if keys.gemini.is_none() {
            keys.gemini = fallback.gemini;
        }
        keys
    }

    pub fn save_api_keys(&self, keys: &ApiKeys) -> Result<()> {
        let mut fallback = ApiKeys::default();

        if !set_or_delete_keyring("groq_api_key", keys.groq.as_deref()) {
            fallback.groq = clean_opt(keys.groq.as_deref());
        }
        if !set_or_delete_keyring("openai_api_key", keys.openai.as_deref()) {
            fallback.openai = clean_opt(keys.openai.as_deref());
        }
        if !set_or_delete_keyring("gemini_api_key", keys.gemini.as_deref()) {
            fallback.gemini = clean_opt(keys.gemini.as_deref());
        }

        if fallback.groq.is_some() || fallback.openai.is_some() || fallback.gemini.is_some() {
            write_json(&self.fallback_keys_path(), &fallback)?;
        } else if self.fallback_keys_path().exists() {
            let _ = fs::remove_file(self.fallback_keys_path());
        }

        Ok(())
    }

    pub fn has_plaintext_fallback(&self) -> bool {
        self.fallback_keys_path().exists()
    }
}

fn clean_opt(val: Option<&str>) -> Option<String> {
    val.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn get_keyring(account: &str) -> Option<String> {
    let entry = Entry::new("air_voice", account).ok()?;
    entry.get_password().ok().filter(|s| !s.trim().is_empty())
}

fn set_or_delete_keyring(account: &str, value: Option<&str>) -> bool {
    let Ok(entry) = Entry::new("air_voice", account) else {
        return false;
    };
    match clean_opt(value) {
        Some(v) => entry.set_password(&v).is_ok(),
        None => {
            let _ = entry.delete_credential();
            true
        }
    }
}

fn read_json_or_default<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let data = serde_json::to_string_pretty(value)?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(data.as_bytes())?;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        fs::write(path, data)?;
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn test_config_store_restrictive_permissions() {
        let dir = std::env::temp_dir().join(format!("air_voice_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        let store = ConfigStore::new(dir.clone()).unwrap();
        let dir_mode = fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700);

        store.save_settings(&AppSettings::default()).unwrap();
        let file_mode = fs::metadata(dir.join("settings.json"))
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(file_mode, 0o600);

        let _ = fs::remove_dir_all(&dir);
    }
}
