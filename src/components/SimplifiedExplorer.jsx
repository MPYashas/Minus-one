import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Layers,
  EyeOff,
  Crosshair,
  FolderOpen,
  FileCode2,
  Code2,
  Maximize2,
  Minimize2,
  ArrowRight,
  Info,
  AlertTriangle,
  Workflow,
  GitFork,
} from "lucide-react";
import { getSimplificationView } from "../api";
import ProgressiveGraph from "./ProgressiveGraph";
import WorkflowCanvas from "./WorkflowCanvas";
import { Badge, Button, Card, EmptyState, Skeleton } from "./ui/Primitives";
import { simplifyGraphData } from "../utils/graphSimplification";

export const ABSTRACTION_STEPS = [
  { id: "application", label: "Application" },
  { id: "module", label: "Module" },
  { id: "file", label: "File" },
  { id: "function", label: "Function" },
  { id: "code", label: "Code" },
];

const TIER_TONE = {
  "High Connectivity": "amber",
  "Moderate Connectivity": "sky",
  "Low Connectivity": "neutral",
};

export default function SimplifiedExplorer({
  sessionId,
  initialScope,
  onOpenFile,
  onNavigateToView,
  onSelectSymbolId,
}) {
  const [scope, setScope] = useState({
    level: initialScope?.level || "application",
    moduleId: initialScope?.moduleId || null,
    fileId: initialScope?.fileId || null,
    functionId: initialScope?.functionId || null,
  });
  const [expandedModules, setExpandedModules] = useState([]);
  const [viewCache, setViewCache] = useState({});
  const [viewState, setViewState] = useState({ status: "loading", data: null, error: null });

  const [hideExternal, setHideExternal] = useState(false);
  const [importanceFilter, setImportanceFilter] = useState("all");
  const [relationshipFilter, setRelationshipFilter] = useState("all");
  const [focusSelected, setFocusSelected] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedNode, setSelectedNode] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);

  const cacheRef = useRef(viewCache);
  cacheRef.current = viewCache;

  useEffect(() => {
    if (!initialScope) return;
    setScope({
      level: initialScope.level || "application",
      moduleId: initialScope.moduleId || null,
      fileId: initialScope.fileId || null,
      functionId: initialScope.functionId || null,
    });
    setSelectedNode(null);
  }, [initialScope]);

  const cacheKey = useMemo(
    () =>
      JSON.stringify({
        sessionId,
        ...scope,
        expand: [...expandedModules].sort(),
      }),
    [sessionId, scope, expandedModules]
  );

  useEffect(() => {
    const cached = cacheRef.current[cacheKey];
    if (cached) {
      setViewState({ status: "ok", data: cached, error: null });
      return;
    }

    let cancelled = false;
    setViewState((prev) => ({ status: "loading", data: prev.data, error: null }));

    getSimplificationView(sessionId, {
      level: scope.level,
      moduleId: scope.moduleId,
      fileId: scope.fileId,
      functionId: scope.functionId,
      expand: scope.level === "application" ? expandedModules : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        setViewCache((prev) => ({ ...prev, [cacheKey]: res }));
        setViewState({ status: "ok", data: res, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setViewState({
            status: "error",
            data: null,
            error: err.message || "Failed to load simplified view.",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, sessionId, scope, expandedModules]);

  const data = viewState.data;
  const rawGraph = data?.graph || { nodes: [], edges: [] };

  const simplifiedGraph = useMemo(() => {
    return simplifyGraphData(rawGraph.nodes, rawGraph.edges, {
      hideExternal,
      importanceFilter,
      relationshipFilter,
      focusSelected,
      selectedNodeId: selectedNode?.id,
      searchQuery,
    });
  }, [
    rawGraph,
    hideExternal,
    importanceFilter,
    relationshipFilter,
    focusSelected,
    selectedNode,
    searchQuery,
  ]);

  const transitionTo = useCallback((nextScope) => {
    setSelectedNode(null);
    setFocusSelected(false);
    setRelationshipFilter("all");
    setScope((prev) => ({ ...prev, ...nextScope }));
  }, []);

  const handleBreadcrumbClick = (crumb) => {
    if (crumb.level === "application") {
      transitionTo({ level: "application", moduleId: null, fileId: null, functionId: null });
    } else if (crumb.level === "module") {
      transitionTo({ level: "module", moduleId: crumb.id, fileId: null, functionId: null });
    } else if (crumb.level === "file") {
      transitionTo({ level: "file", fileId: crumb.id, functionId: null });
    } else if (crumb.level === "function") {
      transitionTo({ level: "function", functionId: crumb.id });
    } else if (crumb.level === "code") {
      transitionTo({ level: "code" });
    }
  };

  const handleDrillDownNode = useCallback(
    (node) => {
      if (!node) return;
      if (node.type === "module_group") {
        transitionTo({ level: "module", moduleId: node.id, fileId: null, functionId: null });
      } else if (node.type === "file") {
        const filePath = node.metadata?.file || node.id.replace(/^file:/, "");
        transitionTo({ level: "file", fileId: filePath, functionId: null });
      } else if (node.type === "function" || node.type === "class") {
        if (scope.level === "function" && node.id === scope.functionId) {
          transitionTo({ level: "code", functionId: node.id });
        } else {
          transitionTo({
            level: "function",
            fileId: node.metadata?.file || scope.fileId,
            functionId: node.id,
          });
        }
      }
    },
    [scope.level, scope.functionId, scope.fileId, transitionTo]
  );

  const toggleExpandModule = (modId) => {
    setExpandedModules((prev) =>
      prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId]
    );
  };

  const handleSelectNode = (node) => {
    setSelectedNode(node);
    if (node && node.type !== "module_group" && onSelectSymbolId) {
      onSelectSymbolId(node.id, node);
    }
  };

  const breadcrumbs = data?.breadcrumbs || [{ level: "application", label: "Application", id: null }];
  const selConn = selectedNode?.metadata?.connectivity;
  const isModExpanded =
    selectedNode?.type === "module_group" && expandedModules.includes(selectedNode.id);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-transparent">
      {/* Compact Abstraction Level Selector + Breadcrumbs */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#A9B8C2]/15 bg-[#071721]/65 px-4 py-2 sm:px-6">
        {/* 5-Level Selector */}
        <div className="flex flex-wrap items-center gap-1 rounded-[10px] border border-[#344956] bg-[#0C1E2A]/75 p-0.5">
          {ABSTRACTION_STEPS.map((step, idx) => {
            const active = scope.level === step.id;
            return (
              <React.Fragment key={step.id}>
                <button
                  type="button"
                  onClick={() => transitionTo({ level: step.id })}
                  className={`cursor-pointer rounded-[8px] px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#344956] text-[#FFF3E5] shadow-xs"
                      : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                  }`}
                >
                  {step.label}
                </button>
                {idx < ABSTRACTION_STEPS.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-[#4F6878]" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Breadcrumbs */}
        <div className="flex flex-wrap items-center gap-1 text-xs">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={`${crumb.level}-${idx}`}>
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(crumb)}
                  className={`cursor-pointer rounded-[6px] px-2 py-0.5 transition-colors ${
                    isLast
                      ? "bg-[#344956]/75 font-semibold text-[#FFF3E5]"
                      : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                  }`}
                >
                  {crumb.label}
                </button>
                {!isLast && <ChevronRight className="h-3.5 w-3.5 text-[#4F6878]" />}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Complexity & Simplification Controls */}
      {scope.level !== "code" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#344956]/60 bg-[#0C1E2A]/45 px-4 py-2 sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHideExternal((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                hideExternal
                  ? "border-[#496373] bg-[#344956] text-[#FFF3E5]"
                  : "border-[#344956] bg-[#071721]/70 text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
              }`}
              title="Hide external library dependencies"
            >
              <EyeOff className="h-3 w-3" />
              Hide External
            </button>

            <select
              value={importanceFilter}
              onChange={(e) => setImportanceFilter(e.target.value)}
              aria-label="Filter by connectivity tier"
              className="cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/80 px-2.5 py-1 text-[11.5px] font-medium text-[#FFF3E5] focus:outline-none"
            >
              <option value="all">All Connectivity</option>
              <option value="moderate_plus">Moderate &amp; High</option>
              <option value="high_only">High Connectivity Only</option>
            </select>

            <select
              value={relationshipFilter}
              onChange={(e) => setRelationshipFilter(e.target.value)}
              aria-label="Filter by relationship kind"
              className="cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/80 px-2.5 py-1 text-[11.5px] font-medium text-[#FFF3E5] focus:outline-none"
            >
              <option value="all">All Relationships</option>
              <option value="imports">Imports</option>
              <option value="calls">Function Calls</option>
              <option value="inherits">Class Inheritance</option>
              <option value="direct" disabled={!selectedNode}>Direct (Selected)</option>
              <option value="indirect" disabled={!selectedNode}>Indirect (Selected)</option>
              <option value="incoming" disabled={!selectedNode}>Incoming (Selected)</option>
              <option value="outgoing" disabled={!selectedNode}>Outgoing (Selected)</option>
            </select>

            {selectedNode && (
              <button
                type="button"
                onClick={() => setFocusSelected((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  focusSelected
                    ? "border-[#84B59A]/60 bg-[#84B59A]/15 text-[#FFF3E5]"
                    : "border-[#344956] bg-[#071721]/70 text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                }`}
              >
                <Crosshair className="h-3 w-3" />
                Focus Dependencies
              </button>
            )}

            {expandedModules.length > 0 && scope.level === "application" && (
              <button
                type="button"
                onClick={() => setExpandedModules([])}
                className="inline-flex cursor-pointer items-center gap-1 rounded-[8px] border border-[#344956] bg-[#071721]/70 px-2.5 py-1 text-[11.5px] font-medium text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
              >
                <Minimize2 className="h-3 w-3" />
                Collapse Groups ({expandedModules.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter visible nodes…"
              className="w-44 rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2.5 py-1 text-xs text-[#FFF3E5] placeholder:text-[#8295A2] focus:border-[#A9B8C2]/55 focus:outline-none"
            />
            <span className="hidden text-[11px] text-[#8295A2] md:inline">
              {simplifiedGraph.nodes.length} nodes · {simplifiedGraph.edges.length} links
            </span>
          </div>
        </div>
      )}

      {/* Main Viewport + Inspector */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {viewState.status === "loading" && !data && (
            <div className="flex h-full items-center justify-center p-6">
              <div className="w-72 space-y-2.5">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-32 w-full" />
              </div>
            </div>
          )}

          {viewState.status === "error" && (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                icon={AlertTriangle}
                title="Unable to build simplified view"
                description={viewState.error}
              />
            </div>
          )}

          {data && scope.level === "code" && (
            <div className="flex h-full flex-col">
              {data.workflow ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#344956]/70 bg-[#071721]/65 px-4 py-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Badge tone="sky">Level 5 · Code Statements</Badge>
                      <span className="mo-code font-semibold text-[#FFF3E5]">
                        {data.workflow.name}
                      </span>
                      <span className="mo-code text-[#8295A2]">
                        {data.workflow.file}:L{data.workflow.line_start}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onOpenFile?.(
                            data.workflow.file,
                            data.workflow.line_start,
                            data.workflow.line_end
                          )
                        }
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        Open Source
                      </Button>
                    </div>
                  </div>
                  <div className="min-h-0 flex-1">
                    <WorkflowCanvas
                      nodes={data.workflow.nodes}
                      edges={data.workflow.edges}
                      selectedNodeId={selectedNode?.id}
                      exportMeta={{
                        visualizationName: "Code-Level Workflow",
                        vizSlug: "workflow",
                        detailName: data.workflow.entry_point,
                        title: `Code Flow · ${data.workflow.name}`,
                        subtitle: `${data.workflow.file} · Level 5 Code Statements`,
                      }}
                      onNodeSelect={(n) => setSelectedNode(n)}
                      onNodeOpenSource={(n) =>
                        n?.file && onOpenFile?.(n.file, n.line_start, n.line_end)
                      }
                    />
                  </div>
                </>
              ) : (
                <div className="flex h-full items-center justify-center p-6">
                  <EmptyState
                    icon={Code2}
                    title="No statement flow extracted for this scope"
                    description="Open the source file directly or select a Python function to inspect its control-flow statements."
                    action={
                      scope.fileId && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => onOpenFile?.(scope.fileId, 1)}
                        >
                          Open Source File
                        </Button>
                      )
                    }
                  />
                </div>
              )}
            </div>
          )}

          {data && scope.level !== "code" && (
            <ProgressiveGraph
              graph={simplifiedGraph}
              selectedNodeId={selectedNode?.id}
              focusRequest={focusRequest}
              exportMeta={{
                visualizationName: "Simplified Map",
                vizSlug: "simplified-map",
                detailName: scope.level,
                title: `Simplified Architecture · ${scope.level}`,
                subtitle: `${simplifiedGraph.nodes.length} nodes · ${simplifiedGraph.edges.length} links`,
              }}
              onNodeSelect={handleSelectNode}
              onNodeDrillDown={handleDrillDownNode}
            />
          )}
        </div>

        {/* Right Contextual Inspector */}
        {selectedNode && scope.level !== "code" && (
          <aside className="absolute inset-y-0 right-0 z-20 flex w-84 max-w-[90vw] flex-col border-l border-[#344956] bg-[#0C1E2A]/90 backdrop-blur-2xl shadow-2xl md:static md:w-84 md:shrink-0 md:bg-[#0C1E2A]/68">
            <div className="border-b border-[#344956]/75 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <Badge tone="ui">{selectedNode.type.replace(/_/g, " ")}</Badge>
                {selConn?.tier && (
                  <Badge tone={TIER_TONE[selConn.tier] || "neutral"}>{selConn.tier}</Badge>
                )}
              </div>
              <div className="mo-code mt-2 truncate text-sm font-bold text-[#FFF3E5]">
                {selectedNode.label}
              </div>
              {selectedNode.type === "module_group" && selectedNode.metadata?.responsibility && (
                <p className="mt-1 text-xs text-[#A9B8C2]">
                  {selectedNode.metadata.responsibility} ({selectedNode.metadata.grouping_confidence} confidence)
                </p>
              )}
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {selConn && (
                <Card className="space-y-1.5 p-3">
                  <div className="text-[10.5px] font-bold tracking-wider text-[#8295A2] uppercase">
                    Connectivity Metrics
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[#A9B8C2]">
                    <div>Incoming: <span className="font-semibold text-[#FFF3E5]">{selConn.in_degree ?? 0}</span></div>
                    <div>Outgoing: <span className="font-semibold text-[#FFF3E5]">{selConn.out_degree ?? 0}</span></div>
                    {selConn.callers_count != null && (
                      <div>Callers: <span className="font-semibold text-[#FFF3E5]">{selConn.callers_count}</span></div>
                    )}
                    {selConn.connected_files != null && (
                      <div>Linked Files: <span className="font-semibold text-[#FFF3E5]">{selConn.connected_files}</span></div>
                    )}
                  </div>
                  <div className="flex items-start gap-1.5 pt-1 text-[10.5px] leading-snug text-[#8295A2]">
                    <Info className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>Static reference density; does not imply business criticality.</span>
                  </div>
                </Card>
              )}

              {selectedNode.type === "module_group" && selectedNode.metadata?.files?.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-bold tracking-wider text-[#8295A2] uppercase">
                    Files in Module ({selectedNode.metadata.files.length})
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {selectedNode.metadata.files.map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => transitionTo({ level: "file", moduleId: selectedNode.id, fileId: fp })}
                        className="mo-code flex w-full cursor-pointer items-center justify-between rounded-[8px] border border-[#344956] bg-[#071721]/65 px-2.5 py-1.5 text-left text-[11px] text-[#FFF3E5] hover:bg-[#263744]"
                      >
                        <span className="truncate">{fp}</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8295A2]" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedNode.metadata?.file && (
                <div className="rounded-[10px] border border-[#344956] bg-[#071721]/65 p-3">
                  <div className="text-[10.5px] font-bold tracking-wider text-[#8295A2] uppercase">
                    Source File
                  </div>
                  <div className="mo-code mt-1 break-all font-semibold text-[#FFF3E5]">
                    {selectedNode.metadata.file}
                  </div>
                  {selectedNode.metadata.line && (
                    <div className="mt-0.5 text-[11px] text-[#8295A2]">
                      Line {selectedNode.metadata.line}
                      {selectedNode.metadata.end_line && selectedNode.metadata.end_line !== selectedNode.metadata.line
                        ? `–${selectedNode.metadata.end_line}`
                        : ""}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-[#344956]/75 bg-[#071721]/55 p-3.5">
              {selectedNode.type === "module_group" && (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    className="w-full"
                    onClick={() => handleDrillDownNode(selectedNode)}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Enter Module Overview
                  </Button>
                  {scope.level === "application" && !selectedNode.metadata?.external_bridge && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() => toggleExpandModule(selectedNode.id)}
                    >
                      {isModExpanded ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                      {isModExpanded ? "Collapse Group" : "Expand Group Inline"}
                    </Button>
                  )}
                </>
              )}

              {selectedNode.type === "file" && (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    className="w-full"
                    onClick={() => handleDrillDownNode(selectedNode)}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Drill Into File Overview
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={() =>
                      onOpenFile?.(
                        selectedNode.metadata?.file || selectedNode.id.replace(/^file:/, ""),
                        1
                      )
                    }
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    View Source Code
                  </Button>
                  {onNavigateToView && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-full"
                      onClick={() =>
                        onNavigateToView("dependencies", {
                          symbol: { id: selectedNode.metadata?.file || selectedNode.id },
                        })
                      }
                    >
                      <GitFork className="h-3.5 w-3.5" />
                      Open in Dependency Graph
                    </Button>
                  )}
                </>
              )}

              {(selectedNode.type === "function" || selectedNode.type === "class") && (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    className="w-full"
                    onClick={() =>
                      transitionTo({
                        level: selectedNode.type === "function" ? "code" : "function",
                        fileId: selectedNode.metadata?.file || scope.fileId,
                        functionId: selectedNode.id,
                      })
                    }
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    {selectedNode.type === "function"
                      ? "Inspect Code Statements"
                      : "Inspect Function Overview"}
                  </Button>
                  {selectedNode.metadata?.file && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() =>
                        onOpenFile?.(
                          selectedNode.metadata.file,
                          selectedNode.metadata.line,
                          selectedNode.metadata.end_line,
                          selectedNode.id
                        )
                      }
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      View Source Code
                    </Button>
                  )}
                  {onNavigateToView && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-full"
                      onClick={() =>
                        onNavigateToView("functions", { symbol: { id: selectedNode.id } })
                      }
                    >
                      <Workflow className="h-3.5 w-3.5" />
                      Open in Function Map
                    </Button>
                  )}
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
