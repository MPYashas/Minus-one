import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  ArrowRightLeft,
  Search,
  Filter,
  AlertTriangle,
  ExternalLink,
  ArrowLeft,
  ArrowRight,
  Workflow,
  Route,
  PanelLeftClose,
  PanelLeftOpen,
  Layers,
  X,
} from "lucide-react";
import { getDataflowGraph, getDataflowJourney, getDataflowSummary } from "../../api";
import DataFlowCanvas from "../DataFlowCanvas";
import { Badge, Button, Card, EmptyState, Skeleton } from "../ui/Primitives";
import AskAIButton from "../ui/AskAIButton";
import { InfoButton } from "../ui/ContextualHelp";
import { CrossfadeIcon, MaskReveal } from "../ui/MotionPrimitives";
import SmartDropdown from "../ui/SmartDropdown";
import { useMotion } from "../../utils/motionSystem";
import { filterDataflowGraph } from "../../utils/dataflowLayout";

const SCOPE_TABS = [
  { id: "function", label: "By Function" },
  { id: "file", label: "By File" },
  { id: "cross_function", label: "Cross-Function" },
  { id: "cross_file", label: "Cross-File" },
];

const NODE_TYPE_FILTERS = [
  { id: "all", label: "All Types" },
  { id: "parameter", label: "Parameters" },
  { id: "variable", label: "Variables" },
  { id: "transform", label: "Transformations" },
  { id: "function", label: "Functions" },
  { id: "return", label: "Returns" },
];

