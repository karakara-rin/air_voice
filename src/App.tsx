import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BookText,
  Check,
  Copy,
  History,
  KeyRound,
  Mic,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import {
  ApiKeyStatus,
  AppSettings,
  BootstrapState,
  DictionaryEntry,
  HistoryItem,
  LLM_MODELS,
  LlmProvider,
  PipelineEvent,
  STT_MODELS,
  SttProvider,
  TONE_LABELS,
  ToneMode,
} from "./types";

type Tab = "history" | "dictionary" | "settings";

export default function App() {
  const [tab, setTab] = useState<Tab>("history");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus>({
    groq: false,
    openai: false,
    gemini: false,
  });
  const [dictionary, setDictionary] = useState<DictionaryEntry[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [status, setStatus] = useState<PipelineEvent["status"]>("idle");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  // Quick Groq key input for onboarding
  const [quickGroqKey, setQuickGroqKey] = useState("");

  // Settings form API key inputs (leave blank to keep existing)
  const [groqInput, setGroqInput] = useState("");
  const [openaiInput, setOpenaiInput] = useState("");
  const [geminiInput, setGeminiInput] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // Dictionary new entry
  const [newWord, setNewWord] = useState("");
  const [newReading, setNewReading] = useState("");
  const [newNote, setNewNote] = useState("");

  // History UI helpers
  const [expandedRaw, setExpandedRaw] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reformattingId, setReformattingId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }, []);

  const loadBootstrap = useCallback(async (retries = 10) => {
    setBootstrapError(null);
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const data = await invoke<BootstrapState>("get_bootstrap_state");
        setSettings(data.settings);
        setKeyStatus(data.key_status);
        setDictionary(data.dictionary);
        setHistory(data.history);
        setStatus((data.status as PipelineEvent["status"]) || "idle");
        return;
      } catch (err) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
        console.error("Bootstrap error:", err);
        setBootstrapError(String(err));
      }
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
    const unlistenReady = listen("bootstrap-ready", () => {
      loadBootstrap();
    });
    const unlistenStatus = listen<PipelineEvent>("pipeline-status", (e) => {
      setStatus(e.payload.status);
      setStatusMessage(e.payload.message ?? null);
    });
    const unlistenHistory = listen("history-updated", () => {
      loadBootstrap();
    });
    return () => {
      unlistenReady.then((fn) => fn());
      unlistenStatus.then((fn) => fn());
      unlistenHistory.then((fn) => fn());
    };
  }, [loadBootstrap]);

  const updateSettings = async (next: AppSettings, toastMsg?: string) => {
    setSettings(next);
    try {
      await invoke("save_settings", { newSettings: next });
      if (toastMsg) showToast(toastMsg);
    } catch (err) {
      showToast(`設定保存エラー: ${String(err)}`);
    }
  };

  const handleToneChange = (mode: ToneMode) => {
    if (!settings) return;
    updateSettings({ ...settings, tone_mode: mode });
  };

  const handleQuickGroqSave = async () => {
    if (!quickGroqKey.trim()) return;
    try {
      const nextStatus = await invoke<ApiKeyStatus>("save_api_keys", {
        patch: { groq: quickGroqKey.trim() },
      });
      setKeyStatus(nextStatus);
      setQuickGroqKey("");
      showToast("Groq APIキーを保存しました。すぐ使えます！");
    } catch (err) {
      showToast(`保存エラー: ${String(err)}`);
    }
  };

  const handleSaveKeys = async () => {
    const patch: Record<string, string> = {};
    if (groqInput.trim()) patch.groq = groqInput.trim();
    if (openaiInput.trim()) patch.openai = openaiInput.trim();
    if (geminiInput.trim()) patch.gemini = geminiInput.trim();
    try {
      const nextStatus = await invoke<ApiKeyStatus>("save_api_keys", { patch });
      setKeyStatus(nextStatus);
      setGroqInput("");
      setOpenaiInput("");
      setGeminiInput("");
      showToast("APIキーをOS資格情報ストアに保存しました");
    } catch (err) {
      showToast(`キー保存エラー: ${String(err)}`);
    }
  };

  const handleClearKey = async (provider: "groq" | "openai" | "gemini") => {
    try {
      const nextStatus = await invoke<ApiKeyStatus>("save_api_keys", {
        patch: { [provider]: "" },
      });
      setKeyStatus(nextStatus);
      showToast(`${provider.toUpperCase()} キーを削除しました`);
    } catch (err) {
      showToast(`削除エラー: ${String(err)}`);
    }
  };

  const handleAddDictionary = async () => {
    if (!newWord.trim()) return;
    const next: DictionaryEntry[] = [
      {
        id: `${Date.now()}`,
        word: newWord.trim(),
        reading: newReading.trim() || null,
        note: newNote.trim() || null,
      },
      ...dictionary,
    ];
    setDictionary(next);
    setNewWord("");
    setNewReading("");
    setNewNote("");
    await invoke("save_dictionary", { entries: next });
    showToast("辞書に追加しました");
  };

  const handleDeleteDictionary = async (id: string) => {
    const next = dictionary.filter((d) => d.id !== id);
    setDictionary(next);
    await invoke("save_dictionary", { entries: next });
  };

  const handleToggleRecord = async () => {
    try {
      await invoke("toggle_recording");
    } catch (err) {
      showToast(`録音エラー: ${String(err)}`);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await invoke("copy_to_clipboard", { text });
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleReformat = async (id: string, mode: ToneMode) => {
    setReformattingId(id);
    try {
      await invoke("reformat_history_item", { id, mode });
      await loadBootstrap();
      showToast(`「${TONE_LABELS[mode]}」で再整形しました`);
    } catch (err) {
      showToast(`再整形エラー: ${String(err)}`);
    } finally {
      setReformattingId(null);
    }
  };

  const handleClearHistory = async () => {
    await invoke("clear_history");
    setHistory([]);
    showToast("履歴をクリアしました");
  };

  if (!settings) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400 text-sm px-6 text-center">
        {bootstrapError ? (
          <>
            <p className="text-rose-400 font-medium">起動処理に失敗しました</p>
            <p className="text-xs text-slate-500 max-w-md break-all">{bootstrapError}</p>
            <button
              onClick={() => loadBootstrap()}
              className="mt-1 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
            >
              再試行
            </button>
          </>
        ) : (
          "読み込み中..."
        )}
      </div>
    );
  }

  const missingRequiredKey =
    (settings.stt_provider === "groq" && !keyStatus.groq) ||
    (settings.stt_provider === "open_ai" && !keyStatus.openai) ||
    (settings.tone_mode !== "raw" &&
      ((settings.llm_provider === "groq" && !keyStatus.groq) ||
        (settings.llm_provider === "open_ai" && !keyStatus.openai) ||
        (settings.llm_provider === "gemini" && !keyStatus.gemini)));

  const isRecording = status === "recording";
  const isBusy = status === "transcribing" || status === "formatting";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 bg-slate-800 border border-sky-500/40 text-sky-100 text-xs px-3.5 py-2 rounded-lg shadow-xl">
          {toast}
        </div>
      )}

      {/* Top Header */}
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur px-6 py-4">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-sky-500/20">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight flex items-center gap-2">
                Air Voice
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                  日本語特化 BYOK
                </span>
              </h1>
              <p className="text-xs text-slate-400">
                ショートカット:{" "}
                <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[11px]">
                  {settings.hotkey}
                </kbd>{" "}
                ({settings.trigger_mode === "toggle" ? "トグル" : "押しっぱなし"})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {statusMessage && status === "error" && (
              <span className="text-xs text-rose-400 max-w-xs truncate" title={statusMessage}>
                {statusMessage}
              </span>
            )}
            <button
              onClick={handleToggleRecord}
              disabled={isBusy}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                isRecording
                  ? "bg-rose-500 hover:bg-rose-600 text-white shadow-lg shadow-rose-500/25"
                  : "bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-lg shadow-sky-500/20"
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  録音停止して入力
                </>
              ) : isBusy ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  {status === "transcribing" ? "文字起こし中..." : "整形中..."}
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  テスト録音
                </>
              )}
            </button>
          </div>
        </div>

        {/* Tone Mode Selector */}
        <div className="max-w-4xl mx-auto mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800">
            {(Object.keys(TONE_LABELS) as ToneMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => handleToneChange(mode)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  settings.tone_mode === mode
                    ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                    : "text-slate-400 hover:text-slate-200 border border-transparent"
                }`}
              >
                {TONE_LABELS[mode]}
              </button>
            ))}
          </div>

          <nav className="flex items-center gap-1">
            <button
              onClick={() => setTab("history")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                tab === "history"
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              履歴
            </button>
            <button
              onClick={() => setTab("dictionary")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                tab === "dictionary"
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <BookText className="w-3.5 h-3.5" />
              辞書 ({dictionary.length})
            </button>
            <button
              onClick={() => setTab("settings")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                tab === "settings"
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              設定
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-6 space-y-5">
        {/* Quick 1-Key Onboarding Banner */}
        {missingRequiredKey && (
          <div className="rounded-2xl border border-sky-500/30 bg-gradient-to-r from-sky-950/60 to-indigo-950/50 p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-sky-200 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-sky-400" />
                  まずは API キーを1つ入力（10秒で完了）
                </h2>
                <p className="text-xs text-slate-300 mt-1">
                  Groq API キーを貼るだけで、文字起こし（Whisper）と日本語AI整形の両方がすぐ動きます。OpenAI / Gemini を使う場合は「設定」タブから変更できます。
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={quickGroqKey}
                onChange={(e) => setQuickGroqKey(e.target.value)}
                placeholder="gsk_..."
                className="flex-1 bg-slate-900/90 border border-slate-700 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
              />
              <button
                onClick={handleQuickGroqSave}
                className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                保存して開始
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: HISTORY */}
        {tab === "history" && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-200">
                入力履歴（直近 {history.length} 件）
              </h2>
              {history.length > 0 && (
                <button
                  onClick={handleClearHistory}
                  className="text-xs text-slate-400 hover:text-rose-400 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  すべて削除
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
                <p className="text-sm text-slate-400">まだ音声入力の履歴がありません</p>
                <p className="text-xs text-slate-500">
                  任意のアプリで{" "}
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                    {settings.hotkey}
                  </kbd>{" "}
                  を押して話すと、自動で整形＆カーソル位置に貼り付けられます。
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          {TONE_LABELS[item.mode]}
                        </span>
                        <span>
                          STT {item.stt_ms}ms / 整形 {item.format_ms}ms
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            setExpandedRaw((p) => ({ ...p, [item.id]: !p[item.id] }))
                          }
                          className="hover:text-slate-200 cursor-pointer"
                        >
                          {expandedRaw[item.id] ? "認識原文を隠す" : "認識原文を見る"}
                        </button>
                        <button
                          onClick={() => handleCopy(item.id, item.formatted_text)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              コピー済み
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              コピー
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <p className="text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                      {item.formatted_text}
                    </p>

                    {expandedRaw[item.id] && (
                      <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 text-xs text-slate-400">
                        <span className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                          STT 原文
                        </span>
                        {item.raw_text}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/60">
                      <span className="text-[11px] text-slate-500 mr-1">別モードで再整形:</span>
                      {(["chat", "email", "memo"] as ToneMode[]).map((m) => (
                        <button
                          key={m}
                          disabled={reformattingId === item.id}
                          onClick={() => handleReformat(item.id, m)}
                          className="text-[11px] px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 cursor-pointer disabled:opacity-50"
                        >
                          {TONE_LABELS[m]}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: DICTIONARY */}
        {tab === "dictionary" && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-200">
                  固有名詞・専門用語辞書
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  登録した単語は Whisper の音声認識プロンプトと、LLM 日本語整形の両方に自動注入されます。
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  placeholder="表記（例: Tauri / GroupKFold）"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
                <input
                  value={newReading}
                  onChange={(e) => setNewReading(e.target.value)}
                  placeholder="読み・誤認識例（例: タウリ）"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
                <div className="flex gap-2">
                  <input
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="補足（任意）"
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                  />
                  <button
                    onClick={handleAddDictionary}
                    className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    追加
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {dictionary.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  辞書はまだ空です。よく使う技術用語・人名・サービス名を追加してください。
                </p>
              ) : (
                dictionary.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-100">{entry.word}</span>
                      {entry.reading && (
                        <span className="text-slate-400">({entry.reading})</span>
                      )}
                      {entry.note && (
                        <span className="text-slate-500 text-[11px]">— {entry.note}</span>
                      )}
                    </div>
                    <button
                      onClick={() => handleDeleteDictionary(entry.id)}
                      className="text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* TAB 3: SETTINGS */}
        {tab === "settings" && (
          <section className="space-y-5">
            {/* API Keys */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-200">API キー（BYOK）</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  キーは OS の資格情報ストアに安全に保存され、外部サーバーには送信されません。
                </p>
                {keyStatus.using_plaintext_fallback && (
                  <p className="text-xs text-amber-300 bg-amber-950/50 border border-amber-500/30 rounded-lg px-3 py-2 mt-2">
                    注意: OS の資格情報ストアを利用できないため、ローカル設定ディレクトリ内の制限付きファイル（0600）に保存されています。
                  </p>
                )}
              </div>

              <div className="space-y-3">
                {(
                  [
                    { id: "groq", label: "Groq API Key", placeholder: "gsk_...", value: groqInput, setValue: setGroqInput, active: keyStatus.groq },
                    { id: "openai", label: "OpenAI API Key", placeholder: "sk-...", value: openaiInput, setValue: setOpenaiInput, active: keyStatus.openai },
                    { id: "gemini", label: "Gemini API Key", placeholder: "AIza...", value: geminiInput, setValue: setGeminiInput, active: keyStatus.gemini },
                  ] as const
                ).map((item) => (
                  <div key={item.id} className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="w-40 flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-200">{item.label}</span>
                      {item.active && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          設定済
                        </span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={item.value}
                      onChange={(e) => item.setValue(e.target.value)}
                      placeholder={item.active ? "変更する場合のみ入力" : item.placeholder}
                      className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                    />
                    {item.active && (
                      <button
                        onClick={() => handleClearKey(item.id)}
                        className="text-xs text-slate-400 hover:text-rose-400 px-2 py-1 cursor-pointer"
                      >
                        削除
                      </button>
                    )}
                  </div>
                ))}
                <div className="flex justify-end">
                  <button
                    onClick={handleSaveKeys}
                    className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
                  >
                    APIキーを保存
                  </button>
                </div>
              </div>
            </div>

            {/* Providers & Models */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
              <h2 className="text-sm font-semibold text-slate-200">音声認識・整形モデル</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">STT（音声認識）プロバイダ</label>
                  <select
                    value={settings.stt_provider}
                    onChange={(e) => {
                      const p = e.target.value as SttProvider;
                      updateSettings(
                        { ...settings, stt_provider: p, stt_model: STT_MODELS[p][0].value },
                        "STTプロバイダを更新しました"
                      );
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="groq">Groq Whisper（最速・低価格）</option>
                    <option value="open_ai">OpenAI Whisper</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">STT モデル</label>
                  <select
                    value={settings.stt_model}
                    onChange={(e) =>
                      updateSettings({ ...settings, stt_model: e.target.value }, "STTモデルを更新しました")
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                  >
                    {STT_MODELS[settings.stt_provider].map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">LLM（日本語整形）プロバイダ</label>
                  <select
                    value={settings.llm_provider}
                    onChange={(e) => {
                      const p = e.target.value as LlmProvider;
                      updateSettings(
                        { ...settings, llm_provider: p, llm_model: LLM_MODELS[p][0].value },
                        "LLMプロバイダを更新しました"
                      );
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="groq">Groq（Llama 3.3）</option>
                    <option value="open_ai">OpenAI（GPT-4o mini / 4.1 mini）</option>
                    <option value="gemini">Google Gemini（2.5 Flash）</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">LLM モデル</label>
                  <select
                    value={settings.llm_model}
                    onChange={(e) =>
                      updateSettings({ ...settings, llm_model: e.target.value }, "LLMモデルを更新しました")
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                  >
                    {LLM_MODELS[settings.llm_provider].map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Hotkey & Behavior */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
              <h2 className="text-sm font-semibold text-slate-200">ショートカット・動作</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">グローバルショートカット</label>
                  <input
                    value={settings.hotkey}
                    onChange={(e) => setSettings({ ...settings, hotkey: e.target.value })}
                    onBlur={() => updateSettings(settings, "ショートカットを更新しました")}
                    placeholder="Ctrl+Shift+Space"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs text-slate-400">トリガー方式</label>
                  <select
                    value={settings.trigger_mode}
                    onChange={(e) =>
                      updateSettings(
                        { ...settings, trigger_mode: e.target.value as AppSettings["trigger_mode"] },
                        "トリガー方式を更新しました"
                      )
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="toggle">トグル（押して開始 / もう一度で停止）</option>
                    <option value="push_to_talk">プッシュ・トゥ・トーク（押しっぱなし）</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-5 pt-1 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.auto_paste}
                    onChange={(e) =>
                      updateSettings({ ...settings, auto_paste: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                  カーソル位置へ自動貼り付け（Ctrl+V）
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.restore_clipboard}
                    onChange={(e) =>
                      updateSettings({ ...settings, restore_clipboard: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                  貼り付け後に元のクリップボードを復元
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.show_overlay}
                    onChange={(e) =>
                      updateSettings({ ...settings, show_overlay: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                  録音ステータスをフローティング表示
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.vad_enabled}
                    onChange={(e) =>
                      updateSettings({ ...settings, vad_enabled: e.target.checked })
                    }
                    className="accent-sky-500"
                  />
                  無音カット（VAD）を有効にする
                </label>
              </div>
            </div>

            {/* Custom Prompts */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <h2 className="text-sm font-semibold text-slate-200">文体プロンプトのカスタマイズ</h2>
              {(["chat", "email", "memo"] as const).map((m) => (
                <div key={m} className="space-y-1">
                  <label className="text-xs text-slate-400">{TONE_LABELS[m]} モード指示</label>
                  <textarea
                    rows={2}
                    value={settings.custom_prompts[m]}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        custom_prompts: { ...settings.custom_prompts, [m]: e.target.value },
                      })
                    }
                    onBlur={() => updateSettings(settings, "プロンプトを保存しました")}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs leading-relaxed"
                  />
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
