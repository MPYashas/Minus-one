import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RotateCcw,
  ArrowLeft,
  Loader2,
  ArrowRight,
  FolderGit2,
  Zap,
  Sparkles,
  Network,
  Layers,
} from "lucide-react";
import MinusOneWordmark from "./MinusOneWordmark";
import LiveCodebaseUniverse from "./LiveCodebaseUniverse";
import { Badge, Button } from "./ui/Primitives";
import { CrossfadeIcon, MaskReveal } from "./ui/MotionPrimitives";

const STAGE_GROUPS = [
  {
    id: "receive",
    label: "Receiving & extracting repository",
    activeStages: new Set(["UPLOADING", "RECEIVING", "EXTRACTING"]),
    doneOrder: 1,
  },
  {
    id: "structure",
    label: "Scanning structure & languages",
    activeStages: new Set(["DISCOVERING_FILES"]),
    doneOrder: 2,
  },
  {
    id: "parsing",
    label: "Shared AST parsing & symbol extraction",
    activeStages: new Set(["PARSING", "ANALYZING"]),
    doneOrder: 3,
  },
  {
    id: "graphs",
    label: "Building dependency & call graphs",
    activeStages: new Set(["BUILDING_GRAPHS"]),
    doneOrder: 4,
  },
  {
    id: "workspaces",
    label: "Preloading all workspace datasets",
    activeStages: new Set(["PREPARING_WORKSPACES"]),
    doneOrder: 5,
  },
  {
    id: "cache",
    label: "Caching & validating readiness",
    activeStages: new Set(["CACHING", "VALIDATING"]),
    doneOrder: 6,
  },
];

const STAGE_ORDER = {
  UPLOADING: 0,
  RECEIVING: 0,
  EXTRACTING: 0,
  DISCOVERING_FILES: 1,
  PARSING: 2,
  ANALYZING: 2,
  BUILDING_GRAPHS: 3,
  PREPARING_WORKSPACES: 4,
  CACHING: 5,
  VALIDATING: 5,
  READY: 6,
  PARTIALLY_READY: 6,
  FAILED: -1,
};

const WORKSPACE_LABELS = [
  ["overview", "Overview"],
  ["explorer", "Explorer"],
  ["function_map", "Function Map"],
  ["workflow_explorer", "Workflows"],
  ["data_flow", "Data Flow"],
  ["dependency_graph", "Dependencies"],
  ["change_impact", "Change Impact"],
  ["code_health", "Code Health"],
  ["ai_assistant", "AI Context"],
];

const JOURNEY_STAGES = [
  { id: "ingestion", label: "Repository ingestion", minOrder: 1 },
  { id: "discovery", label: "File discovery", minOrder: 2 },
  { id: "parsing", label: "Language parsing", minOrder: 3 },
  { id: "architecture", label: "Architecture extraction", readinessKey: "overview" },
  { id: "dependency", label: "Dependency analysis", readinessKey: "dependency_graph" },
  { id: "workflow", label: "Workflow analysis", readinessKey: "workflow_explorer" },
  { id: "dataflow", label: "Data-flow analysis", readinessKey: "data_flow" },
  { id: "health", label: "Code health analysis", readinessKey: "code_health" },
  { id: "impact", label: "Change-impact intelligence", readinessKey: "change_impact" },
  { id: "ai", label: "AI context preparation", readinessKey: "ai_assistant" },
  { id: "finalize", label: "Final workspace preparation", final: true },
];

const ROTATING_INSIGHTS = [
  {
    title: "Why dependency graphs matter",
    body: "Mapping internal imports vs. external packages reveals architectural boundaries and circular coupling risks.",
  },
  {
    title: "How call graphs reveal execution",
    body: "Tracing caller-to-callee edges exposes critical entry points and high-fan-in orchestration functions.",
  },
  {
    title: "Why data lineage helps debugging",
    body: "Tracking variable assignments, transformations, and cross-file parameter passing pinpoints where state changes.",
  },
  {
    title: "How coupling affects maintainability",
    body: "Modules with high fan-in carry wider blast radius; isolating interfaces keeps changes predictable.",
  },
];

