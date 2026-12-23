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
} from "lucide-react";
import { getHealth } from "../../api";
import { Badge, Card, PageHeader, Skeleton } from "../ui/Primitives";

const STAT_CONFIG = [
  { key: "file_count", label: "Files", icon: Files },
  { key: "class_count", label: "Classes", icon: Box },
  { key: "function_count", label: "Functions", icon: Code2 },
  { key: "import_count", label: "Imports", icon: Link2 },
  { key: "external_package_count", label: "Ext. Packages", icon: Package },
  { key: "dependency_edge_count", label: "Dep. Edges", icon: GitFork },
  { key: "knowledge_edge_count", label: "Knowledge Edges", icon: Workflow },
];

function computeScore(health) {
  if (!health) {
    return { score: 0, label: "Unknown", tone: "neutral", stroke: "#8295A2", desc: "Loading…" };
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
      stroke: "#6ee7b7",
      desc: "The codebase is well-structured with balanced module coupling and manageable class sizes.",
    };
  }
  if (score >= 60) {
    return {
      score,
      label: "Fair Coupling",
      tone: "amber",
      stroke: "#fcd34d",
      desc: "Some modules exhibit elevated fan-in or large class surfaces. Worth targeted review.",
    };
  }
  return {
    score,
    label: "Review Recommended",
    tone: "rose",
    stroke: "#fda4af",
    desc: "High fan-in concentration or oversized classes detected. Consider modular refactoring.",
  };
}

function MetricListCard({ title, items, emptyText, renderBadge }) {
  return (
    <Card elevate className="p-5">
      <div className="mb-3 border-b border-[#344956]/70 pb-2.5 text-xs font-bold tracking-wider text-[#A9B8C2] uppercase">
        {title}
      </div>
      {items.length === 0 ? (
        <div className="py-4 text-xs text-[#8295A2]">{emptyText}</div>
      ) : (
        <div className="divide-y divide-[#344956]/50">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 py-2.5 text-xs"
            >
              <span className="mo-code min-w-0 flex-1 font-medium break-all text-[#FFF3E5]">
                {item.is_async ? "async " : ""}
                {item.label}
              </span>
              {renderBadge(item)}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function CodeHealth({ sessionId }) {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    setLoading(true);
    getHealth(sessionId)
      .then(setHealth)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [sessionId]);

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
          <div className="flex items-center gap-2.5 rounded-[12px] border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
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
          subtitle="Coupling, fan-in/fan-out centrality, and structural complexity metrics from static analysis."
        />

        {/* Health Score Hero */}
        <Card elevate className="flex flex-col items-start gap-5 p-6 sm:flex-row sm:items-center">
          <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
            <svg className="h-24 w-24 -rotate-90" viewBox="0 0 84 84">
              <circle
                cx="42"
                cy="42"
                r="34"
                fill="none"
                stroke="#263744"
                strokeWidth="6"
              />
              <circle
                cx="42"
                cy="42"
                r="34"
                fill="none"
                stroke={stroke}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: "stroke-dashoffset 0.55s ease" }}
              />
            </svg>
            <span className="absolute text-2xl font-extrabold text-[#FFF3E5] tabular-nums">
              {score}
            </span>
          </div>

          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold text-[#FFF3E5]">{label}</h2>
              <Badge tone={tone}>{score} / 100</Badge>
            </div>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#A9B8C2]">
              {desc}
            </p>
          </div>
        </Card>

        {/* Summary Stat Strip */}
        <div className="mo-stagger grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {STAT_CONFIG.map(({ key, label: lbl, icon: Icon }) => (
            <Card key={key} elevate className="p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold tracking-wide text-[#8295A2] uppercase whitespace-nowrap">
                  {lbl}
                </span>
                <Icon className="h-3.5 w-3.5 shrink-0 text-[#A9B8C2]" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-[#FFF3E5] tabular-nums">
                {(health.summary[key] ?? 0).toLocaleString()}
              </div>
            </Card>
          ))}
        </div>

        {/* Coupling Metrics */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <MetricListCard
            title="Most Imported Files (High Fan-In)"
            items={health.top_imported_files}
            emptyText="No internal file imports detected."
            renderBadge={(f) => <Badge tone="ui">{f.imported_by}× imported</Badge>}
          />

          <MetricListCard
            title="Files with Most Imports (High Fan-Out)"
            items={health.top_dependent_files}
            emptyText="No outgoing file dependencies detected."
            renderBadge={(f) => (
              <Badge tone="neutral">
                {f.depends_on} {f.depends_on === 1 ? "dep" : "deps"}
              </Badge>
            )}
          />

          <MetricListCard
            title="Most Called Functions"
            items={health.top_called_functions}
            emptyText="No cross-function call edges detected."
            renderBadge={(f) => (
              <Badge tone="emerald">
                {f.callers} {f.callers === 1 ? "caller" : "callers"}
              </Badge>
            )}
          />

          <MetricListCard
            title="Largest Classes (Method Count)"
            items={health.complex_classes}
            emptyText="No classes detected."
            renderBadge={(c) => (
              <Badge tone={c.method_count > 12 ? "amber" : "neutral"}>
                {c.method_count} {c.method_count === 1 ? "method" : "methods"}
              </Badge>
            )}
          />
        </div>

        {health.external_packages.length > 0 && (
          <Card elevate className="p-5">
            <div className="mb-3 border-b border-[#344956]/70 pb-2.5 text-xs font-bold tracking-wider text-[#A9B8C2] uppercase">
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
          <div className="flex items-center gap-2.5 rounded-[12px] border border-amber-700/60 bg-amber-950/35 px-4 py-3 text-xs text-amber-100">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              Repository was truncated during analysis. Metrics reflect the first{" "}
              {health.summary.file_count.toLocaleString()} files only.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
