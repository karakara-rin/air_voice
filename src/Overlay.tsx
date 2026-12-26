import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AlertCircle, CheckCircle2, Loader2, Slash, Square, X } from "lucide-react";
import { PipelineEvent, TONE_LABELS } from "./types";

const INITIAL_BARS = [0.18, 0.24, 0.3, 0.26, 0.22, 0.28, 0.2, 0.16];

function formatShortTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function Overlay() {
  const [event, setEvent] = useState<PipelineEvent>({
    status: "recording",
    mode: "chat",
    message: null,
  });
  const [bars, setBars] = useState<number[]>(INITIAL_BARS);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const unlistenStatus = listen<PipelineEvent>("pipeline-status", (e) => {
      setEvent(e.payload);
      if (e.payload.status !== "recording") {
        setBars(INITIAL_BARS);
      }
    });

    const unlistenLevel = listen<number>("audio-level", (e) => {
      const level = Math.max(0.14, Math.min(1, e.payload));
      setBars((prev) => [...prev.slice(1), level]);
    });

    return () => {
      unlistenStatus.then((fn) => fn());
      unlistenLevel.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (event.status !== "recording") {
      setElapsedSec(0);
      return;
    }
    setElapsedSec(0);
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [event.status]);

  const isRecording = event.status === "recording";
  const isBusy = event.status === "transcribing" || event.status === "formatting";
  const isDone = event.status === "done";
  const isCancelled = event.status === "cancelled";
  const isError = event.status === "error";

  const handleStopAndSend = () => {
    void invoke("toggle_recording");
  };

  const handleCancel = () => {
    void invoke("cancel_pipeline");
  };

  return (
    <div className="h-screen w-screen flex items-center justify-center p-1 bg-transparent">
      <div
        className={`flex items-center gap-2.5 px-3.5 py-2 rounded-full border backdrop-blur-2xl shadow-[0_12px_32px_rgba(0,0,0,0.28),0_1px_3px_rgba(0,0,0,0.16)] transition-all ${
          isError
            ? "bg-[#2A1617]/95 border-[#FF453A]/40 text-white"
            : isDone
              ? "bg-[#18261E]/95 border-[#30D158]/35 text-white"
              : "bg-[#1C1C1E]/92 border-white/15 text-white"
        }`}
      >
        {isRecording && (
          <div className="flex items-center gap-[2.5px] h-4 px-0.5">
            {bars.map((v, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.max(20, Math.round(v * 100))}%` }}
                className="w-[2.5px] rounded-full bg-[#FF453A] transition-all duration-75"
              />
            ))}
          </div>
        )}
        {isBusy && <Loader2 className="w-3.5 h-3.5 text-[#0A84FF] animate-spin shrink-0" />}
        {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158] shrink-0" />}
        {isCancelled && <Slash className="w-3.5 h-3.5 text-white/60 shrink-0" />}
        {isError && <AlertCircle className="w-3.5 h-3.5 text-[#FF453A] shrink-0" />}

        <div className="flex items-center gap-1.5 text-[12px] font-medium tracking-tight whitespace-nowrap">
          {isRecording && (
            <>
              <span>録音中</span>
              <span className="text-[11px] text-white/60 tabular-nums">
                {formatShortTimer(elapsedSec)}
              </span>
            </>
          )}
          {event.status === "transcribing" && <span>文字起こし中...</span>}
          {event.status === "formatting" && <span>日本語整形中...</span>}
          {isDone && <span>入力完了</span>}
          {isCancelled && <span className="text-white/80">キャンセルしました</span>}
          {isError && (
            <span className="text-[#FF6961]">
              {event.message ? event.message.slice(0, 22) : "エラー"}
            </span>
          )}
        </div>

        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/10 text-white/75 whitespace-nowrap">
          {TONE_LABELS[event.mode]}
        </span>

        {(isRecording || isBusy) && (
          <div className="flex items-center gap-1 pl-0.5 border-l border-white/15">
            {isRecording && (
              <button
                type="button"
                onClick={handleStopAndSend}
                title="録音を完了して入力"
                className="w-6 h-6 rounded-full bg-[#FF453A] hover:bg-[#FF3B30] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
              </button>
            )}
            <button
              type="button"
              onClick={handleCancel}
              title={isRecording ? "録音を破棄して中止" : "処理を中断"}
              className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
