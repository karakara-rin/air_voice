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
        className={`flex items-center gap-2.5 px-3.5 py-1.5 rounded-full shadow-[0_10px_28px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] border backdrop-blur-2xl transition-colors ${
          isError
            ? "bg-[#FFF5F5]/95 border-[#FF3B30]/25 text-[#1D1D1F]"
            : isDone
              ? "bg-white/95 border-[#34C759]/30 text-[#1D1D1F]"
              : "bg-white/92 border-black/[0.08] text-[#1D1D1F]"
        }`}
      >
        {isRecording && (
          <div className="flex items-center gap-0.5 h-3.5">
            {bars.map((v, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.max(22, Math.round(v * 100))}%` }}
                className="w-[3px] rounded-full bg-[#FF3B30] transition-all duration-75"
              />
            ))}
          </div>
        )}
        {isBusy && <Loader2 className="w-3.5 h-3.5 text-[#007AFF] animate-spin" />}
        {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-[#34C759]" />}
        {isError && <AlertCircle className="w-3.5 h-3.5 text-[#FF3B30]" />}

        <div className="text-[12px] font-medium tracking-tight whitespace-nowrap">
          {isRecording && "録音中..."}
          {event.status === "transcribing" && "文字起こし中..."}
          {event.status === "formatting" && "日本語整形中..."}
          {isDone && "入力完了"}
          {isError && (event.message ? event.message.slice(0, 24) : "エラー")}
        </div>

        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-black/[0.05] text-[#6E6E73]">
          {TONE_LABELS[event.mode]}
        </span>
      </div>
    </div>
  );
}
