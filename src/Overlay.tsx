import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { PipelineEvent, TONE_LABELS } from "./types";

const INITIAL_BARS = [0.18, 0.22, 0.28, 0.22, 0.18];

export default function Overlay() {
  const [event, setEvent] = useState<PipelineEvent>({
    status: "recording",
    mode: "chat",
    message: null,
  });
  const [bars, setBars] = useState<number[]>(INITIAL_BARS);

  useEffect(() => {
    const unlistenStatus = listen<PipelineEvent>("pipeline-status", (e) => {
      setEvent(e.payload);
      if (e.payload.status !== "recording") {
        setBars(INITIAL_BARS);
      }
    });

    const unlistenLevel = listen<number>("audio-level", (e) => {
      const level = Math.max(0.12, Math.min(1, e.payload));
      setBars((prev) => [...prev.slice(1), level]);
    });

    return () => {
      unlistenStatus.then((fn) => fn());
      unlistenLevel.then((fn) => fn());
    };
  }, []);

  const isRecording = event.status === "recording";
  const isBusy = event.status === "transcribing" || event.status === "formatting";
  const isDone = event.status === "done";
  const isError = event.status === "error";

  return (
    <div className="h-screen w-screen flex items-center justify-center p-1 bg-transparent">
      <div
        className={`flex items-center gap-3 px-4 py-2 rounded-full shadow-2xl border backdrop-blur-md transition-colors ${
          isError
            ? "bg-rose-950/95 border-rose-500/50 text-rose-100"
            : isDone
              ? "bg-emerald-950/95 border-emerald-500/50 text-emerald-100"
              : "bg-slate-900/95 border-slate-700/80 text-slate-100"
        }`}
      >
        {isRecording && (
          <div className="flex items-center gap-0.5 h-4">
            {bars.map((v, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.max(20, Math.round(v * 100))}%` }}
                className={`w-1 rounded-full transition-all duration-75 ${
                  idx >= 2 ? "bg-indigo-400" : "bg-sky-400"
                }`}
              />
            ))}
          </div>
        )}
        {isBusy && <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />}
        {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
        {isError && <AlertCircle className="w-4 h-4 text-rose-400" />}

        <div className="text-xs font-medium tracking-wide whitespace-nowrap">
          {isRecording && "録音中..."}
          {event.status === "transcribing" && "文字起こし中..."}
          {event.status === "formatting" && "日本語整形中..."}
          {isDone && "入力完了"}
          {isError && (event.message ? event.message.slice(0, 24) : "エラー")}
        </div>

        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300">
          {TONE_LABELS[event.mode]}
        </span>
      </div>
    </div>
  );
}
