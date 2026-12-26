import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AudioLines,
  BookText,
  Check,
  Copy,
  History,
  KeyRound,
  Mic,
  Plus,
  RefreshCw,
  Settings,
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
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-white text-[#6E6E73] text-[13px] px-6 text-center">
        {bootstrapError ? (
          <>
            <p className="text-[#FF3B30] font-medium">起動処理に失敗しました</p>
            <p className="text-[12px] text-[#6E6E73] max-w-md break-all">{bootstrapError}</p>
            <button
              onClick={() => loadBootstrap()}
              className="mt-1 px-3.5 py-1.5 rounded-[7px] bg-[#007AFF] hover:bg-[#0066D6] text-white text-[12px] font-medium transition-colors cursor-pointer"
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
    <div className="min-h-screen bg-white text-[#1D1D1F] flex flex-col">
      {/* Toast (macOS HUD style) */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#1D1D1F]/92 backdrop-blur-xl text-white text-[12px] font-medium px-3.5 py-2 rounded-[8px] shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
          {toast}
        </div>
      )}

      {/* Unified Toolbar Header */}
      <header className="sticky top-0 z-30 border-b border-black/[0.08] bg-white/85 backdrop-blur-xl px-6 pt-3.5 pb-3">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-[9px] bg-[#1D1D1F] flex items-center justify-center text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)]">
              <AudioLines className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F] leading-tight">
                Air Voice
              </h1>
              <p className="text-[11px] text-[#6E6E73] mt-0.5 flex items-center gap-1.5">
                <kbd className="px-1.5 py-[1px] rounded-[4px] bg-[#F5F5F7] border border-black/[0.08] text-[#1D1D1F] font-mono text-[10px]">
                  {settings.hotkey}
                </kbd>
                <span>{settings.trigger_mode === "toggle" ? "トグル" : "押しっぱなし"}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {statusMessage && status === "error" && (
              <span className="text-[12px] text-[#FF3B30] max-w-xs truncate" title={statusMessage}>
                {statusMessage}
              </span>
            )}
            <button
              onClick={handleToggleRecord}
              disabled={isBusy}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                isRecording
                  ? "bg-[#FF3B30] hover:bg-[#E0352B] text-white"
                  : "bg-[#007AFF] hover:bg-[#0066D6] text-white"
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  録音停止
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

        {/* Segmented Control & Navigation */}
        <div className="max-w-3xl mx-auto mt-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center bg-black/[0.05] p-[2px] rounded-[8px]">
            {(Object.keys(TONE_LABELS) as ToneMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => handleToneChange(mode)}
                className={`px-3 py-[4px] rounded-[6px] text-[12px] font-medium transition-all cursor-pointer ${
                  settings.tone_mode === mode
                    ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_0.5px_rgba(0,0,0,0.04)]"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                {TONE_LABELS[mode]}
              </button>
            ))}
          </div>

          <nav className="flex items-center gap-1">
            <button
              onClick={() => setTab("history")}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] text-[12px] font-medium cursor-pointer transition-colors ${
                tab === "history"
                  ? "bg-black/[0.06] text-[#1D1D1F]"
                  : "text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.03]"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              履歴
            </button>
            <button
              onClick={() => setTab("dictionary")}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] text-[12px] font-medium cursor-pointer transition-colors ${
                tab === "dictionary"
                  ? "bg-black/[0.06] text-[#1D1D1F]"
                  : "text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.03]"
              }`}
            >
              <BookText className="w-3.5 h-3.5" />
              辞書
              {dictionary.length > 0 && (
                <span className="text-[11px] text-[#86868B] tabular-nums">
                  {dictionary.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setTab("settings")}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] text-[12px] font-medium cursor-pointer transition-colors ${
                tab === "settings"
                  ? "bg-black/[0.06] text-[#1D1D1F]"
                  : "text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.03]"
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              設定
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-6 py-6 space-y-6">
        {/* Quick 1-Key Onboarding Banner */}
        {missingRequiredKey && (
          <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-[8px] bg-white border border-black/[0.06] flex items-center justify-center text-[#1D1D1F] shrink-0 mt-0.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-[13px] font-semibold text-[#1D1D1F]">
                  Groq API キーを設定
                </h2>
                <p className="text-[12px] text-[#6E6E73] mt-0.5 leading-relaxed">
                  キーを入力すると文字起こしと日本語整形が利用できます。OpenAI / Gemini は「設定」から切り替えられます。
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={quickGroqKey}
                onChange={(e) => setQuickGroqKey(e.target.value)}
                placeholder="gsk_..."
                className="flex-1 bg-white border border-black/[0.12] rounded-[7px] px-3 py-1.5 text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
              />
              <button
                onClick={handleQuickGroqSave}
                className="px-3.5 py-1.5 rounded-[7px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[12px] transition-colors cursor-pointer"
              >
                保存して開始
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: HISTORY */}
        {tab === "history" && (
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[13px] font-semibold text-[#1D1D1F]">
                入力履歴
                <span className="ml-1.5 font-normal text-[#6E6E73] tabular-nums">
                  {history.length}
                </span>
              </h2>
              {history.length > 0 && (
                <button
                  onClick={handleClearHistory}
                  className="text-[12px] text-[#6E6E73] hover:text-[#FF3B30] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  すべて削除
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/50 px-6 py-12 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-white border border-black/[0.06] flex items-center justify-center mx-auto text-[#86868B] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  <Mic className="w-4 h-4" />
                </div>
                <p className="text-[13px] font-medium text-[#1D1D1F]">
                  まだ音声入力の履歴がありません
                </p>
                <p className="text-[12px] text-[#6E6E73] leading-relaxed">
                  任意のアプリで{" "}
                  <kbd className="px-1.5 py-[1px] rounded-[4px] bg-white border border-black/[0.08] text-[#1D1D1F] font-mono text-[11px]">
                    {settings.hotkey}
                  </kbd>{" "}
                  を押して話すと、自動で整形・貼り付けされます。
                </p>
              </div>
            ) : (
              <div className="rounded-[10px] border border-black/[0.08] bg-white divide-y divide-black/[0.06]">
                {history.map((item) => (
                  <div key={item.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E6E73]">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-[2px] rounded-[5px] bg-[#F5F5F7] text-[#1D1D1F] font-medium">
                          {TONE_LABELS[item.mode]}
                        </span>
                        <span className="tabular-nums text-[#86868B]">
                          STT {item.stt_ms}ms · 整形 {item.format_ms}ms
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          onClick={() =>
                            setExpandedRaw((p) => ({ ...p, [item.id]: !p[item.id] }))
                          }
                          className="text-[#6E6E73] hover:text-[#1D1D1F] transition-colors cursor-pointer"
                        >
                          {expandedRaw[item.id] ? "原文を隠す" : "原文を見る"}
                        </button>
                        <button
                          onClick={() => handleCopy(item.id, item.formatted_text)}
                          className="flex items-center gap-1 px-2 py-1 rounded-[6px] bg-[#F5F5F7] hover:bg-black/[0.08] text-[#1D1D1F] font-medium transition-colors cursor-pointer"
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check className="w-3 h-3 text-[#34C759]" />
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

                    <p className="text-[13.5px] text-[#1D1D1F] whitespace-pre-wrap leading-relaxed">
                      {item.formatted_text}
                    </p>

                    {expandedRaw[item.id] && (
                      <div className="rounded-[7px] bg-[#F5F5F7] border border-black/[0.06] p-2.5 text-[12px] text-[#6E6E73]">
                        <span className="text-[10px] font-medium text-[#86868B] block mb-1">
                          STT 原文
                        </span>
                        {item.raw_text}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1 pt-1">
                      <span className="text-[11px] text-[#86868B] mr-1">再整形:</span>
                      {(["chat", "email", "memo"] as ToneMode[]).map((m) => (
                        <button
                          key={m}
                          disabled={reformattingId === item.id}
                          onClick={() => handleReformat(item.id, m)}
                          className="text-[11px] px-2 py-0.5 rounded-[5px] text-[#007AFF] hover:bg-[#007AFF]/10 transition-colors cursor-pointer disabled:opacity-50"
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
          <section className="space-y-6">
            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                単語を追加
              </h2>
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 p-3.5 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    placeholder="表記（例: Tauri / GroupKFold）"
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1.5 text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                  />
                  <input
                    value={newReading}
                    onChange={(e) => setNewReading(e.target.value)}
                    placeholder="読み・誤認識例（例: タウリ）"
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1.5 text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                  />
                  <div className="flex gap-2">
                    <input
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      placeholder="補足（任意）"
                      className="flex-1 bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1.5 text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                    />
                    <button
                      onClick={handleAddDictionary}
                      className="px-3 py-1.5 rounded-[7px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[12px] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      追加
                    </button>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#86868B] px-1 mt-1.5">
                登録した単語は Whisper の音声認識プロンプトと、LLM 日本語整形の両方に反映されます。
              </p>
            </div>

            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                登録済み
                <span className="ml-1.5 font-normal text-[#6E6E73] tabular-nums">
                  {dictionary.length}
                </span>
              </h2>
              {dictionary.length === 0 ? (
                <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/50 py-10 text-center">
                  <p className="text-[12px] text-[#6E6E73]">
                    辞書はまだ空です。よく使う技術用語・人名・サービス名を追加してください。
                  </p>
                </div>
              ) : (
                <div className="rounded-[10px] border border-black/[0.08] bg-white divide-y divide-black/[0.06]">
                  {dictionary.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between px-4 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="font-medium text-[#1D1D1F]">{entry.word}</span>
                        {entry.reading && (
                          <span className="text-[#6E6E73] text-[12px]">({entry.reading})</span>
                        )}
                        {entry.note && (
                          <span className="text-[#86868B] text-[11px]">— {entry.note}</span>
                        )}
                      </div>
                      <button
                        onClick={() => handleDeleteDictionary(entry.id)}
                        className="text-[#86868B] hover:text-[#FF3B30] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: SETTINGS (macOS System Settings Grouped Inset Style) */}
        {tab === "settings" && (
          <section className="space-y-6">
            {/* API Keys */}
            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                API キー（BYOK）
              </h2>
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 divide-y divide-black/[0.06]">
                {(
                  [
                    { id: "groq", label: "Groq API Key", placeholder: "gsk_...", value: groqInput, setValue: setGroqInput, active: keyStatus.groq },
                    { id: "openai", label: "OpenAI API Key", placeholder: "sk-...", value: openaiInput, setValue: setOpenaiInput, active: keyStatus.openai },
                    { id: "gemini", label: "Gemini API Key", placeholder: "AIza...", value: geminiInput, setValue: setGeminiInput, active: keyStatus.gemini },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5"
                  >
                    <div className="flex items-center gap-2 sm:w-44 shrink-0">
                      <span className="text-[13px] text-[#1D1D1F]">{item.label}</span>
                      {item.active && (
                        <span className="text-[10px] font-medium px-1.5 py-[1px] rounded-[4px] bg-[#34C759]/15 text-[#248A3D]">
                          設定済
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-1 sm:max-w-sm">
                      <input
                        type="password"
                        value={item.value}
                        onChange={(e) => item.setValue(e.target.value)}
                        placeholder={item.active ? "変更する場合のみ入力" : item.placeholder}
                        className="flex-1 bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                      />
                      {item.active && (
                        <button
                          onClick={() => handleClearKey(item.id)}
                          className="text-[12px] text-[#FF3B30] hover:opacity-75 px-1.5 py-1 transition-opacity cursor-pointer"
                        >
                          削除
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                <div className="flex justify-end px-4 py-2.5">
                  <button
                    onClick={handleSaveKeys}
                    className="px-3.5 py-1.5 rounded-[7px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[12px] transition-colors cursor-pointer"
                  >
                    APIキーを保存
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[#86868B] px-1 mt-1.5">
                キーは OS の資格情報ストアに保存され、外部サーバーには送信されません。
              </p>
              {keyStatus.using_plaintext_fallback && (
                <p className="text-[11px] text-[#B25000] bg-[#FF9500]/10 border border-[#FF9500]/25 rounded-[8px] px-3 py-2 mt-2">
                  注意: OS の資格情報ストアを利用できないため、ローカル設定ディレクトリ内の制限付きファイル（0600）に保存されています。
                </p>
              )}
            </div>

            {/* Providers & Models */}
            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                音声認識・整形モデル
              </h2>
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 divide-y divide-black/[0.06]">
                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">STT（音声認識）プロバイダ</label>
                  <select
                    value={settings.stt_provider}
                    onChange={(e) => {
                      const p = e.target.value as SttProvider;
                      updateSettings(
                        { ...settings, stt_provider: p, stt_model: STT_MODELS[p][0].value },
                        "STTプロバイダを更新しました"
                      );
                    }}
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  >
                    <option value="groq">Groq Whisper（最速・低価格）</option>
                    <option value="open_ai">OpenAI Whisper</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">STT モデル</label>
                  <select
                    value={settings.stt_model}
                    onChange={(e) =>
                      updateSettings({ ...settings, stt_model: e.target.value }, "STTモデルを更新しました")
                    }
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  >
                    {STT_MODELS[settings.stt_provider].map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">LLM（日本語整形）プロバイダ</label>
                  <select
                    value={settings.llm_provider}
                    onChange={(e) => {
                      const p = e.target.value as LlmProvider;
                      updateSettings(
                        { ...settings, llm_provider: p, llm_model: LLM_MODELS[p][0].value },
                        "LLMプロバイダを更新しました"
                      );
                    }}
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  >
                    <option value="groq">Groq（Llama 3.3）</option>
                    <option value="open_ai">OpenAI（GPT-4o mini / 4.1 mini）</option>
                    <option value="gemini">Google Gemini（2.5 Flash）</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">LLM モデル</label>
                  <select
                    value={settings.llm_model}
                    onChange={(e) =>
                      updateSettings({ ...settings, llm_model: e.target.value }, "LLMモデルを更新しました")
                    }
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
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
            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                ショートカット・動作
              </h2>
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 divide-y divide-black/[0.06]">
                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">グローバルショートカット</label>
                  <input
                    value={settings.hotkey}
                    onChange={(e) => setSettings({ ...settings, hotkey: e.target.value })}
                    onBlur={() => updateSettings(settings, "ショートカットを更新しました")}
                    placeholder="Ctrl+Shift+Space"
                    className="w-48 bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] font-mono text-[#1D1D1F] text-right focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <label className="text-[13px] text-[#1D1D1F]">トリガー方式</label>
                  <select
                    value={settings.trigger_mode}
                    onChange={(e) =>
                      updateSettings(
                        { ...settings, trigger_mode: e.target.value as AppSettings["trigger_mode"] },
                        "トリガー方式を更新しました"
                      )
                    }
                    className="bg-white border border-black/[0.12] rounded-[7px] px-2.5 py-1 text-[12px] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  >
                    <option value="toggle">トグル（押して開始 / もう一度で停止）</option>
                    <option value="push_to_talk">プッシュ・トゥ・トーク（押しっぱなし）</option>
                  </select>
                </div>

                {(
                  [
                    {
                      key: "auto_paste",
                      label: "カーソル位置へ自動貼り付け（Ctrl+V）",
                      checked: settings.auto_paste,
                    },
                    {
                      key: "restore_clipboard",
                      label: "貼り付け後に元のクリップボードを復元",
                      checked: settings.restore_clipboard,
                    },
                    {
                      key: "show_overlay",
                      label: "録音ステータスをフローティング表示",
                      checked: settings.show_overlay,
                    },
                    {
                      key: "vad_enabled",
                      label: "無音カット（VAD）を有効にする",
                      checked: settings.vad_enabled,
                    },
                  ] as const
                ).map((toggle) => (
                  <div
                    key={toggle.key}
                    className="flex items-center justify-between gap-4 px-4 py-2.5"
                  >
                    <span className="text-[13px] text-[#1D1D1F]">{toggle.label}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={toggle.checked}
                      onClick={() =>
                        updateSettings({ ...settings, [toggle.key]: !toggle.checked })
                      }
                      className={`relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        toggle.checked ? "bg-[#34C759]" : "bg-black/[0.16]"
                      }`}
                    >
                      <span
                        className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform ${
                          toggle.checked ? "translate-x-[16px]" : "translate-x-[2px]"
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Custom Prompts */}
            <div>
              <h2 className="text-[13px] font-semibold text-[#1D1D1F] px-1 mb-1.5">
                文体プロンプトのカスタマイズ
              </h2>
              <div className="rounded-[10px] border border-black/[0.08] bg-[#F5F5F7]/70 divide-y divide-black/[0.06]">
                {(["chat", "email", "memo"] as const).map((m) => (
                  <div key={m} className="p-4 space-y-1.5">
                    <label className="text-[12px] font-medium text-[#6E6E73]">
                      {TONE_LABELS[m]} モード指示
                    </label>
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
                      className="w-full bg-white border border-black/[0.12] rounded-[7px] px-3 py-2 text-[12px] text-[#1D1D1F] leading-relaxed focus:outline-none focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20"
                    />
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
