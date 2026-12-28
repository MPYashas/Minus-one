import React, { useState, useEffect } from "react";
import {
  HeartPulse,
  Files,
  Box,
  Code2,
  Link2,
  Package,
  GitFork,
  Workflow,
  AlertTriangle,
  AlertCircle,
  ExternalLink,
  Copy,
  Ghost,
  Gauge,
  Flame,
} from "lucide-react";
import { getHealth } from "../../api";
import { Badge, Card, PageHeader, Skeleton } from "../ui/Primitives";
import { InfoButton } from "../ui/ContextualHelp";
import CodeStructureExplorer from "../CodeStructureExplorer";

const STAT_CONFIG = [
  { key: "file_count", label: "Files", icon: Files, color: "#7895B8" },
  { key: "class_count", label: "Classes", icon: Box, color: "#3B82F6" },
  { key: "function_count", label: "Functions", icon: Code2, color: "#2EA09E" },
  { key: "import_count", label: "Imports", icon: Link2, color: "#22D3EE" },
  { key: "external_package_count", label: "Ext. Packages", icon: Package, color: "#F59E0B" },
  { key: "dependency_edge_count", label: "Dep. Edges", icon: GitFork, color: "#A78BFA" },
  { key: "knowledge_edge_count", label: "Knowledge Edges", icon: Workflow, color: "#65B891" },
];

const BREAKDOWN_BAR_COLORS = {
  complexity: "#3B82F6",
  coupling: "#2EA09E",
  duplication: "#F59E0B",
  dead_code: "#65B891",
  modularity: "#7895B8",
};

const COMPLEXITY_LEVEL_COLORS = {
  low: "#65B891",
  moderate: "#F59E0B",
  high: "#E87979",
  critical: "#DC5555",
};

function getComplexityColor(cc) {
  if (cc >= 21) return COMPLEXITY_LEVEL_COLORS.critical;
  if (cc >= 11) return COMPLEXITY_LEVEL_COLORS.high;
  if (cc >= 6) return COMPLEXITY_LEVEL_COLORS.moderate;
  return COMPLEXITY_LEVEL_COLORS.low;
}

function getHotspotColor(severity) {
  const s = String(severity || "").toLowerCase();
  if (s === "critical") return "#DC5555";
  if (s === "high") return "#E87979";
  if (s === "medium") return "#F59E0B";
  return "#7895B8";
}

function computeScore(health) {
  if (!health) {
    return { score: 0, label: "Unknown", tone: "neutral", stroke: "#6E7681", desc: "Loading…" };
  }
  if (typeof health.health_score === "number") {
    const score = Math.max(0, Math.min(100, health.health_score));
    const label =
      health.health_label ||
      (score >= 80 ? "Healthy Architecture" : score >= 60 ? "Fair Maintainability" : "Review Recommended");
    if (score >= 80) {
      return {
        score,
        label,
        tone: "emerald",
        stroke: "#2EA09E",
        desc: "Measured complexity, coupling, duplication, dead-code, and modularity indicators are well balanced.",
      };
    }
    if (score >= 60) {
      return {
        score,
        label,
        tone: "ui",
        stroke: "#E6EDF3",
        desc: "Moderate complexity, duplication, or coupling hotspots detected. Targeted refactoring is recommended.",
      };
    }
    return {
      score,
      label,
      tone: "neutral",
      stroke: "#8B949E",
      desc: "High complexity, coupling concentration, or maintainability hotspots detected. Review prioritized findings below.",
    };
  }

  const { summary, top_imported_files, complex_classes } = health;

  let score = 100;
  if (top_imported_files.length > 0) {
    const maxFanIn = top_imported_files[0]?.imported_by || 0;
    if (maxFanIn > 20) score -= 20;
    else if (maxFanIn > 10) score -= 10;
  }
  if (complex_classes.length > 0) {
    const maxMethods = complex_classes[0]?.method_count || 0;
    if (maxMethods > 20) score -= 15;
    else if (maxMethods > 10) score -= 7;
  }
  if (summary.external_package_count > 50) score -= 10;

  score = Math.max(0, Math.min(100, score));

  if (score >= 80) {
    return {
      score,
      label: "Healthy Architecture",
      tone: "emerald",
      stroke: "#2EA09E",
      desc: "The codebase is well-structured with balanced module coupling and manageable class sizes.",
    };
  }
  if (score >= 60) {
    return {
      score,
      label: "Fair Coupling",
      tone: "ui",
      stroke: "#E6EDF3",
      desc: "Some modules exhibit elevated fan-in or large class surfaces. Worth targeted review.",
    };
  }
  return {
    score,
    label: "Review Recommended",
    tone: "neutral",
    stroke: "#8B949E",
    desc: "High fan-in concentration or oversized classes detected. Consider modular refactoring.",
  };
}

