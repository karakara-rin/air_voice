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
        className={`flex items-center gap-3 px-4 py-2 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.12)] border backdrop-blur-md transition-colors ${
          isError
            ? "bg-red-50/95 border-red-200 text-red-900"
            : isDone
              ? "bg-emerald-50/95 border-emerald-200 text-emerald-900"
              : "bg-white/95 border-zinc-200/90 text-zinc-900"
        }`}
      >
        {isRecording && (
          <div className="flex items-center gap-0.5 h-4">
            {bars.map((v, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.max(20, Math.round(v * 100))}%` }}
                className="w-1 rounded-full bg-zinc-900 transition-all duration-75"
              />
            ))}
          </div>
        )}
        {isBusy && <Loader2 className="w-4 h-4 text-zinc-700 animate-spin" />}
        {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
        {isError && <AlertCircle className="w-4 h-4 text-red-600" />}

        <div className="text-xs font-medium tracking-wide whitespace-nowrap">
          {isRecording && "録音中..."}
          {event.status === "transcribing" && "文字起こし中..."}
          {event.status === "formatting" && "日本語整形中..."}
          {isDone && "入力完了"}
          {isError && (event.message ? event.message.slice(0, 24) : "エラー")}
        </div>

        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600">
          {TONE_LABELS[event.mode]}
        </span>
      </div>
    </div>
  );
}
