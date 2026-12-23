import React from "react";
import { CheckCircle2, AlertCircle, RotateCcw, ArrowLeft, Loader2, ArrowRight, FolderGit2 } from "lucide-react";
import MinusOneWordmark from "./MinusOneWordmark";
import { Badge, Button } from "./ui/Primitives";
import { CrossfadeIcon, MaskReveal } from "./ui/MotionPrimitives";

const STAGES = [
  { id: "receive", label: "Receiving repository" },
  { id: "extract", label: "Extracting files" },
  { id: "structure", label: "Scanning project structure" },
  { id: "languages", label: "Identifying programming languages" },
  { id: "dependencies", label: "Analysing dependencies" },
  { id: "relationships", label: "Generating code relationships" },
  { id: "prepare", label: "Preparing the visualization" },
];

function getStageStatus(index, stageHint, failedStep) {
  if (stageHint === "complete") return "completed";
  if (stageHint === "error") {
    if (index < failedStep) return "completed";
    if (index === failedStep) return "error";
    return "pending";
  }
  if (stageHint === "preparing") {
    if (index <= 5) return "completed";
    return "in_progress";
  }
  if (stageHint === "analyzing") {
    if (index === 0) return "completed";
    if (index >= 1 && index <= 5) return "in_progress";
    return "pending";
  }
  // "packaging" or "uploading"
  if (index === 0) return "in_progress";
  return "pending";
}