export default function DataFlowExplorer({
  data,
  sessionId,
  preloadedDataflow = null,
  onOpenFile,
  onNavigateToView,
  onAskAI,
  activeSymbolContext,
  externalSearchCommand = null,
  onSearchStateChange = null,
}) {
  const [summaryState, setSummaryState] = useState(() =>
    preloadedDataflow
      ? { status: "ok", payload: preloadedDataflow, error: null }
      : { status: "loading", payload: null, error: null }
  );
  const [scope, setScope] = useState("function");
  const [selectedFunctionId, setSelectedFunctionId] = useState(
    () => preloadedDataflow?.functions?.[0]?.fqn || null
  );
  const [selectedFileId, setSelectedFileId] = useState(
    () => preloadedDataflow?.files?.[0]?.file || null
  );
  const [graphCache, setGraphCache] = useState({});
  const [graphState, setGraphState] = useState({ status: "idle", data: null, error: null });

  const [showListPanel, setShowListPanel] = useState(true);
  const [listSearch, setListSearch] = useState("");
  const [nodeTypeFilter, setNodeTypeFilter] = useState("all");
  const [nodeSearch, setNodeSearch] = useState("");

  const [selectedNode, setSelectedNode] = useState(null);
  const [journeyDetail, setJourneyDetail] = useState(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [focusRequest, setFocusRequest] = useState(null);
  const listPanelRef = useRef(null);
  const panelFirstRenderRef = useRef(true);
  const { prefersReducedMotion, intensity, getDuration } = useMotion("dataflow_panel");

  useLayoutEffect(() => {
    const panel = listPanelRef.current;
    if (!panel) return;
    const isVisible = showListPanel && scope !== "cross_function" && scope !== "cross_file";
    if (panelFirstRenderRef.current || prefersReducedMotion || intensity === "minimal") {
      panelFirstRenderRef.current = false;
      gsap.set(panel, {
        width: isVisible ? 304 : 0,
        opacity: isVisible ? 1 : 0,
      });
      return;
    }
    const dur = Math.max(0.2, Math.min(0.28, getDuration(250) / 1000));
    const tween = gsap.to(panel, {
      width: isVisible ? 304 : 0,
      opacity: isVisible ? 1 : 0,
      duration: dur,
      ease: "power2.out",
    });
    return () => tween.kill();
  }, [showListPanel, scope, prefersReducedMotion, intensity, getDuration]);

  // Load summary once per session (use preloaded summary immediately when available)
  useEffect(() => {
    if (preloadedDataflow) {
      setSummaryState({ status: "ok", payload: preloadedDataflow, error: null });
      if (preloadedDataflow.functions?.length) {
        setSelectedFunctionId((prev) => prev || preloadedDataflow.functions[0].fqn);
      }
      if (preloadedDataflow.files?.length) {
        setSelectedFileId((prev) => prev || preloadedDataflow.files[0].file);
      }
      return;
    }
    let cancelled = false;
    setSummaryState({ status: "loading", payload: null, error: null });
    setGraphCache({});
    setSelectedNode(null);
    setJourneyDetail(null);

    getDataflowSummary(sessionId)
      .then((payload) => {
        if (cancelled) return;
        setSummaryState({ status: "ok", payload, error: null });
        if (payload.functions?.length) {
          setSelectedFunctionId(payload.functions[0].fqn);
        }
        if (payload.files?.length) {
          setSelectedFileId(payload.files[0].file);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSummaryState({
            status: "error",
            payload: null,
            error: err.message || "Failed to analyze data flows.",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Sync initial function/file if navigated from another view with an activeSymbolContext
  useEffect(() => {
    if (summaryState.status !== "ok" || !activeSymbolContext?.symbol) return;
    const sym = activeSymbolContext.symbol;
    const fns = summaryState.payload?.functions || [];
    const files = summaryState.payload?.files || [];
    if (sym.type === "function" || sym.type === "method") {
      const hit = fns.find((f) => f.fqn === sym.id);
      if (hit) {
        setSelectedFunctionId(hit.fqn);
        setScope("function");
      }
    } else if (sym.file && files.some((f) => f.file === sym.file)) {
      setSelectedFileId(sym.file);
    }
  }, [activeSymbolContext, summaryState.status, summaryState.payload]);

  const cacheKey = useMemo(
    () =>
      `${scope}::${scope === "function" ? selectedFunctionId || "" : scope === "file" ? selectedFileId || "" : "repo"}`,
    [scope, selectedFunctionId, selectedFileId]
  );

  // Lazy load active scope's data-flow graph
  useEffect(() => {
    if (summaryState.status !== "ok") return;
    if (scope === "function" && !selectedFunctionId) return;
    if (scope === "file" && !selectedFileId) return;

    const cached = graphCache[cacheKey];
    if (cached) {
      setGraphState({ status: "ok", data: cached, error: null });
      return;
    }

    let cancelled = false;
    setGraphState({ status: "loading", data: null, error: null });
    getDataflowGraph(sessionId, {
      scope,
      functionId: scope === "function" ? selectedFunctionId : undefined,
      fileId: scope === "file" ? selectedFileId : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        setGraphCache((prev) => ({ ...prev, [cacheKey]: res }));
        setGraphState({ status: "ok", data: res, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setGraphState({ status: "error", data: null, error: err.message || "Unable to load graph." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [summaryState.status, sessionId, scope, selectedFunctionId, selectedFileId, cacheKey, graphCache]);

  // Fetch journey details & source snippet when a node is selected
  useEffect(() => {
    if (!selectedNode?.id) {
      setJourneyDetail(null);
      return;
    }
    let cancelled = false;
    setJourneyLoading(true);
    getDataflowJourney(sessionId, {
      nodeId: selectedNode.id,
      scope,
      functionId: scope === "function" ? selectedFunctionId : undefined,
      fileId: scope === "file" ? selectedFileId : undefined,
    })
      .then((res) => {
        if (!cancelled) setJourneyDetail(res);
      })
      .catch(() => {
        if (!cancelled) setJourneyDetail(null);
      })
      .finally(() => {
        if (!cancelled) setJourneyLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, selectedNode, scope, selectedFunctionId, selectedFileId]);

  const rawGraph = graphState.data || { nodes: [], edges: [] };
  const filteredGraph = useMemo(
    () => filterDataflowGraph(rawGraph.nodes, rawGraph.edges, { nodeType: nodeTypeFilter }),
    [rawGraph, nodeTypeFilter]
  );

  useEffect(() => {
    onSearchStateChange?.({
      nodes: rawGraph.nodes,
      summary: summaryState.payload || null,
    });
  }, [rawGraph.nodes, summaryState.payload, onSearchStateChange]);

  const summary = summaryState.payload;
  const filteredList = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    if (scope === "file") {
      return (summary?.files || []).filter((f) => !q || f.file.toLowerCase().includes(q));
    }
    return (summary?.functions || []).filter(
      (f) =>
        !q ||
        f.name.toLowerCase().includes(q) ||
        f.fqn.toLowerCase().includes(q) ||
        f.file.toLowerCase().includes(q)
    );
  }, [summary, scope, listSearch]);

  const selectAndFocus = useCallback(
    (nodeOrId) => {
      const target =
        typeof nodeOrId === "string"
          ? rawGraph.nodes.find((n) => n.id === nodeOrId)
          : nodeOrId;
      if (!target) return;
      if (!filteredGraph.nodes.some((n) => n.id === target.id)) {
        setNodeTypeFilter("all");
      }
      setSelectedNode(target);
      setFocusRequest({ nodeId: target.id, ts: Date.now() });
    },
    [rawGraph.nodes, filteredGraph.nodes]
  );

  useEffect(() => {
    if (!externalSearchCommand?.item) return;
    const item = externalSearchCommand.item;
    if (item.node && rawGraph.nodes.some((n) => n.id === item.node.id)) {
      selectAndFocus(item.node);
      return;
    }
    if (item.scopeTarget) {
      if (item.scopeTarget.scope === "function" && item.scopeTarget.functionId) {
        setScope("function");
        setSelectedFunctionId(item.scopeTarget.functionId);
      } else if (item.scopeTarget.scope === "file" && item.scopeTarget.fileId) {
        setScope("file");
        setSelectedFileId(item.scopeTarget.fileId);
      }
    }
  }, [externalSearchCommand, rawGraph.nodes, selectAndFocus]);

  const openNodeSource = useCallback(
    (node) => {
      if (!node?.file) return;
      onOpenFile?.(node.file, node.line_start, node.line_end, node.symbol_id);
    },
    [onOpenFile]
  );

  const repoName = summary?.repo_name || data?.summary?.repo_name || "Repository";

  return (
    <div className="mo-view-enter flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent">
      {/* Header */}
      <div className="border-b border-[#8B949E]/18 bg-[#11161D]/62 px-4 py-3.5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#232D3A] bg-[#0B0F14] text-[#E6EDF3]">
              <ArrowRightLeft className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-[#E6EDF3]">
                  Data Flow Visualization
                </h1>
                <InfoButton helpId="dataflow-feature" size="sm" />
              </div>
              <p className="mt-0.5 text-xs text-[#8B949E]">
                Trace how inputs originate, transform through variables and functions, and reach return values.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#8B949E]">
            <span className="font-medium text-[#E6EDF3]">{repoName}</span>
            {summary && (
              <>
                <span className="text-[#6E7681]">·</span>
                <span className="text-[#2EA09E]">{(summary.functions?.length ?? 0).toLocaleString()} functions</span>
                <span className="text-[#6E7681]">·</span>
                <span className="text-[#E6EDF3]">{(summary.total_nodes ?? 0).toLocaleString()} data nodes</span>
                <span className="text-[#6E7681]">·</span>
                <span>{(summary.total_edges ?? 0).toLocaleString()} flows</span>
              </>
            )}
          </div>
        </div>

        {/* Scope & Filter Toolbar */}
        {summaryState.status === "ok" && (summary?.functions?.length > 0 || summary?.cross_function_edges > 0) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#1C242E] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <SmartDropdown
                label="View Mode"
                icon={Layers}
                value={scope}
                onChange={(nextScope) => {
                  setScope(nextScope);
                  setSelectedNode(null);
                }}
                options={SCOPE_TABS}
                minWidth={190}
              />

              <SmartDropdown
                label="Node Type"
                icon={Filter}
                value={nodeTypeFilter}
                onChange={setNodeTypeFilter}
                options={NODE_TYPE_FILTERS}
                minWidth={190}
              />
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
              <input
                type="text"
                value={nodeSearch}
                onChange={(e) => setNodeSearch(e.target.value)}
                placeholder="Find variable or transform…"
                className="w-44 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 py-1 pr-7 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/55 focus:outline-none sm:w-52"
              />
              {nodeSearch && (
                <button
                  type="button"
                  onClick={() => setNodeSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[#6E7681] hover:text-[#E6EDF3]"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Content */}
      {summaryState.status === "loading" && (
        <div className="grid flex-1 grid-cols-1 gap-4 p-6 md:grid-cols-[290px_1fr]">
          <Card className="space-y-2.5 p-4">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </Card>
          <Card className="flex items-center justify-center p-8">
            <div className="text-xs text-[#8B949E]">
              Building AST data-flow graphs and variable version chains…
            </div>
          </Card>
        </div>
      )}

      {summaryState.status === "error" && (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            icon={AlertTriangle}
            title="Data flow analysis unavailable"
            description={summaryState.error}
          />
        </div>
      )}

      {summaryState.status === "ok" &&
        summary?.functions?.length === 0 &&
        summary?.cross_function_edges === 0 && (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon={ArrowRightLeft}
              title="No data-flow graphs detected"
              description={
                summary?.diagnostics?.[0]?.error ||
                "Data Flow Visualization analyzes variable assignments, parameters, transformations, and return paths across Python, JavaScript/TypeScript, Java, Go, Rust, C#, C, and C++."
              }
            />
          </div>
        )}

      {summaryState.status === "ok" &&
        (summary?.functions?.length > 0 || summary?.cross_function_edges > 0) && (
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {/* Left Scope Selector (kept mounted for smooth GSAP width collapse & canvas preservation) */}
            <aside
              ref={listPanelRef}
              aria-hidden={!showListPanel || scope === "cross_function" || scope === "cross_file"}
              className={`flex min-h-0 shrink-0 flex-col overflow-hidden bg-[#11161D]/62 ${
                showListPanel && scope !== "cross_function" && scope !== "cross_file"
                  ? "border-r border-[#1C242E]"
                  : "pointer-events-none border-r-0"
              }`}
              style={{ width: showListPanel && scope !== "cross_function" && scope !== "cross_file" ? 304 : 0 }}
            >
              <div className="flex w-[304px] min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-[#1C242E] px-3 py-2.5">
                  <span className="text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                    {scope === "file" ? "Files" : "Functions"} ({filteredList.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowListPanel(false)}
                    title={scope === "file" ? "Collapse file list" : "Collapse function list"}
                    aria-label={scope === "file" ? "Collapse file list" : "Collapse function list"}
                    className="inline-flex cursor-pointer rounded-[8px] p-1 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  >
                    <PanelLeftClose className="h-4 w-4" />
                  </button>
                </div>

                <div className="border-b border-[#232D3A]/70 p-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
                    <input
                      type="text"
                      value={listSearch}
                      onChange={(e) => setListSearch(e.target.value)}
                      placeholder={scope === "file" ? "Filter files…" : "Filter functions…"}
                      className="w-full rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/80 py-1.5 pr-3 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/55 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                  {filteredList.slice(0, 200).map((item) => {
                    const isFile = scope === "file";
                    const id = isFile ? item.file : item.fqn;
                    const active = isFile ? selectedFileId === id : selectedFunctionId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          if (isFile) setSelectedFileId(id);
                          else setSelectedFunctionId(id);
                          setSelectedNode(null);
                        }}
                        className={`w-full cursor-pointer rounded-[10px] p-2.5 text-left transition-colors ${
                          active
                            ? "bg-[rgba(46,160,158,0.12)]"
                            : "bg-[#0B0F14]/45 hover:bg-[#171E27]"
                        }`}
                      >
                        <div className="mo-code truncate text-xs font-bold text-[#E6EDF3]">
                          {isFile ? item.file.split("/").pop() : item.name}
                        </div>
                        <div className="mo-code mt-0.5 truncate text-[10.5px] text-[#6E7681]">
                          {isFile ? item.file : `${item.file}:L${item.line_start}`}
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 text-[10.5px] text-[#8B949E]">
                          <span>{item.node_count} nodes</span>
                          <span>· {item.edge_count} edges</span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredList.length === 0 && (
                    <div className="py-6 text-center text-xs text-[#6E7681]">
                      No matching {scope === "file" ? "files" : "functions"}.
                    </div>
                  )}
                </div>

                {summary?.diagnostics?.length > 0 && (
                  <div className="border-t border-[#1C242E] bg-[#0B0F14] px-3 py-2 text-[11px] text-[#8B949E]">
                    {summary.diagnostics.length} file(s) skipped due to syntax warnings
                  </div>
                )}
              </div>
            </aside>

            {/* Center Canvas */}
            <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
              {!showListPanel && scope !== "cross_function" && scope !== "cross_file" && (
                <button
                  type="button"
                  onClick={() => setShowListPanel(true)}
                  title={scope === "file" ? "Expand file list" : "Expand function list"}
                  aria-label={scope === "file" ? "Expand file list" : "Expand function list"}
                  className="absolute top-3 left-3 z-20 inline-flex cursor-pointer items-center gap-1.5 rounded-[9px] bg-[#171E27] px-2.5 py-1.5 text-xs font-semibold text-[#E6EDF3] transition-colors hover:bg-[#1F2936]"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5 text-[#2EA09E]" />
                  <span>{scope === "file" ? "Files" : "Functions"}</span>
                </button>
              )}
              {graphState.status === "loading" && (
                <div className="flex h-full items-center justify-center p-6 text-xs text-[#8B949E]">
                  Loading data-flow graph…
                </div>
              )}

              {graphState.status === "error" && (
                <div className="flex h-full items-center justify-center p-6">
                  <EmptyState
                    icon={AlertTriangle}
                    title="Failed to load data-flow graph"
                    description={graphState.error}
                  />
                </div>
              )}

              {graphState.status === "ok" && filteredGraph.nodes.length === 0 && (
                <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
                  <div className="mo-glass-l2 max-w-sm px-6 py-6 text-center">
                    <div className="text-sm font-semibold text-[#E6EDF3]">
                      No data-flow nodes for this selection
                    </div>
                    <p className="mt-1 text-xs text-[#8B949E]">
                      {nodeTypeFilter !== "all"
                        ? "Try resetting the node-type filter to All Types."
                        : "This scope has no tracked assignments, parameters, or inter-function data flows."}
                    </p>
                    {nodeTypeFilter !== "all" && (
                      <Button
                        size="sm"
                        variant="primary"
                        className="mt-3"
                        onClick={() => setNodeTypeFilter("all")}
                      >
                        Reset Filter
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {graphState.status === "ok" && filteredGraph.nodes.length > 0 && (
                <DataFlowCanvas
                  nodes={filteredGraph.nodes}
                  edges={filteredGraph.edges}
                  selectedNodeId={selectedNode?.id}
                  searchQuery={nodeSearch}
                  focusRequest={focusRequest}
                  exportMeta={{
                    visualizationName: "Data Flow",
                    vizSlug: "data-flow",
                    detailName:
                      scope === "function"
                        ? selectedFunctionId?.split(".").pop() || ""
                        : scope === "file"
                        ? selectedFileId?.split("/").pop() || ""
                        : scope === "cross_file"
                        ? "cross-file-lineage"
                        : "cross-function",
                    title: `Data Flow · ${
                      scope === "function"
                        ? selectedFunctionId || "Function"
                        : scope === "file"
                        ? selectedFileId || "File"
                        : scope === "cross_file"
                        ? "Cross-File Lineage"
                        : "Cross-Function"
                    }`,
                    subtitle: `${filteredGraph.nodes.length} nodes · ${filteredGraph.edges.length} data flows`,
                  }}
                  onNodeSelect={setSelectedNode}
                  onNodeOpenSource={openNodeSource}
                />
              )}
            </div>

            {/* Right Inspector: Journey + Exact Source Location */}
            {selectedNode && (
              <aside className="mo-spring-panel absolute inset-x-0 bottom-0 z-20 flex h-[48%] max-h-[380px] flex-col border-t border-[#232D3A] bg-[#11161D]/95 shadow-2xl md:static md:inset-auto md:h-auto md:max-h-none md:w-96 md:shrink-0 md:border-t-0 md:border-l md:bg-[#11161D]/70">
                <div className="flex items-start justify-between gap-2 border-b border-[#232D3A]/75 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="ui">{selectedNode.type}</Badge>
                      {selectedNode.metadata?.language && (
                        <Badge tone="neutral">{selectedNode.metadata.language}</Badge>
                      )}
                      {selectedNode.metadata?.confidence === "approximate" && (
                        <Badge tone="amber">approximate</Badge>
                      )}
                      {selectedNode.version > 1 && (
                        <Badge tone="amber">reassigned v{selectedNode.version}</Badge>
                      )}
                      {selectedNode.transform_kind && (
                        <Badge tone="sky">{selectedNode.transform_kind}</Badge>
                      )}
                    </div>
                    <div className="mo-code mt-1.5 truncate text-sm font-bold text-[#E6EDF3]">
                      {selectedNode.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNode(null)}
                    className="cursor-pointer rounded-[8px] p-1 text-[#6E7681] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                    aria-label="Close data-flow inspector"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
                  {selectedNode.operation && (
                    <div className="space-y-1">
                      <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                        Expression / Operation
                      </div>
                      <pre className="mo-code overflow-x-auto rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 p-2.5 text-[11.5px] text-[#E6EDF3]">
                        {selectedNode.operation}
                      </pre>
                    </div>
                  )}

                  {selectedNode.file && (
                    <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 p-3">
                      <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                        Source Location
                      </div>
                      <div className="mo-code mt-1 break-all font-semibold text-[#E6EDF3]">
                        {selectedNode.file}
                      </div>
                      {selectedNode.line_start != null && (
                        <div className="mt-1 text-[11px] text-[#6E7681]">
                          Line {selectedNode.line_start}
                          {selectedNode.col_start != null ? `, Col ${selectedNode.col_start}` : ""}
                          {selectedNode.line_end && selectedNode.line_end !== selectedNode.line_start
                            ? ` – Line ${selectedNode.line_end}`
                            : ""}
                        </div>
                      )}
                    </div>
                  )}

                  {journeyLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <>
                      {journeyDetail?.snippet?.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                            Source Context
                          </div>
                          <div className="overflow-x-auto rounded-[10px] border border-[#232D3A] bg-[#0B0F14] py-2">
                            {journeyDetail.snippet.map((ln) => (
                              <div
                                key={ln.line}
                                className={`mo-code flex px-3 py-0.5 text-[11.5px] leading-5 ${
                                  ln.highlighted ? "bg-[#232D3A]/45 text-[#E6EDF3]" : "text-[#8B949E]/80"
                                }`}
                              >
                                <span className="w-8 shrink-0 pr-2.5 text-right text-[#6E7681]/60 select-none">
                                  {ln.line}
                                </span>
                                <span className="whitespace-pre">{ln.text}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {journeyDetail?.upstream_ids?.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                            Upstream Origins ({journeyDetail.upstream_ids.length})
                          </div>
                          <div className="space-y-1">
                            {journeyDetail.upstream_ids.slice(0, 12).map((uid) => {
                              const n = rawGraph.nodes.find((x) => x.id === uid);
                              return (
                                <button
                                  key={uid}
                                  type="button"
                                  onClick={() => selectAndFocus(uid)}
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left hover:bg-[#171E27]"
                                >
                                  <ArrowLeft className="h-3 w-3 shrink-0 text-[#84B59A]" />
                                  <span className="mo-code truncate font-medium text-[#E6EDF3]">
                                    {n?.label || uid}
                                  </span>
                                  {n?.line_start && (
                                    <span className="mo-code ml-auto text-[10px] text-[#6E7681]">
                                      L{n.line_start}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {journeyDetail?.downstream_ids?.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                            Downstream Destinations ({journeyDetail.downstream_ids.length})
                          </div>
                          <div className="space-y-1">
                            {journeyDetail.downstream_ids.slice(0, 12).map((did) => {
                              const n = rawGraph.nodes.find((x) => x.id === did);
                              return (
                                <button
                                  key={did}
                                  type="button"
                                  onClick={() => selectAndFocus(did)}
                                  className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left hover:bg-[#171E27]"
                                >
                                  <ArrowRight className="h-3 w-3 shrink-0 text-[#E8B482]" />
                                  <span className="mo-code truncate font-medium text-[#E6EDF3]">
                                    {n?.label || did}
                                  </span>
                                  {n?.line_start && (
                                    <span className="mo-code ml-auto text-[10px] text-[#6E7681]">
                                      L{n.line_start}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="flex flex-col gap-2 border-t border-[#232D3A]/75 bg-[#0B0F14]/55 p-3.5">
                  {onAskAI && (
                    <AskAIButton
                      elementLabel={selectedNode.label}
                      onClick={() =>
                        onAskAI({
                          viewId: "dataflow",
                          node: selectedNode,
                          extra: { scopeLevel: scope },
                        })
                      }
                    />
                  )}
                  {selectedNode.file && (
                    <Button
                      size="sm"
                      variant="primary"
                      className="w-full"
                      onClick={() => openNodeSource(selectedNode)}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      View in Source Code
                      {selectedNode.line_start != null ? ` (L${selectedNode.line_start})` : ""}
                    </Button>
                  )}
                  {onNavigateToView && selectedNode.symbol_id && (
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onNavigateToView("functions", {
                            symbol: { id: selectedNode.symbol_id },
                          })
                        }
                      >
                        <Workflow className="h-3.5 w-3.5" />
                        Function Map
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onNavigateToView("workflows", {
                            symbol: {
                              id: selectedNode.symbol_id,
                              file: selectedNode.file,
                              line_start: selectedNode.line_start,
                            },
                          })
                        }
                      >
                        <Route className="h-3.5 w-3.5" />
                        Workflow
                      </Button>
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        )}
    </div>
  );
}
