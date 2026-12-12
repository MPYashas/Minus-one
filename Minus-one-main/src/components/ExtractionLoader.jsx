import React, { useEffect, useState } from "react";
import { CheckCircle2, AlertCircle, RotateCcw, ArrowLeft } from "lucide-react";
import Logo from "./Logo";
import { Button } from "./ui/Primitives";

const STAGES = [
  "Initializing repository...",
  "Extracting files...",
  "Detecting programming languages...",
  "Identifying classes and functions...",
  "Analysing code structure...",
  "Building dependency relationships...",
  "Preparing repository overview...",
];

export default function ExtractionLoader({
  sourceLabel,
  stageHint, // "uploading" | "preparing" | "complete" | "error"
  error,
  onRetry,
  onBack,
}) {
  const [stageIndex, setStageIndex] = useState(0);

  useEffect(() => {
    if (stageHint === "error") return;
    if (stageHint === "complete") {
      setStageIndex(STAGES.length - 1);
      return;
    }
    if (stageHint === "preparing") {
      setStageIndex(STAGES.length - 1);
      return;
    }

    // Advance honestly across backend processing stages while awaiting /api/upload
    setStageIndex(0);
    const timers = [
      window.setTimeout(() => setStageIndex((i) => Math.max(i, 1)), 450),
      window.setTimeout(() => setStageIndex((i) => Math.max(i, 2)), 1350),
      window.setTimeout(() => setStageIndex((i) => Math.max(i, 3)), 2400),
      window.setTimeout(() => setStageIndex((i) => Math.max(i, 4)), 3600),
      window.setTimeout(() => setStageIndex((i) => Math.max(i, 5)), 5000),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [stageHint, sourceLabel]);

  const isComplete = stageHint === "complete";
  const isError = stageHint === "error";

  return (
    <div className="mo-midnight-grid flex min-h-screen flex-col items-center justify-center px-5 py-10 text-[#FFF3E5]">
      <div className="mo-glass-card mo-view-enter relative w-full max-w-lg overflow-hidden p-7 sm:p-9">
        {/* Top Brand + Emblem */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-5 flex h-24 w-24 items-center justify-center">
            {/* Subtle orbital rings & particles */}
            <svg
              className={`absolute inset-0 h-full w-full ${
                isError ? "" : "mo-orbit-slow"
              }`}
              viewBox="0 0 96 96"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="48"
                cy="48"
                r="44"
                stroke="rgba(169, 184, 194, 0.22)"
                strokeWidth="1"
                strokeDasharray="4 6"
              />
              <circle cx="48" cy="4" r="2.2" fill="#FFF3E5" fillOpacity="0.8" />
              <circle cx="92" cy="48" r="1.8" fill="#A9B8C2" fillOpacity="0.65" />
            </svg>
            <svg
              className={`absolute inset-2 h-20 w-20 ${
                isError ? "" : "mo-orbit-reverse"
              }`}
              viewBox="0 0 80 80"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="40"
                cy="40"
                r="34"
                stroke="rgba(52, 73, 86, 0.75)"
                strokeWidth="1.2"
                strokeDasharray="14 10"
              />
              <circle cx="40" cy="74" r="2" fill="#A9B8C2" fillOpacity="0.85" />
            </svg>

            <div className="relative z-10 flex h-14 w-14 items-center justify-center rounded-[14px] border border-[#A9B8C2]/25 bg-[#071721]/80 shadow-lg backdrop-blur-md">
              {isError ? (
                <AlertCircle className="h-7 w-7 text-rose-300" strokeWidth={1.8} />
              ) : isComplete ? (
                <CheckCircle2 className="h-7 w-7 text-emerald-300" strokeWidth={1.8} />
              ) : (
                <Logo size={30} />
              )}
            </div>
          </div>

          <div className="text-[11px] font-semibold tracking-[0.18em] text-[#8295A2] uppercase">
            Minus One · Analysis Engine
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-[#FFF3E5]">
            {isError
              ? "Repository Extraction Failed"
              : isComplete
              ? "Repository Analysis Complete"
              : "Processing Repository"}
          </h1>
          {sourceLabel && (
            <div className="mo-code mt-2 max-w-full truncate rounded-[8px] border border-[#344956] bg-[#071721]/70 px-3 py-1 text-xs text-[#A9B8C2]">
              {sourceLabel}
            </div>
          )}
        </div>

        {/* Progress Indicator */}
        {!isError && (
          <div className="mt-7 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span
                key={stageIndex}
                className="mo-view-enter font-medium text-[#FFF3E5]"
              >
                {isComplete ? "Ready — opening Repository Overview…" : STAGES[stageIndex]}
              </span>
              <span className="text-[11px] font-semibold text-[#A9B8C2] tabular-nums">
                {isComplete ? "100%" : "Analyzing"}
              </span>
            </div>

            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#071721]/85 ring-1 ring-[#344956]/70">
              {isComplete ? (
                <div className="h-full w-full rounded-full bg-emerald-300/90 transition-all duration-300" />
              ) : (
                <div className="mo-scan-bar h-full w-2/5 rounded-full bg-gradient-to-r from-[#344956] via-[#FFF3E5] to-[#344956]" />
              )}
            </div>

            {/* Stage checklist */}
            <div className="mt-4 grid grid-cols-1 gap-1.5 rounded-[10px] border border-[#344956]/70 bg-[#071721]/55 p-3.5">
              {STAGES.map((label, idx) => {
                const done = isComplete || idx < stageIndex;
                const current = !isComplete && idx === stageIndex;
                return (
                  <div
                    key={label}
                    className={`flex items-center gap-2.5 text-xs transition-all duration-200 ${
                      done
                        ? "text-[#A9B8C2]"
                        : current
                        ? "font-semibold text-[#FFF3E5]"
                        : "text-[#8295A2]/55"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full transition-all duration-200 ${
                        done
                          ? "bg-emerald-300"
                          : current
                          ? "animate-pulse bg-[#FFF3E5] shadow-[0_0_8px_rgba(255,243,229,0.7)]"
                          : "bg-[#344956]"
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Error state */}
        {isError && (
          <div className="mt-6 space-y-4">
            <div className="rounded-[10px] border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-xs leading-relaxed text-rose-200">
              {error || "An unexpected error occurred while extracting or analyzing the repository."}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Button variant="secondary" onClick={onBack}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Upload
              </Button>
              {onRetry && (
                <Button variant="primary" onClick={onRetry}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  Try Again
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