function getJourneyStatus(stage, currentStage, stageHint, readiness) {
  const isComplete = stageHint === "complete" || currentStage === "READY" || currentStage === "PARTIALLY_READY";
  const isError = stageHint === "error" || currentStage === "FAILED";
  if (stage.final) {
    if (isComplete) return "completed";
    if (isError) return "error";
    return (STAGE_ORDER[currentStage] ?? 0) >= 5 ? "in_progress" : "pending";
  }
  if (stage.readinessKey) {
    const r = readiness[stage.readinessKey];
    if (r === "READY" || r === "WARNING") return r === "WARNING" ? "warning" : "completed";
    if (isError) return "error";
    return (STAGE_ORDER[currentStage] ?? 0) >= 3 ? "in_progress" : "pending";
  }
  const curIdx = STAGE_ORDER[currentStage] ?? 0;
  if (isComplete || curIdx >= stage.minOrder) return "completed";
  if (isError) return "error";
  if (curIdx === stage.minOrder - 1) return "in_progress";
  return "pending";
}

function getGroupStatus(group, currentStage, stageHint) {
  if (stageHint === "complete" || currentStage === "READY" || currentStage === "PARTIALLY_READY") {
    return "completed";
  }
  if (stageHint === "error" || currentStage === "FAILED") {
    return "error";
  }
  const curIdx = STAGE_ORDER[currentStage] ?? 0;
  if (curIdx >= group.doneOrder) return "completed";
  if (group.activeStages.has(currentStage)) return "in_progress";
  return "pending";
}

function getGroupDetail(groupId, stats) {
  if (!stats) return null;
  if (groupId === "structure" && stats.file_count != null) {
    const langs = Array.isArray(stats.languages) && stats.languages.length
      ? ` · ${stats.languages.slice(0, 3).join(", ")}`
      : "";
    return `${stats.file_count.toLocaleString()} files${
      stats.directory_count ? ` · ${stats.directory_count} dirs` : ""
    }${langs}`;
  }
  if (groupId === "parsing" && stats.function_count != null) {
    return `${stats.function_count.toLocaleString()} fn · ${(stats.class_count ?? 0).toLocaleString()} cls`;
  }
  if (groupId === "graphs" && stats.dependency_edges != null) {
    return `${stats.dependency_edges.toLocaleString()} edges`;
  }
  if (groupId === "workspaces" && (stats.workflows_count != null || stats.dataflow_nodes != null)) {
    const parts = [];
    if (stats.workflows_count != null) parts.push(`${stats.workflows_count} workflows`);
    if (stats.dataflow_nodes != null) parts.push(`${stats.dataflow_nodes} data nodes`);
    return parts.join(" · ");
  }
  return null;
}

