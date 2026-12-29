import React from "react";
import { ArrowRight, ArrowRightLeft, GitFork, Route, Workflow } from "lucide-react";

const CONFIDENCE_STYLE = {
  verified: {
    label: "verified",
    dot: "bg-[#2EA09E]",
    text: "text-[#2EA09E]",
  },
  inferred: {
    label: "inferred",
    dot: "bg-[#6EA8C7]",
    text: "text-[#6EA8C7]",
  },
  approximate: {
    label: "approx",
    dot: "bg-[#D97706]",
    text: "text-[#D97706]",
  },
  unresolved: {
    label: "unresolved",
    dot: "bg-[#8B949E]",
    text: "text-[#8B949E]",
  },
  unknown: {
    label: "unknown",
    dot: "bg-[#6E7681]",
    text: "text-[#6E7681]",
  },
};

function ConfidencePill({ confidence = "unknown" }) {
  const style = CONFIDENCE_STYLE[confidence] || CONFIDENCE_STYLE.unknown;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[10px] font-medium ${style.text}`}
      title={`Relationship confidence: ${confidence}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      <span>{style.label}</span>
    </span>
  );
}

/**
 * Compact, evidence-backed panel synchronizing AI responses with existing
 * MinusOne visualizations (Function Map, Workflow Explorer, Dependency Graph,
 * Data Flow) and SourceViewer navigation.
 */
export default function AIEvidencePanel({
  executionPaths = [],
  workflowEvidence = [],
  dataflowEvidence = [],
  relationshipEvidence = [],
  onOpenFile,
  onNavigateToView,
  onInvalidRef,
}) {
  const hasPaths = executionPaths.length > 0;
  const hasWorkflows = workflowEvidence.length > 0;
  const hasDataflow = dataflowEvidence.length > 0;
  const importRels = relationshipEvidence.filter(
    (r) => r.relationship === "imports"
  );
  const hasDeps = importRels.length > 0;

  if (!hasPaths && !hasWorkflows && !hasDataflow && !hasDeps) {
    return null;
  }

  return (
    <div
      data-testid="ai-evidence-panel"
      className="space-y-2.5 rounded-[10px] border border-[#232D3A]/85 bg-[#11161D]/70 p-3"
    >
      {hasPaths && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold tracking-wider text-[#8B949E] uppercase">
              Execution Paths
            </span>
          </div>
          <div className="space-y-1.5">
            {executionPaths.slice(0, 3).map((ep, pIdx) => {
              const steps = ep.steps || [];
              const firstResolved = steps.find((s) => s.node?.resolved)?.node;
              return (
                <div
                  key={`${ep.entry}-${pIdx}`}
                  className="rounded-[8px] border border-[#232D3A]/80 bg-[#0B0F14]/75 px-2.5 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1 text-[11.5px]">
                    {steps.map((step, sIdx) => {
                      const n = step.node || {};
                      const clickable = Boolean(n.resolved && n.file);
                      return (
                        <React.Fragment key={`${n.id}-${sIdx}`}>
                          {sIdx > 0 && (
                            <span className="inline-flex items-center gap-1 text-[#6E7681]">
                              <ArrowRight className="h-3 w-3" />
                              <ConfidencePill confidence={step.confidence} />
                            </span>
                          )}
                          {clickable ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenFile?.(n.file, n.line || 1, n.line || 1, n.id)
                              }
                              title={`Open ${n.file}${n.line ? `:${n.line}` : ""}`}
                              className="mo-code cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium text-[#E6EDF3] underline decoration-[#2EA09E]/55 underline-offset-2 transition-colors hover:bg-[#171E27] hover:text-[#38B5B3]"
                            >
                              {n.label}
                            </button>
                          ) : (
                            <span
                              onClick={() => {
                                if (!n.resolved) onInvalidRef?.(n.label);
                              }}
                              title={n.resolved ? n.label : "Unresolved external or dynamic target"}
                              className={`mo-code rounded px-1.5 py-0.5 text-[11px] ${
                                n.resolved
                                  ? "text-[#C9D1D9]"
                                  : "border border-dashed border-[#232D3A] text-[#8B949E]"
                              }`}
                            >
                              {n.label}
                            </span>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {firstResolved && onNavigateToView && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateToView("functions", {
                            symbol: {
                              id: firstResolved.id,
                              file: firstResolved.file,
                              line_start: firstResolved.line,
                            },
                          })
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-[#232D3A] bg-[#11161D] px-2 py-0.5 text-[10.5px] font-medium text-[#C9D1D9] transition-colors hover:border-[#2EA09E]/60 hover:text-[#2EA09E]"
                      >
                        <Workflow className="h-3 w-3 text-[#2EA09E]" />
                        <span>Function Map</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateToView("workflows", {
                            symbol: {
                              id: firstResolved.id,
                              file: firstResolved.file,
                              line_start: firstResolved.line,
                            },
                          })
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-[#232D3A] bg-[#11161D] px-2 py-0.5 text-[10.5px] font-medium text-[#C9D1D9] transition-colors hover:border-[#2EA09E]/60 hover:text-[#2EA09E]"
                      >
                        <Route className="h-3 w-3 text-[#2EA09E]" />
                        <span>Workflow</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(hasDeps || hasDataflow || hasWorkflows) && onNavigateToView && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {hasDeps && (
            <button
              type="button"
              onClick={() => {
                const targetFile = importRels[0]?.source || importRels[0]?.target;
                if (targetFile) {
                  onNavigateToView("dependencies", {
                    symbol: { id: targetFile, file: targetFile },
                  });
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] border border-[#232D3A] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#C9D1D9] transition-colors hover:border-[#2EA09E]/60 hover:text-[#2EA09E]"
            >
              <GitFork className="h-3 w-3 text-[#2EA09E]" />
              <span>Open Dependency Graph</span>
            </button>
          )}
          {hasDataflow && (
            <button
              type="button"
              onClick={() => {
                const df = dataflowEvidence[0];
                onNavigateToView("dataflow", {
                  symbol: { id: df.fqn, file: df.file },
                });
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] border border-[#232D3A] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#C9D1D9] transition-colors hover:border-[#2EA09E]/60 hover:text-[#2EA09E]"
            >
              <ArrowRightLeft className="h-3 w-3 text-[#2EA09E]" />
              <span>Inspect Data Flow</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