export default function ExtractionLoader({
  sourceLabel,
  repoName = "",
  stageHint, // "packaging" | "uploading" | "analyzing" | "preparing" | "complete" | "error"
  uploadPercent = 0,
  summaryPreview = null,
  error,
  onEnterDashboard,
  onRetry,
  onBack,
  embedded = false,
}) {
  const isComplete = stageHint === "complete";
  const isError = stageHint === "error";
  const failedStep = stageHint === "error" ? (uploadPercent >= 100 ? 1 : 0) : 0;

  let statusHeadline = "Receiving repository…";
  let statusBadge = `${uploadPercent}%`;

  if (stageHint === "packaging") {
    statusHeadline = "Bundling selected folder…";
    statusBadge = "Local";
  } else if (stageHint === "uploading") {
    statusHeadline = uploadPercent > 0 ? "Uploading repository…" : "Sending repository to engine…";
    statusBadge = uploadPercent > 0 ? `${uploadPercent}%` : "Starting";
  } else if (stageHint === "analyzing") {
    statusHeadline = "Server pipeline active (extraction & static analysis)…";
    statusBadge = "Processing";
  } else if (stageHint === "preparing") {
    statusHeadline = "Fetching decoded graph telemetry…";
    statusBadge = "Finalizing";
  } else if (isComplete) {
    statusHeadline = "Analysis complete — opening dashboard…";
    statusBadge = "100%";
  }

  const content = (
    <div
      className={`mo-upload-frame w-full max-w-[540px] transition-all duration-500 ${
        isComplete ? "mo-success-pulse scale-[0.99]" : "mo-view-enter"
      }`}
    >
      <div className="mo-upload-surface relative overflow-hidden p-7 sm:p-9">
        {/* Top Brand + Emblem */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-5 flex h-24 w-24 items-center justify-center">
            <svg
              className={`absolute inset-0 h-full w-full ${isError ? "" : "mo-orbit-slow"}`}
              viewBox="0 0 96 96"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="48"
                cy="48"
                r="44"
                stroke="rgba(34, 211, 238, 0.24)"
                strokeWidth="1"
                strokeDasharray="4 6"
              />
              <circle cx="48" cy="4" r="2.2" fill="#67E8F9" fillOpacity="0.85" />
              <circle cx="92" cy="48" r="1.8" fill="#AAB5C5" fillOpacity="0.65" />
            </svg>
            <svg
              className={`absolute inset-2 h-20 w-20 ${isError ? "" : "mo-orbit-reverse"}`}
              viewBox="0 0 80 80"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="40"
                cy="40"
                r="34"
                stroke="rgba(74, 75, 83, 0.8)"
                strokeWidth="1.2"
                strokeDasharray="14 10"
              />
              <circle cx="40" cy="74" r="2" fill="#2DD4BF" fillOpacity="0.85" />
            </svg>

            <div className="relative z-10 flex h-14 w-14 items-center justify-center rounded-[14px] border border-cyan-300/25 bg-[#071721]/85 shadow-[0_0_24px_rgba(34,211,238,0.16)] backdrop-blur-md">
              <CrossfadeIcon stateKey={isError ? "err" : isComplete ? "done" : "running"}>
                {isError ? (
                  <AlertCircle className="h-7 w-7 text-rose-300" strokeWidth={1.8} />
                ) : isComplete ? (
                  <CheckCircle2 className="h-7 w-7 text-teal-300" strokeWidth={1.8} />
                ) : (
                  <MinusOneWordmark size="xs" />
                )}
              </CrossfadeIcon>
            </div>
          </div>

          <div className="text-[11px] font-semibold tracking-[0.18em] text-[#AAB5C5] uppercase">
            Minus One · Analysis Engine
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-white">
            {isError
              ? "Repository Processing Failed"
              : isComplete
              ? "Codebase Decoded"
              : "Decoding Repository"}
          </h1>
          {sourceLabel && (
            <div className="mo-code mt-2 max-w-full truncate rounded-[8px] border border-[#4A4B53]/75 bg-[#071721]/80 px-3 py-1 text-xs text-[#AAB5C5]">
              {sourceLabel}
            </div>
          )}
        </div>

        {/* Honest Progress Indicator */}
        {!isError && (
          <div className="mt-7 space-y-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-white">{statusHeadline}</span>
              <span className="shrink-0 text-[11px] font-semibold text-cyan-200 tabular-nums">
                {statusBadge}
              </span>
            </div>

            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#071721]/90 ring-1 ring-[#4A4B53]/70">
              {isComplete ? (
                <div className="h-full w-full rounded-full bg-gradient-to-r from-cyan-400 to-teal-300 transition-all duration-300" />
              ) : stageHint === "uploading" && uploadPercent > 0 ? (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400/80 to-teal-300 transition-all duration-150"
                  style={{ width: `${Math.max(8, uploadPercent)}%` }}
                />
              ) : (
                <div className="mo-scan-bar h-full w-2/5 rounded-full bg-gradient-to-r from-[#0D1A2F] via-cyan-300/85 to-[#0D1A2F]" />
              )}
            </div>

            {summaryPreview && isComplete && (
              <MaskReveal className="space-y-3 pt-2 text-center">
                {repoName && (
                  <div className="inline-flex items-center gap-1.5 rounded-[8px] border border-teal-400/35 bg-[#071721]/85 px-3 py-1 text-xs font-semibold text-white">
                    <FolderGit2 className="h-3.5 w-3.5 text-teal-300" />
                    <span className="mo-code">{repoName}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2.5 text-[11.5px] font-medium text-teal-200/95">
                  <span>{(summaryPreview.file_count ?? 0).toLocaleString()} files</span>
                  <span>·</span>
                  <span>{(summaryPreview.function_count ?? 0).toLocaleString()} functions</span>
                  <span>·</span>
                  <span>{(summaryPreview.class_count ?? 0).toLocaleString()} classes</span>
                </div>
                {Array.isArray(summaryPreview.languages) && summaryPreview.languages.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {summaryPreview.languages.slice(0, 5).map((lang) => (
                      <Badge key={lang} tone="ui">
                        {lang}
                      </Badge>
                    ))}
                  </div>
                )}
                {onEnterDashboard && (
                  <div className="pt-1">
                    <Button
                      size="md"
                      variant="primary"
                      magnetic
                      onClick={onEnterDashboard}
                      className="w-full border-teal-400/45 bg-[#12263F] hover:border-teal-300/70 hover:bg-[#193454]"
                    >
                      Explore Repository
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </MaskReveal>
            )}

            {/* 7-Stage Checklist */}
            <div className="mt-4 grid grid-cols-1 gap-2 rounded-[12px] border border-[#4A4B53]/65 bg-[#071721]/65 p-4">
              {STAGES.map((stage, idx) => {
                const status = getStageStatus(idx, stageHint, failedStep);
                return (
                  <div
                    key={stage.id}
                    className={`flex items-center justify-between gap-3 text-xs transition-all duration-200 ${
                      status === "completed"
                        ? "text-[#AAB5C5]"
                        : status === "in_progress"
                        ? "font-semibold text-white"
                        : "text-[#AAB5C5]/45"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {status === "completed" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-300" />
                      ) : status === "in_progress" ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-300" />
                      ) : (
                        <span className="h-2 w-2 shrink-0 translate-x-[3px] rounded-full bg-[#4A4B53]" />
                      )}
                      <span className="truncate">{stage.label}</span>
                    </div>
                    <span className="shrink-0 text-[10.5px] font-medium">
                      {status === "completed" ? (
                        <span className="text-teal-300/90">Done</span>
                      ) : status === "in_progress" ? (
                        <span className="text-cyan-200/90">Active</span>
                      ) : (
                        <span className="text-[#AAB5C5]/40">Pending</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Error state */}
        {isError && (
          <div className="mo-error-shake mt-6 space-y-4" role="alert">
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

  if (embedded) return content;

  return (
    <div className="mo-midnight-grid flex min-h-screen flex-col items-center justify-center px-5 py-10 text-white">
      {content}
    </div>
  );
}
