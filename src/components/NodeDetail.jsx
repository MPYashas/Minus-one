import React from "react";
import {
  X,
  FileCode2,
  Zap,
  Layers,
  Box,
  Code2,
  Package,
  Folder,
  Route,
  Workflow,
  GitFork,
  ArrowUpRight,
  ArrowDownLeft,
  AlertCircle,
  ArrowRightLeft,
} from "lucide-react";
import { Badge, Button, Skeleton } from "./ui/Primitives";
import AskAIButton from "./ui/AskAIButton";

function MetaSection({ label, children }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
        {label}
      </div>
      <div>{children}</div>
    </div>
  );
}

const TYPE_ICON = {
  file: FileCode2,
  directory: Folder,
  class: Box,
  function: Code2,
  method: Code2,
  variable: Layers,
  package: Package,
};

export default function NodeDetail({
  node,
  symbolContext,
  symbolLoading = false,
  currentTab,
  onClose,
  onOpenFile,
  onAnalyzeImpact,
  onNavigateToView,
  onSelectRelatedSymbol,
  onAskAI,
}) {
  if (!node) return null;
  const m = node.metadata || {};
  const sym = symbolContext?.symbol || {};
  const rels = symbolContext?.relationships || {};
  const reps = symbolContext?.representations || {};

  const Icon = TYPE_ICON[node.type] || Box;
  const sourceFile =
    sym.file || (node.type === "file" ? node.id : typeof m.file === "string" ? m.file : null);
  const lineStart = sym.line_start ?? m.line ?? null;
  const lineEnd = sym.line_end ?? m.end_line ?? lineStart;

  const showFnMap =
    reps.function_map?.available && currentTab !== "knowledge";
  const showDepGraph =
    reps.dependency_graph?.available && currentTab !== "dependencies";
  const showWorkflow = reps.workflow_explorer?.available;

  return (
    <div className="mo-view-enter flex h-full flex-col bg-[#11161D]/62 text-[#E6EDF3]">
      <div className="flex items-start justify-between gap-3 border-b border-[#232D3A]/75 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 text-[#E6EDF3]">
              <Icon className="h-4 w-4" />
            </div>
            <h3 className="truncate text-sm font-bold text-[#E6EDF3]" title={node.label}>
              {node.label}
            </h3>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Badge tone="ui">{sym.type || node.type}</Badge>
            {(m.is_entry_point || sym.is_entry_point) && <Badge tone="amber">Entry Point</Badge>}
            {(m.is_async || sym.is_async) && <Badge tone="sky">async</Badge>}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-[8px] p-1.5 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <MetaSection label={node.type === "file" || node.type === "directory" ? "Path" : "Identifier"}>
          <div className="mo-code rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 px-3 py-2 text-[11.5px] break-all text-[#8B949E]">
            {sym.id || node.id}
          </div>
        </MetaSection>

        {sourceFile && (
          <MetaSection label="Source Location">
            <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 px-3 py-2 text-xs">
              <div className="mo-code break-all font-semibold text-[#E6EDF3]">{sourceFile}</div>
              {lineStart != null && (
                <div className="mt-1 text-[11px] text-[#6E7681]">
                  {lineEnd && lineEnd !== lineStart
                    ? `Lines ${lineStart}–${lineEnd}`
                    : `Line ${lineStart}`}
                </div>
              )}
              {symbolContext?.source_error && (
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-200">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{symbolContext.source_error}</span>
                </div>
              )}
            </div>
          </MetaSection>
        )}

        {m.layer && (
          <MetaSection label="Architectural Layer">
            <Badge tone="neutral">{m.layer}</Badge>
          </MetaSection>
        )}

        {(sym.module || m.module) && (
          <MetaSection label="Module">
            <span className="mo-code text-xs break-all text-[#8B949E]">{sym.module || m.module}</span>
          </MetaSection>
        )}

        {node.type === "class" && (
          <>
            {m.bases?.length > 0 && (
              <MetaSection label="Extends">
                <div className="flex flex-wrap gap-1.5">
                  {m.bases.map((b, i) => (
                    <span
                      key={`${b}-${i}`}
                      className="mo-code rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 px-2 py-0.5 text-[11px] text-[#E6EDF3]"
                    >
                      {String(b)}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}

            {m.methods?.length > 0 && (
              <MetaSection label={`Methods (${m.methods.length})`}>
                <div className="flex flex-wrap gap-1.5">
                  {m.methods.slice(0, 20).map((mth, i) => {
                    const name = typeof mth === "string" ? mth : mth?.name || "method";
                    const isAsync = typeof mth === "object" && mth?.is_async;
                    const mLine = typeof mth === "object" ? mth?.line : null;
                    const mEnd = typeof mth === "object" ? mth?.end_line : mLine;
                    return (
                      <button
                        key={`${name}-${i}`}
                        type="button"
                        onClick={() => {
                          if (sourceFile && mLine && onOpenFile) {
                            onOpenFile(sourceFile, mLine, mEnd);
                          }
                        }}
                        className="mo-code cursor-pointer rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 px-2 py-0.5 text-[11px] text-[#8B949E] transition-colors hover:border-[#8B949E]/45 hover:bg-[#171E27] hover:text-[#E6EDF3]"
                        title={mLine ? `View ${name} at line ${mLine}` : name}
                      >
                        {isAsync ? "async " : ""}
                        {name}()
                      </button>
                    );
                  })}
                  {m.methods.length > 20 && (
                    <span className="rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 px-2 py-0.5 text-[11px] text-[#6E7681]">
                      +{m.methods.length - 20} more
                    </span>
                  )}
                </div>
              </MetaSection>
            )}
          </>
        )}

        {node.type === "function" && (
          <>
            {m.params?.length > 0 && (
              <MetaSection label={`Parameters (${m.params.length})`}>
                <div className="flex flex-wrap gap-1.5">
                  {m.params.map((p, i) => (
                    <span
                      key={`${p}-${i}`}
                      className="mo-code rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 px-2 py-0.5 text-[11px] text-[#E6EDF3]"
                    >
                      {String(p)}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}
            {m.returns && (
              <MetaSection label="Return Type">
                <span className="mo-code text-xs text-[#8B949E]">{m.returns}</span>
              </MetaSection>
            )}
          </>
        )}

        {symbolLoading && (
          <div className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-14 w-full" />
          </div>
        )}

        {!symbolLoading && rels.callers?.length > 0 && (
          <MetaSection label={`Called By (${rels.callers.length})`}>
            <div className="space-y-1">
              {rels.callers.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectRelatedSymbol?.(c)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#171E27]"
                >
                  <ArrowDownLeft className="h-3 w-3 shrink-0 text-[#84B59A]" />
                  <span className="mo-code truncate font-medium text-[#E6EDF3]">{c.name}</span>
                  {c.file && (
                    <span className="mo-code ml-auto truncate text-[10px] text-[#6E7681]">
                      {c.file.split("/").pop()}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </MetaSection>
        )}

        {!symbolLoading && rels.callees?.length > 0 && (
          <MetaSection label={`Calls (${rels.callees.length})`}>
            <div className="space-y-1">
              {rels.callees.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectRelatedSymbol?.(c)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#171E27]"
                >
                  <ArrowUpRight className="h-3 w-3 shrink-0 text-[#6EA8C7]" />
                  <span className="mo-code truncate font-medium text-[#E6EDF3]">{c.name}</span>
                  {c.file && (
                    <span className="mo-code ml-auto truncate text-[10px] text-[#6E7681]">
                      {c.file.split("/").pop()}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </MetaSection>
        )}

        {!symbolLoading && rels.dependencies?.length > 0 && (
          <MetaSection label={`Dependencies (${rels.dependencies.length})`}>
            <div className="flex flex-wrap gap-1.5">
              {rels.dependencies.slice(0, 10).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelectRelatedSymbol?.(d)}
                  className="mo-code cursor-pointer rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 px-2 py-0.5 text-[11px] text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                >
                  {d.name}
                </button>
              ))}
            </div>
          </MetaSection>
        )}

        {node.type === "directory" && m.file_count !== undefined && (
          <MetaSection label="Files in Subtree">
            <span className="text-sm font-semibold text-[#E6EDF3]">{m.file_count}</span>
          </MetaSection>
        )}

        {node.type === "package" && (
          <MetaSection label="Origin">
            <Badge tone="rose">External package dependency</Badge>
          </MetaSection>
        )}
      </div>

      {(onAskAI || sourceFile || showFnMap || showDepGraph || showWorkflow || (node.type !== "directory" && node.type !== "package")) && (
        <div className="flex flex-col gap-2 border-t border-[#232D3A]/75 bg-[#0B0F14]/50 px-5 py-3.5">
          {onAskAI && (
            <AskAIButton
              elementLabel={node.label}
              onClick={() => onAskAI(node, symbolContext)}
            />
          )}
          {sourceFile && onOpenFile && (
            <Button
              size="sm"
              variant="primary"
              className="w-full"
              onClick={() => onOpenFile(sourceFile, lineStart, lineEnd, sym.id || node.id)}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              View Source Code{lineStart ? ` (L${lineStart}${lineEnd && lineEnd !== lineStart ? `–${lineEnd}` : ""})` : ""}
            </Button>
          )}
          {showFnMap && onNavigateToView && (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => onNavigateToView("functions", symbolContext)}
            >
              <Workflow className="h-3.5 w-3.5" />
              View in Function Map
            </Button>
          )}
          {showDepGraph && onNavigateToView && (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => onNavigateToView("dependencies", symbolContext)}
            >
              <GitFork className="h-3.5 w-3.5" />
              View in Dependency Graph
            </Button>
          )}
          {showWorkflow && onNavigateToView && (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => onNavigateToView("workflows", symbolContext)}
            >
              <Route className="h-3.5 w-3.5" />
              View in Workflow Explorer
            </Button>
          )}
          {(node.type === "function" || node.type === "file") &&
            sourceFile?.endsWith(".py") &&
            onNavigateToView && (
              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                onClick={() =>
                  onNavigateToView("dataflow", symbolContext || { symbol: { id: node.id, type: node.type, file: sourceFile } })
                }
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                View Data Flow
              </Button>
            )}
          {node.type !== "directory" && node.type !== "package" && onAnalyzeImpact && (
            <Button
              size="sm"
              variant="ghost"
              className="w-full"
              onClick={() => onAnalyzeImpact(node.id)}
            >
              <Zap className="h-3.5 w-3.5" />
              Analyze Change Impact
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
