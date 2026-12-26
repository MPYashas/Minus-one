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
import minusOneLogo from "../animation-lab/minusone-logo.png";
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
        {/* Top Brand + Emblem */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-4 flex items-center justify-center bg-transparent">
            <CrossfadeIcon stateKey={isError ? "err" : isComplete ? "done" : "running"}>
              {isError ? (
                <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-rose-400/30 bg-[#0B0F14]">
                  <AlertCircle className="h-6 w-6 text-rose-300" strokeWidth={1.8} />
                </div>
              ) : isComplete ? (
                <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-teal-400/30 bg-[#0B0F14]">
                  <CheckCircle2 className="h-6 w-6 text-teal-300" strokeWidth={1.8} />
                </div>
              ) : (
                <img
                  src={minusOneLogo}
                  alt="MinusOne"
                  draggable={false}
                  className="block h-7 w-auto bg-transparent object-contain"
                />
              )}
            </CrossfadeIcon>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.18em] text-[#8B949E] uppercase">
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
            <div className="mo-code mt-2 max-w-full truncate rounded-[8px] border border-[#232D3A] bg-[#0B0F14] px-3 py-1 text-xs text-[#8B949E]">
              {sourceLabel}
            </div>
          )}
        </div>

        {/* Honest Live Progress Indicator */}
        {!isError && (
          <div className="mt-6 space-y-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-[#E6EDF3]">{statusHeadline}</span>
              <span className="shrink-0 text-[11px] font-semibold text-[#2EA09E] tabular-nums">
                {statusBadge}
              </span>
            </div>

            {/* Progress track */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#171E27]">
              {realProgress > 0 ? (
                <div
                  className="h-full rounded-full bg-[#2EA09E] transition-all duration-300 ease-out"
                  style={{ width: `${realProgress}%` }}
                />
              ) : (
                <div className="mo-scan-bar h-full w-2/5 rounded-full bg-[#2EA09E]" />
              )}
            </div>

            {/* 11-Stage Analysis Journey — clean borderless vertical list */}
            <div className="pt-2">
              <div className="mb-2.5 text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
                Analysis Journey
              </div>
              <ul className="space-y-1.5">
                {JOURNEY_STAGES.map((st) => {
                  const status = getJourneyStatus(st, backendStage, stageHint, readiness);
                  return (
                    <li
                      key={st.id}
                      className={`flex items-center gap-2.5 py-0.5 text-xs transition-colors ${
                        status === "completed"
                          ? "text-[#8B949E]"
                          : status === "warning"
                          ? "text-[#F59E0B]"
                          : status === "in_progress"
                          ? "font-semibold text-[#E6EDF3]"
                          : "text-[#6E7681]"
                      }`}
                    >
                      {status === "completed" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                      ) : status === "warning" ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                      ) : status === "in_progress" ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2EA09E]" />
                      ) : (
                        <span className="mx-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#232D3A]" />
                      )}
                      <span className="truncate">{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Completion Summary & Immediate Enter CTA */}
            {summaryPreview && isComplete && (
              <MaskReveal className="space-y-3 pt-2 text-center">
                {repoName && (
                  <div className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#171E27] px-3 py-1 text-xs font-semibold text-[#E6EDF3]">
                    <FolderGit2 className="h-3.5 w-3.5 text-[#2EA09E]" />
                    <span className="mo-code">{repoName}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2.5 text-[11.5px] font-medium text-[#8B949E]">
                  <span>{(summaryPreview.file_count ?? 0).toLocaleString()} files</span>
                  <span>·</span>
                  <span>{(summaryPreview.function_count ?? 0).toLocaleString()} functions</span>
                  <span>·</span>
                  <span>{(summaryPreview.class_count ?? 0).toLocaleString()} classes</span>
                </div>
                {Array.isArray(summaryPreview.languages) && summaryPreview.languages.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {summaryPreview.languages.slice(0, 5).map((lang) => (
                      <Badge key={lang} tone="neutral">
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
                      className="w-full border-0 bg-[#2EA09E] text-[#0B0F14] hover:bg-[#36B3B0]"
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
