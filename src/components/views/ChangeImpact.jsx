import React, { useState, useMemo, useEffect, useCallback } from "react";
import {
  Zap,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  AlertCircle,
  FileCode2,
  Box,
  Code2,
  Info,
  GitFork,
  Workflow,
  SlidersHorizontal,
  ArrowRightLeft,
  RotateCcw,
} from "lucide-react";
import { getImpact } from "../../api";
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from "../ui/Primitives";
import AskAIButton from "../ui/AskAIButton";
import { InfoButton } from "../ui/ContextualHelp";
import { MaskReveal } from "../ui/MotionPrimitives";
import { useToast } from "../ui/ToastProvider";
import { useSuccessPulse } from "../../utils/motionSystem";

function ImpactSection({ title, icon: Icon, items, emptyText, onSelectItem, onOpenFile, helpId }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b border-[#232D3A]/70 pb-2.5">
        <div className="flex items-center gap-2 text-sm font-bold text-[#E6EDF3]">
          <Icon className="h-4 w-4 text-[#8B949E]" />
          <span>{title}</span>
          {helpId && <InfoButton helpId={helpId} />}
        </div>
        <Badge tone="ui">{items.length}</Badge>
      </div>

      {items.length === 0 ? (
        <Card className="p-5 text-xs text-[#6E7681]">{emptyText}</Card>
      ) : (
        <div className="mo-stagger space-y-2.5">
          {items.map((item, i) => (
            <Card
              key={item.id + i}
              elevate
              style={{ "--mo-hover-scale": "1.016" }}
              className="mo-clickable p-4"
              onClick={() => onSelectItem?.(item.id)}
              title="Click to analyze this node"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectItem?.(item.id);
                }
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="mo-code text-xs font-bold break-all text-[#E6EDF3]">
                  {item.label || item.id}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone="neutral">{item.type}</Badge>
                  <Badge tone={item.depth === 1 ? "ui" : "amber"}>
                    depth {item.depth}
                  </Badge>
                  {item.confidence && (
                    <Badge
                      tone={
                        item.confidence === "verified"
                          ? "emerald"
                          : item.confidence === "inferred"
                          ? "sky"
                          : "neutral"
                      }
                    >
                      {item.confidence}
                    </Badge>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge tone="sky">{item.relationship}</Badge>
                <span className="text-xs leading-relaxed text-[#8B949E]">
                  {item.explanation}
                </span>
              </div>
              {item.file && onOpenFile && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#232D3A]/60 pt-2 text-[11px]">
                  <span className="mo-code truncate text-[#6E7681]">
                    {item.file}
                    {item.line ? `:${item.line}` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenFile(item.file, item.line || 1, item.line || 1, item.id);
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#2EA09E] hover:bg-[#171E27]"
                  >
                    <FileCode2 className="h-3 w-3" />
                    <span>Open Source</span>
                  </button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ChangeImpact({
  data,
  sessionId,
  initialNodeId,
  onOpenFile,
  onNavigateToView,
  onNavigate,
  onAskAI,
}) {
  const [query, setQuery] = useState(initialNodeId || "");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();
  const { pulsing: impactSuccess, trigger: triggerImpactSuccess } = useSuccessPulse(550);

  const allNodes = useMemo(() => {
    const nodes = [];
    for (const n of data.knowledge_graph.nodes) {
      if (n.type === "class" || n.type === "function") {
        nodes.push({ id: n.id, label: n.label, type: n.type });
      }
    }
    for (const n of data.dependency_graph.nodes) {
      if (n.type === "file") {
        nodes.push({ id: n.id, label: n.id, type: "file" });
      }
    }
    return nodes;
  }, [data]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allNodes.slice(0, 6);
    return allNodes
      .filter((n) => n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q))
      .slice(0, 8);
  }, [allNodes, query]);

  const analyze = useCallback(
    async (nodeId) => {
      setLoading(true);
      setError(null);
      setResult(null);
      setQuery(nodeId);
      try {
        const res = await getImpact(sessionId, nodeId);
        setResult(res);
        triggerImpactSuccess();
      } catch (err) {
        setError(err.message);
        toast.error(err.message || "Failed to analyze change impact");
      } finally {
        setLoading(false);
      }
    },
    [sessionId, toast]
  );

  useEffect(() => {
    if (initialNodeId) {
      analyze(initialNodeId);
    }
  }, [initialNodeId, analyze]);

  return (
    <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <PageHeader
          icon={Zap}
          title="Change Impact"
          helpId="impact-feature"
          subtitle="Select a function, class, or file to trace upstream dependencies and downstream blast radius."
        />

        {/* Search & Quick Suggestions Card */}
        <Card className={`p-4 sm:p-5 transition-opacity duration-250 ${result && !loading ? "opacity-80 hover:opacity-100 focus-within:opacity-100" : ""}`}>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#6E7681]" />
              <input
                className="mo-code w-full rounded-[10px] border border-[#232D3A] bg-[#0B0F14] py-2.5 pr-4 pl-10 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/65 focus:outline-none"
                placeholder="Search for a function, class, or file path…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim()) analyze(query.trim());
                }}
              />
            </div>
            <Button
              size="md"
              variant="primary"
              loading={loading}
              loadingLabel="Analyzing…"
              disabled={!query.trim() || loading}
              onClick={() => analyze(query.trim())}
            >
              <Zap className="h-3.5 w-3.5" />
              Analyze Impact
            </Button>
          </div>

          {suggestions.length > 0 && (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-[#232D3A]/70 pt-3">
              <span className="mr-1 text-[11px] font-semibold text-[#6E7681]">
                {query.trim() ? "Matches:" : "Quick picks:"}
              </span>
              {suggestions.map((s) => {
                const Icon =
                  s.type === "file" ? FileCode2 : s.type === "class" ? Box : Code2;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => analyze(s.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#0B0F14] px-2.5 py-1 text-[11.5px] font-medium text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  >
                    <Icon className="h-3 w-3" />
                    <span className="mo-code">{s.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {error && (
          <div className="flex items-center gap-2.5 rounded-[12px] bg-[#11161D] px-4 py-3 text-xs text-[#E6EDF3]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#8B949E]" />
            <span>{error}</span>
          </div>
        )}

        {loading && (
          <div className="space-y-4">
            <Skeleton className="h-20 w-full" />
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Skeleton className="h-48 w-full" />
              <Skeleton className="h-48 w-full" />
            </div>
          </div>
        )}

        {!result && !loading && !error && (
          <EmptyState
            icon={Zap}
            title="Choose a symbol or file to simulate impact"
            description="Pick any suggestion above or enter a full symbol identifier (such as app.services.analyzer.analyze) or file path."
          />
        )}

        {result && !loading && (
          <MaskReveal className="space-y-6">
            <Card glassLevel={3} pulseSuccess={impactSuccess} className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <div className="text-[11px] font-bold tracking-wider text-[#6E7681] uppercase">
                  Target Under Analysis
                </div>
                <div className="mo-code mt-1 text-base font-bold break-all text-[#E6EDF3]">
                  {result.source.label}
                </div>
                <div className="mo-code mt-1 text-xs text-[#8B949E]">
                  {result.source.id}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ui">{result.source.type}</Badge>
                {onNavigateToView && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onNavigateToView("dependencies", {
                        symbol: { id: result.source.id },
                      })
                    }
                  >
                    <GitFork className="h-3.5 w-3.5" />
                    Dependency Graph
                  </Button>
                )}
                {onNavigateToView && result.source.type !== "file" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onNavigateToView("functions", {
                        symbol: { id: result.source.id },
                      })
                    }
                  >
                    <Workflow className="h-3.5 w-3.5" />
                    Function Map
                  </Button>
                )}
                {onNavigate && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      onNavigate("simplified", {
                        simplificationScope:
                          result.source.type === "file"
                            ? { level: "file", fileId: result.source.id }
                            : { level: "function", functionId: result.source.id },
                      })
                    }
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Simplified View
                  </Button>
                )}
                {onOpenFile && (result.source.file || result.source.type === "file") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      onOpenFile(
                        result.source.file || result.source.id,
                        result.source.line || 1,
                        result.source.line || 1,
                        result.source.id
                      )
                    }
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    View Source
                  </Button>
                )}
                {onNavigateToView && result.related_dataflow?.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onNavigateToView("dataflow", {
                        symbol: {
                          id: result.related_dataflow[0].fqn,
                          file: result.related_dataflow[0].file,
                        },
                      })
                    }
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    Data Flow
                  </Button>
                )}
                {onAskAI && (
                  <div className="w-28">
                    <AskAIButton
                      elementLabel={result.source.label}
                      onClick={() =>
                        onAskAI({
                          viewId: "impact",
                          viewLabel: "Change Impact",
                          node: {
                            id: result.source.id,
                            label: result.source.label,
                            type: result.source.type,
                            file: result.source.file,
                            line_start: result.source.line,
                          },
                          extra: {
                            workflowDescription: result.risk_assessment?.summary,
                          },
                        })
                      }
                    />
                  </div>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setResult(null);
                    setQuery("");
                  }}
                  title="Reset impact target"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>
              </div>
            </Card>

            {result.risk_assessment && (
              <Card className="space-y-2.5 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      tone={
                        result.risk_assessment.level === "high"
                          ? "rose"
                          : result.risk_assessment.level === "medium"
                          ? "amber"
                          : result.risk_assessment.level === "low"
                          ? "emerald"
                          : "neutral"
                      }
                    >
                      {result.risk_assessment.label}
                    </Badge>
                    <span className="text-xs text-[#8B949E]">
                      {result.risk_assessment.summary}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6E7681]">
                    {result.affected_entry_points?.length > 0 && (
                      <span>{result.affected_entry_points.length} API/entry point(s)</span>
                    )}
                    {result.related_workflows?.length > 0 && (
                      <span>· {result.related_workflows.length} workflow(s)</span>
                    )}
                    {result.related_dataflow?.length > 0 && (
                      <span>· {result.related_dataflow.length} data-flow fn(s)</span>
                    )}
                  </div>
                </div>
                {result.risk_assessment.factors?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {result.risk_assessment.factors.map((f, idx) => (
                      <span
                        key={idx}
                        className="rounded-[7px] border border-[#232D3A] bg-[#0B0F14]/70 px-2.5 py-1 text-[11px] text-[#C9D1D9]"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </Card>
            )}

            <div className="grid grid-cols-1 gap-7 lg:grid-cols-2">
              <ImpactSection
                title="Affected by this change"
                icon={ArrowUpRight}
                helpId="metric-direct-impact"
                items={result.affected_by_change}
                emptyText="No other code statically references this symbol."
                onSelectItem={analyze}
                onOpenFile={onOpenFile}
              />

              <ImpactSection
                title="This component depends on"
                icon={ArrowDownRight}
                helpId="metric-indirect-impact"
                items={result.depends_on}
                emptyText="No static dependencies detected."
                onSelectItem={analyze}
                onOpenFile={onOpenFile}
              />
            </div>

            <div className="mo-glass-l2 flex items-start gap-2.5 px-4 py-3 text-xs text-[#8B949E]">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#E6EDF3]" />
              <span>{result.note}</span>
            </div>
          </MaskReveal>
        )}
      </div>
    </div>
  );
}