export default function ExtractionLoader({
  sourceLabel,
  repoName = "",
  stageHint, // "packaging" | "uploading" | "analyzing" | "preparing" | "complete" | "error"
  uploadPercent = 0,
  liveIntelligence = null,
  summaryPreview = null,
  error,
  onEnterDashboard,
  onRetry,
  onBack,
  onSelectUniverseNode,
  embedded = false,
}) {
  const [insightIdx, setInsightIdx] = useState(0);

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return undefined;
    const timer = window.setInterval(() => {
      setInsightIdx((i) => (i + 1) % ROTATING_INSIGHTS.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);
  const backendStage = liveIntelligence?.stage || (
    stageHint === "complete"
      ? "READY"
      : stageHint === "error"
      ? "FAILED"
      : stageHint === "preparing"
      ? "VALIDATING"
      : stageHint === "analyzing"
      ? "PARSING"
      : "UPLOADING"
  );

  const isComplete = stageHint === "complete" || backendStage === "READY" || backendStage === "PARTIALLY_READY";
  const isPartial = backendStage === "PARTIALLY_READY" || (liveIntelligence?.warnings?.length ?? 0) > 0;
  const isError = stageHint === "error" || backendStage === "FAILED";

  const stats = liveIntelligence?.stats || {};
  const readiness = liveIntelligence?.workspaceReadiness || {};
  const activityLog = liveIntelligence?.activityLog || [];
  const universeNodes = liveIntelligence?.universeNodes || [];
  const universeEdges = liveIntelligence?.universeEdges || [];
  const highlights = liveIntelligence?.highlights || null;

  // Real progress calculation: only display confirmed backend progress (never fabricate %)
  const realProgress = isComplete
    ? 100
    : liveIntelligence?.progress != null && liveIntelligence.progress > 0
    ? liveIntelligence.progress
    : stageHint === "uploading" && uploadPercent > 0
    ? Math.min(18, Math.round(uploadPercent * 0.18))
    : 0;

  let statusHeadline = liveIntelligence?.message || "Receiving repository…";
  let statusBadge = realProgress > 0 ? `${realProgress}%` : backendStage;

  if (stageHint === "packaging") {
    statusHeadline = "Bundling selected folder…";
    statusBadge = "Local";
  } else if (stageHint === "uploading" && uploadPercent < 100 && !liveIntelligence?.progress) {
    statusHeadline = uploadPercent > 0 ? `Uploading repository (${uploadPercent}%)…` : "Sending repository to engine…";
    statusBadge = uploadPercent > 0 ? `${uploadPercent}%` : "Starting";
  } else if (isComplete) {
    statusHeadline = isPartial
      ? "Analysis complete with warnings — workspaces ready"
      : "Analysis complete — all workspaces ready";
    statusBadge = "100%";
  }

  const activeInsight = ROTATING_INSIGHTS[insightIdx];

  const content = (
    <div
      className={`mo-upload-frame w-full max-w-4xl transition-all duration-500 ${
        isComplete ? "mo-success-pulse scale-[0.995]" : "mo-view-enter"
      }`}
    >
      <div className="mo-upload-surface relative overflow-hidden p-7 sm:p-8">
        {/* Top Brand + Emblem (Preserved) */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-4 flex h-22 w-22 items-center justify-center">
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
              className={`absolute inset-2 h-18 w-18 ${isError ? "" : "mo-orbit-reverse"}`}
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

          <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.18em] text-[#AAB5C5] uppercase">
            <span>Minus One · Analysis Engine</span>
            {liveIntelligence?.cacheHit && (
              <span className="inline-flex items-center gap-1 rounded-full border border-teal-400/35 bg-teal-950/45 px-2 py-0.5 text-[10px] font-semibold tracking-normal text-teal-200 normal-case">
                <Zap className="h-2.5 w-2.5" />
                Cached
              </span>
            )}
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

        {/* Honest Live Progress Indicator */}
        {!isError && (
          <div className="mt-6 space-y-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-white">{statusHeadline}</span>
              <span className="shrink-0 text-[11px] font-semibold text-cyan-200 tabular-nums">
                {statusBadge}
              </span>
            </div>

            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#071721]/90 ring-1 ring-[#4A4B53]/70">
              {realProgress > 0 ? (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400/85 to-teal-300 transition-all duration-300 ease-out"
                  style={{ width: `${realProgress}%` }}
                />
              ) : (
                <div className="mo-scan-bar h-full w-2/5 rounded-full bg-gradient-to-r from-[#0D1A2F] via-cyan-300/85 to-[#0D1A2F]" />
              )}
            </div>

            {/* Live Codebase Universe + Live Discovery Feed */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.25fr_1fr]">
              <LiveCodebaseUniverse
                nodes={universeNodes}
                edges={universeEdges}
                interactive={Boolean(isComplete && onSelectUniverseNode)}
                onNodeClick={onSelectUniverseNode}
              />

              <div className="flex flex-col rounded-[12px] border border-[#344956]/70 bg-[#071721]/75">
                <div className="flex items-center justify-between border-b border-[#344956]/55 px-3 py-1.5 text-[10.5px]">
                  <span className="font-semibold tracking-wide text-[#A9B8C2] uppercase">
                    Live Discovery Feed
                  </span>
                  <span className="mo-code text-[10px] text-[#8295A2]">
                    {activityLog.length} events
                  </span>
                </div>
                <div className="max-h-[196px] flex-1 space-y-1.5 overflow-y-auto p-2.5 text-[11px]">
                  {activityLog.length === 0 ? (
                    <div className="py-6 text-center text-[#8295A2]">
                      Waiting for backend stream events…
                    </div>
                  ) : (
                    activityLog.slice(-10).reverse().map((ev, idx) => (
                      <div
                        key={`${ev.seq ?? idx}-${ev.message}`}
                        className="flex items-start gap-2 rounded-[8px] border border-[#344956]/45 bg-[#0D1A2F]/55 px-2.5 py-1.5"
                      >
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[#FFF3E5]">{ev.message}</div>
                          {ev.stage && (
                            <div className="mo-code text-[9.5px] text-[#8295A2]">{ev.stage}</div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Repository-Specific Intelligence Cards (only once real data exists) */}
            {(stats.file_count != null || highlights?.entry_points?.length > 0 || highlights?.top_hubs?.length > 0) && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {stats.file_count != null && (
                  <div className="rounded-[10px] border border-[#344956]/65 bg-[#071721]/65 p-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[#8295A2] uppercase">
                      <Layers className="h-3 w-3 text-cyan-300" />
                      Discovered Surface
                    </div>
                    <div className="mt-1 font-semibold text-white">
                      {stats.file_count.toLocaleString()} files · {(stats.function_count ?? 0).toLocaleString()} functions
                    </div>
                    {Array.isArray(stats.languages) && stats.languages.length > 0 && (
                      <div className="mt-1 truncate text-[10.5px] text-[#A9B8C2]">
                        {stats.languages.slice(0, 4).join(", ")}
                      </div>
                    )}
                  </div>
                )}

                {highlights?.top_hubs?.length > 0 && (
                  <div className="rounded-[10px] border border-[#344956]/65 bg-[#071721]/65 p-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[#8295A2] uppercase">
                      <Network className="h-3 w-3 text-teal-300" />
                      Interconnected Hub
                    </div>
                    <div className="mo-code mt-1 truncate font-semibold text-white">
                      {highlights.top_hubs[0].file.split("/").pop()}
                    </div>
                    <div className="mt-1 text-[10.5px] text-[#A9B8C2]">
                      {highlights.top_hubs[0].connections} dependency connections
                    </div>
                  </div>
                )}

                {highlights?.entry_points?.length > 0 && (
                  <div className="rounded-[10px] border border-[#344956]/65 bg-[#071721]/65 p-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[#8295A2] uppercase">
                      <Zap className="h-3 w-3 text-amber-300" />
                      Entry Points ({highlights.entry_points.length})
                    </div>
                    <div className="mo-code mt-1 truncate font-semibold text-white">
                      {highlights.entry_points[0].split("/").pop()}
                    </div>
                    <div className="mt-1 truncate text-[10.5px] text-[#A9B8C2]">
                      {highlights.entry_points.slice(0, 2).map((p) => p.split("/").pop()).join(", ")}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 11-Stage Analysis Journey */}
            <div className="rounded-[12px] border border-[#4A4B53]/65 bg-[#071721]/65 p-3">
              <div className="mb-2 text-[10px] font-bold tracking-wider text-[#8295A2] uppercase">
                Analysis Journey
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                {JOURNEY_STAGES.map((st) => {
                  const status = getJourneyStatus(st, backendStage, stageHint, readiness);
                  return (
                    <div
                      key={st.id}
                      className={`flex items-center gap-1.5 rounded-[7px] border px-2 py-1 text-[10.5px] transition-colors ${
                        status === "completed"
                          ? "border-teal-400/35 bg-teal-950/30 text-teal-200"
                          : status === "warning"
                          ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                          : status === "in_progress"
                          ? "border-cyan-400/45 bg-[#0D1A2F]/80 font-semibold text-white"
                          : "border-[#344956]/60 bg-[#071721]/50 text-[#8295A2]"
                      }`}
                    >
                      {status === "completed" ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-teal-300" />
                      ) : status === "warning" ? (
                        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                      ) : status === "in_progress" ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-cyan-300" />
                      ) : (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4A4B53]" />
                      )}
                      <span className="truncate">{st.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rotating Code Intelligence Insight */}
            {!isComplete && (
              <div className="flex items-start gap-2.5 rounded-[10px] border border-[#344956]/55 bg-[#0D1A2F]/45 px-3.5 py-2.5 text-xs">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-cyan-100">{activeInsight.title}: </span>
                  <span className="text-[#A9B8C2]">{activeInsight.body}</span>
                </div>
              </div>
            )}

            {/* Completion Summary & Immediate Enter CTA */}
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