function MetricListCard({ title, leftHeader, rightHeader, items, emptyText, getValue, emphasize = false, icon: HeaderIcon = GitFork, iconColor = "#2EA09E" }) {
  const maxVal = items.reduce((m, item) => Math.max(m, Number(getValue(item)) || 0), 0);
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center gap-2 border-b border-[#1C242E] pb-2.5 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
        <HeaderIcon className="h-3.5 w-3.5 shrink-0" style={{ color: iconColor }} />
        <span>{title}</span>
      </div>
      {items.length === 0 ? (
        <div className="py-4 text-xs text-[#6E7681]">{emptyText}</div>
      ) : (
        <div>
          <div className="flex items-center justify-between pb-2 text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
            <span>{leftHeader}</span>
            <span>{rightHeader}</span>
          </div>
          <div className="divide-y divide-[#1C242E]">
            {items.map((item) => {
              const val = Number(getValue(item)) || 0;
              const pct = maxVal > 0 ? Math.max(2, Math.round((val / maxVal) * 100)) : 0;
              return (
                <div key={item.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-4">
                    <span className="mo-code min-w-0 flex-1 font-medium break-all text-[#E6EDF3]">
                      {item.is_async ? "async " : ""}
                      {item.label}
                    </span>
                    <span
                      className={`shrink-0 font-semibold tabular-nums ${
                        emphasize ? "text-[#2EA09E]" : "text-[#E6EDF3]"
                      }`}
                    >
                      {val.toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-[#171E27]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: "rgba(46, 160, 158, 0.30)",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

export default function CodeHealth({
  sessionId,
  preloadedHealth = null,
  data = null,
  fileIndex = null,
  repoName = "Repository",
  onOpenFile,
  onNavigate,
}) {
  const [health, setHealth] = useState(() => preloadedHealth);
  const [loading, setLoading] = useState(() => !preloadedHealth);
  const [error, setError] = useState(null);

  const openFindingSource = (filePath, lineStart, lineEnd, symbolId) => {
    if (!filePath || typeof onOpenFile !== "function") return;
    const start =
      Number.isFinite(Number(lineStart)) && Number(lineStart) > 0
        ? Number(lineStart)
        : 1;
    const end =
      Number.isFinite(Number(lineEnd)) && Number(lineEnd) >= start
        ? Number(lineEnd)
        : start;
    onOpenFile(filePath, start, end, symbolId || undefined);
  };

  useEffect(() => {
    if (preloadedHealth) {
      setHealth(preloadedHealth);
      setLoading(false);
      return;
    }
    setLoading(true);
    getHealth(sessionId)
      .then(setHealth)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [sessionId, preloadedHealth]);

  if (loading) {
    return (
      <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8">
        <div className="mx-auto max-w-6xl space-y-5">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-28 w-full" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="flex items-center gap-2.5 rounded-[12px] bg-[#11161D] px-4 py-3 text-xs text-[#E6EDF3]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#8B949E]" />
            <span>{error}</span>
          </div>
        </div>
      </div>
    );
  }

  const { score, label, tone, stroke, desc } = computeScore(health);
  const circumference = 2 * Math.PI * 34;
  const dashOffset = circumference * (1 - score / 100);

  return (
    <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <PageHeader
          icon={HeartPulse}
          title="Code Health"
          helpId="health-feature"
          subtitle="Coupling, fan-in/fan-out centrality, and structural complexity metrics from static analysis."
        />

        {/* Health Score Hero */}
        <Card className="flex flex-col items-start gap-5 p-6 sm:flex-row sm:items-center">
          <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
            <svg className="h-24 w-24 -rotate-90" viewBox="0 0 84 84">
              <defs>
                <linearGradient id="ch-score-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#2EA09E" />
                  <stop offset="100%" stopColor="#65B891" />
                </linearGradient>
              </defs>
              <circle
                cx="42"
                cy="42"
                r="34"
                fill="none"
                stroke="#171E27"
                strokeWidth="6"
              />
              <circle
                cx="42"
                cy="42"
                r="34"
                fill="none"
                stroke={score >= 80 ? "url(#ch-score-ring-grad)" : stroke}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: "stroke-dashoffset 0.55s ease" }}
              />
            </svg>
            <span className="absolute text-2xl font-extrabold text-[#E6EDF3] tabular-nums">
              {score}
            </span>
          </div>

          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {score >= 80 && (
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#65B891]"
                  aria-hidden="true"
                />
              )}
              <h2 className="text-lg font-bold text-[#E6EDF3]">{label}</h2>
              <Badge tone={tone}>{score} / 100</Badge>
              <InfoButton helpId="metric-health-score" context={{ score }} />
              {health?.complexity?.average_complexity > 0 && (
                <Badge tone="sky">Avg CC {health.complexity.average_complexity}</Badge>
              )}
              {health?.test_metrics?.file_count > 0 && (
                <Badge tone="neutral">
                  Prod scope · {health.summary?.production_file_count ?? 0} files ({health.test_metrics.file_count} test files tracked separately)
                </Badge>
              )}
            </div>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#8B949E]">
              {desc}
            </p>
            {health?.score_breakdown && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {Object.entries(health.score_breakdown).map(([cat, info]) => {
                  const pct = info.max > 0 ? Math.round((info.score / info.max) * 100) : 100;
                  return (
                    <div
                      key={cat}
                      className="rounded-[8px] bg-[#0B0F14] px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[#6E7681]">
                        <span>{cat.replace("_", " ")}</span>
                        <span className="tabular-nums text-[#E6EDF3]">
                          {info.score}/{info.max}
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[#171E27]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: BREAKDOWN_BAR_COLORS[cat] || "#2EA09E",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        {/* Summary Stat Strip */}
        <div className="mo-stagger grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {STAT_CONFIG.map(({ key, label: lbl, icon: Icon, color }) => (
            <Card key={key} className="p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold tracking-wide text-[#6E7681] uppercase whitespace-nowrap">
                  {lbl}
                </span>
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border"
                  style={{
                    color,
                    borderColor: `${color}30`,
                    backgroundColor: `${color}14`,
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-bold text-[#E6EDF3] tabular-nums">
                {(health.summary[key] ?? 0).toLocaleString()}
              </div>
            </Card>
          ))}
        </div>

        {/* Complexity, Dead Code, Duplicates & Maintainability Hotspots */}
        {health?.complexity && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                  <Gauge className="h-3.5 w-3.5 text-[#3B82F6]" />
                  Cyclomatic Complexity ({health.complexity.total_functions_measured} functions)
                  <InfoButton helpId="metric-complexity" />
                </div>
                {health.complexity.approximate_languages?.length > 0 && (
                  <Badge tone="neutral">
                    Approx: {health.complexity.approximate_languages.join(", ")}
                  </Badge>
                )}
              </div>

              <div className="mb-4 grid grid-cols-4 gap-2 text-center">
                {[
                  { k: "low", lbl: "Low (≤5)", color: COMPLEXITY_LEVEL_COLORS.low },
                  { k: "moderate", lbl: "Mod (6-10)", color: COMPLEXITY_LEVEL_COLORS.moderate },
                  { k: "high", lbl: "High (11-20)", color: COMPLEXITY_LEVEL_COLORS.high },
                  { k: "critical", lbl: "Crit (21+)", color: COMPLEXITY_LEVEL_COLORS.critical },
                ].map((b) => (
                  <div
                    key={b.k}
                    className="rounded-[8px] border bg-[#0B0F14] px-2 py-2"
                    style={{ borderColor: `${b.color}28` }}
                  >
                    <div className="text-lg font-bold tabular-nums" style={{ color: b.color }}>
                      {health.complexity.distribution?.[b.k] ?? 0}
                    </div>
                    <div className="text-[10px] font-medium" style={{ color: b.color, opacity: 0.85 }}>
                      {b.lbl}
                    </div>
                  </div>
                ))}
              </div>

              {health.complexity.high_complexity_functions?.length === 0 ? (
                <div className="py-3 text-xs text-[#6E7681]">
                  No measurable functions found in supported languages.
                </div>
              ) : (
                <div className="max-h-64 divide-y divide-[#1C242E] overflow-y-auto pr-1">
                  {health.complexity.high_complexity_functions.slice(0, 12).map((fn) => (
                    <div
                      key={`${fn.fqn}:${fn.line_start}`}
                      className="flex items-center justify-between gap-2 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="mo-code truncate font-medium text-[#E6EDF3]">
                            {fn.name}
                          </span>
                          {fn.confidence === "approximate" && (
                            <Badge tone="amber">approx</Badge>
                          )}
                        </div>
                        <div className="mo-code truncate text-[10.5px] text-[#6E7681]">
                          {fn.file}:L{fn.line_start}–{fn.line_end} · depth {fn.max_nesting}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className="rounded-[5px] border px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
                          style={{
                            color: getComplexityColor(fn.complexity),
                            borderColor: `${getComplexityColor(fn.complexity)}38`,
                            backgroundColor: `${getComplexityColor(fn.complexity)}14`,
                          }}
                        >
                          CC {fn.complexity}
                        </span>
                        {onOpenFile && fn.file && (
                          <button
                            type="button"
                            title="Open in Source Explorer"
                            onClick={(e) => {
                              e.stopPropagation();
                              openFindingSource(fn.file, fn.line_start, fn.line_end, fn.fqn);
                            }}
                            className="cursor-pointer rounded-[6px] p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                            aria-label={`Open ${fn.name} in Source Viewer`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                  <Flame className="h-3.5 w-3.5 text-[#F59E0B]" />
                  Maintainability Hotspots ({health.hotspots?.length ?? 0})
                  <InfoButton helpId="metric-hotspots" />
                </div>
              </div>
              {!health.hotspots?.length ? (
                <div className="py-6 text-xs text-[#6E7681]">
                  No elevated maintainability hotspots detected.
                </div>
              ) : (
                <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {health.hotspots.slice(0, 15).map((h, idx) => {
                    const hsColor = getHotspotColor(h.severity);
                    return (
                      <div
                        key={`${h.file}:${h.line_start}:${idx}`}
                        className="rounded-[8px] border border-[#1C242E] border-l-2 bg-[#0B0F14] px-3 py-2.5 text-xs"
                        style={{ borderLeftColor: hsColor }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: hsColor }}
                            />
                            <span
                              className="rounded-[5px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                              style={{
                                color: hsColor,
                                borderColor: `${hsColor}38`,
                                backgroundColor: `${hsColor}14`,
                              }}
                            >
                              {h.severity}
                            </span>
                            <Badge tone="ui">{h.category}</Badge>
                            <span className="mo-code truncate font-semibold text-[#E6EDF3]">
                              {h.symbol}
                            </span>
                          </div>
                          {onOpenFile && h.file && (
                            <button
                              type="button"
                              title="Open in Source Explorer"
                              onClick={(e) => {
                                e.stopPropagation();
                                openFindingSource(h.file, h.line_start, h.line_end, h.symbol);
                              }}
                              className="shrink-0 cursor-pointer rounded-[6px] p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                              aria-label={`Open ${h.file} in Source Viewer`}
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-[11.5px] text-[#8B949E]">{h.explanation}</p>
                        <p className="mo-code mt-0.5 text-[10.5px] text-[#6E7681]">
                          {h.file}:L{h.line_start} · {h.suggestion}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                  <Ghost className="h-3.5 w-3.5 text-[#65B891]" />
                  Conservative Dead Code ({health.dead_code?.total_findings ?? 0})
                  <InfoButton helpId="metric-dead-code" />
                </div>
                {health.dead_code?.counts_by_confidence && (
                  <div className="flex items-center gap-5 text-xs">
                    {[
                      { key: "confirmed", label: "confirmed" },
                      { key: "likely", label: "likely" },
                      { key: "potential", label: "potential" },
                    ].map(({ key, label }) => {
                      const count = health.dead_code.counts_by_confidence[key] ?? 0;
                      const active = count > 0;
                      return (
                        <div key={key} className="flex items-baseline gap-1.5">
                          <span
                            className={`font-semibold tabular-nums ${
                              active ? "text-[#E6EDF3]" : "text-[#6E7681]"
                            }`}
                          >
                            {count}
                          </span>
                          <span className={active ? "text-[#8B949E]" : "text-[#6E7681]"}>
                            {label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              {!health.dead_code?.findings?.length ? (
                <div className="py-4 text-xs text-[#6E7681]">
                  No unused imports, unreachable statements, or unreferenced internal symbols found.
                </div>
              ) : (
                <div className="max-h-72 divide-y divide-[#1C242E] overflow-y-auto pr-1">
                  {health.dead_code.findings.slice(0, 20).map((f, idx) => (
                    <div key={`${f.file}:${f.line_start}:${idx}`} className="py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Badge
                            tone={
                              f.confidence === "confirmed"
                                ? "rose"
                                : f.confidence === "likely"
                                ? "amber"
                                : "neutral"
                            }
                          >
                            {f.confidence}
                          </Badge>
                          <span className="mo-code truncate font-medium text-[#E6EDF3]">
                            {f.symbol}
                          </span>
                        </div>
                        {onOpenFile && f.file && (
                          <button
                            type="button"
                            title="Open in Source Explorer"
                            onClick={(e) => {
                              e.stopPropagation();
                              openFindingSource(f.file, f.line_start, f.line_end, f.symbol);
                            }}
                            className="shrink-0 cursor-pointer rounded-[6px] p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                            aria-label={`Open ${f.symbol} in Source Viewer`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-[#8B949E]">{f.explanation}</p>
                      <div className="mo-code mt-0.5 text-[10px] text-[#6E7681]">
                        {f.file}:L{f.line_start}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                  <Copy className="h-3.5 w-3.5 text-[#A78BFA]" />
                  Duplicate Code Groups ({health.duplicates?.total_groups ?? 0})
                  <InfoButton helpId="metric-duplicates" />
                </div>
                {health.duplicates?.cross_file_groups > 0 && (
                  <Badge tone="sky">
                    {health.duplicates.cross_file_groups} cross-file
                  </Badge>
                )}
              </div>
              {!health.duplicates?.groups?.length ? (
                <div className="py-4 text-xs text-[#6E7681]">
                  No repeated code blocks (≥6 normalized lines) detected.
                </div>
              ) : (
                <div className="max-h-72 divide-y divide-[#1C242E] overflow-y-auto pr-1">
                  {health.duplicates.groups.slice(0, 15).map((grp) => (
                    <div key={grp.id} className="py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={grp.similarity_type === "structural" ? "emerald" : "amber"}>
                          {grp.similarity_type} · {grp.similarity_pct}%
                        </Badge>
                        <Badge tone="ui">{grp.occurrences_count}× occurrences</Badge>
                        {grp.cross_file && <Badge tone="sky">cross-file</Badge>}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {grp.locations.map((loc, idx) => (
                          <button
                            key={`${loc.file}:${loc.line_start}:${idx}`}
                            type="button"
                            title="Open in Source Explorer"
                            onClick={(e) => {
                              e.stopPropagation();
                              openFindingSource(loc.file, loc.line_start, loc.line_end);
                            }}
                            className="mo-code inline-flex cursor-pointer items-center gap-1 rounded-[6px] bg-[#0B0F14] px-2 py-0.5 text-[10.5px] text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                          >
                            {loc.file}:L{loc.line_start}–{loc.line_end}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* Interactive Code Structure Explorer */}
        <CodeStructureExplorer
          repoName={repoName}
          fileIndex={fileIndex}
          data={data}
          health={health}
          onOpenFile={onOpenFile}
          onNavigate={onNavigate}
        />

        {/* Coupling Metrics */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <MetricListCard
            title="Most Imported Files (High Fan-In)"
            leftHeader="File"
            rightHeader="Imports"
            items={health.top_imported_files}
            emptyText="No internal file imports detected."
            getValue={(f) => f.imported_by}
            icon={Link2}
            iconColor="#2EA09E"
          />

          <MetricListCard
            title="Files with Most Imports (High Fan-Out)"
            leftHeader="File"
            rightHeader="Deps"
            items={health.top_dependent_files}
            emptyText="No outgoing file dependencies detected."
            getValue={(f) => f.depends_on}
            icon={GitFork}
            iconColor="#2EA09E"
          />

          <MetricListCard
            title="Most Called Functions"
            leftHeader="Function"
            rightHeader="Callers"
            items={health.top_called_functions}
            emptyText="No cross-function call edges detected."
            getValue={(f) => f.callers}
            emphasize
            icon={Code2}
            iconColor="#2EA09E"
          />

          <MetricListCard
            title="Largest Classes (Method Count)"
            leftHeader="Class"
            rightHeader="Methods"
            items={health.complex_classes}
            emptyText="No classes detected."
            getValue={(c) => c.method_count}
            icon={Box}
            iconColor="#2EA09E"
          />
        </div>

        {health.external_packages.length > 0 && (
          <Card className="p-5">
            <div className="mb-3 border-b border-[#1C242E] pb-2.5 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
              External Packages ({health.summary.external_package_count})
            </div>
            <div className="flex flex-wrap gap-2">
              {health.external_packages.map((p) => (
                <Badge key={p.id} tone="neutral">
                  {p.label}
                </Badge>
              ))}
              {health.summary.external_package_count > 20 && (
                <Badge tone="ui">
                  +{health.summary.external_package_count - 20} more
                </Badge>
              )}
            </div>
          </Card>
        )}

        {health.summary.truncated && (
          <div className="flex items-center gap-2.5 rounded-[12px] bg-[#11161D] px-4 py-3 text-xs text-[#E6EDF3]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#8B949E]" />
            <span>
              Repository was truncated during analysis. Metrics reflect the first{" "}
              {(health.summary?.file_count ?? 0).toLocaleString()} files only.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
