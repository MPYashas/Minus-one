import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { Workflow, GitFork, Layers, SlidersHorizontal, Route, ArrowRightLeft, Maximize, Minimize } from "lucide-react";
import ArchitectureMap from "../ArchitectureMap";
import DependencyGraph from "../DependencyGraph";
import KnowledgeGraph from "../KnowledgeGraph";
import NodeDetail from "../NodeDetail";
import SimplifiedExplorer from "../SimplifiedExplorer";
import { SegmentedPillControl } from "../ui/MotionPrimitives";
import { InfoButton } from "../ui/ContextualHelp";
import { Skeleton } from "../ui/Primitives";
import VisualSearchBar from "../ui/VisualSearchBar";
import { useMotion } from "../../utils/motionSystem";
import { buildModeSearchIndex } from "../../utils/visualSearch";

const WorkflowExplorer = lazy(() => import("./WorkflowExplorer"));
const DataFlowExplorer = lazy(() => import("./DataFlowExplorer"));

function ModeFallback() {
  return (
    <div className="flex h-full w-full flex-col gap-4 bg-[#0B0F14] p-6">
      <Skeleton className="h-9 w-56" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
      <Skeleton className="min-h-[260px] flex-1 w-full" />
    </div>
  );
}

const TABS = [
  { id: "simplified", label: "Simplified Map", icon: SlidersHorizontal },
  { id: "knowledge", label: "Function Map", icon: Workflow },
  { id: "dependencies", label: "Dependency Graph", icon: GitFork },
  { id: "architecture", label: "Layer Architecture", icon: Layers },
  { id: "workflows", label: "Workflow Explorer", icon: Route },
  { id: "dataflow", label: "Data Flow", icon: ArrowRightLeft },
];

export default function ArchView({
  data,
  sessionId,
  fileIndex = null,
  preloadedData = null,
  defaultTab = "knowledge",
  activeTab: controlledTab,
  onTabChange,
  activeSymbolContext,
  symbolLoading = false,
  focusRequest,
  simplificationScope,
  workflowTarget,
  onSelectDiagramNode,
  onSelectSymbolId,
  onClearSelection,
  onOpenFile,
  onNavigate,
  onNavigateToView,
  onSelectRelatedSymbol,
  onAskAI,
}) {
  const [internalTab, setInternalTab] = useState(defaultTab);
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (nextTab) => {
    setInternalTab(nextTab);
    onTabChange?.(nextTab);
  };
  const [selectedNode, setSelectedNode] = useState(null);
  const [localFocus, setLocalFocus] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [simplifiedSearchState, setSimplifiedSearchState] = useState(null);
  const [workflowSearchState, setWorkflowSearchState] = useState(null);
  const [dataflowSearchState, setDataflowSearchState] = useState(null);
  const [explorerSearchCommand, setExplorerSearchCommand] = useState(null);
  const [searchStatusMsg, setSearchStatusMsg] = useState(null);
  const fullscreenContainerRef = useRef(null);
  const modeContainerRef = useRef(null);
  const firstRenderRef = useRef(true);
  const { prefersReducedMotion, intensity, getDuration } = useMotion("visual_mode_switch");

  useEffect(() => {
    const handleFullscreenChange = () => {
      const container = fullscreenContainerRef.current;
      setIsFullscreen(Boolean(container && document.fullscreenElement === container));
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const container = fullscreenContainerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement === container) {
        if (typeof document.exitFullscreen === "function") {
          await document.exitFullscreen();
        }
      } else if (typeof container.requestFullscreen === "function") {
        await container.requestFullscreen();
      }
    } catch {
      // Gracefully ignore browser fullscreen denial or unsupported environments
    }
  }, []);

  useEffect(() => {
    setInternalTab(defaultTab);
  }, [defaultTab]);

  useLayoutEffect(() => {
    const el = modeContainerRef.current;
    if (!el) return;
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    if (prefersReducedMotion || intensity === "minimal") {
      gsap.set(el, { autoAlpha: 1, x: 0 });
      return;
    }
    const dur = Math.max(0.16, Math.min(0.24, getDuration(210) / 1000));
    const tween = gsap.fromTo(
      el,
      { autoAlpha: 0, x: 8 },
      {
        autoAlpha: 1,
        x: 0,
        duration: dur,
        ease: "power2.out",
        clearProps: "transform,opacity,visibility",
      }
    );
    return () => tween.kill();
  }, [activeTab, prefersReducedMotion, intensity, getDuration]);

  // Synchronize selectedNode with the global activeSymbolContext for the current graph tab
  const syncedNode = useMemo(() => {
    if (!activeSymbolContext) return null;
    const reps = activeSymbolContext.representations || {};
    if (activeTab === "knowledge") {
      const nid = reps.function_map?.node_id;
      return nid ? data.knowledge_graph?.nodes?.find((n) => n.id === nid) || null : null;
    }
    if (activeTab === "dependencies") {
      const nid = reps.dependency_graph?.node_id;
      return nid ? data.dependency_graph?.nodes?.find((n) => n.id === nid) || null : null;
    }
    if (activeTab === "architecture") {
      const nid = reps.architecture_map?.node_id;
      return nid ? data.architecture_map?.nodes?.find((n) => n.id === nid) || null : null;
    }
    return null;
  }, [activeSymbolContext, activeTab, data]);

  useEffect(() => {
    if (syncedNode) {
      setSelectedNode(syncedNode);
      setLocalFocus({ nodeId: syncedNode.id, ts: focusRequest?.ts || Date.now() });
    } else if (!activeSymbolContext) {
      setSelectedNode(null);
    }
  }, [syncedNode, activeSymbolContext, focusRequest]);

  const handleSelectNode = (node) => {
    setSelectedNode(node);
    onSelectDiagramNode?.(node);
  };

  const handleOpenSourceForNode = (node) => {
    if (!node) return;
    const m = node.metadata || {};
    const file = node.type === "file" ? node.id : m.file;
    if (file) {
      onOpenFile?.(file, m.line, m.end_line, node.id);
    }
  };

  useEffect(() => {
    setSearchStatusMsg(null);
  }, [activeTab]);

  const searchIndex = useMemo(
    () =>
      buildModeSearchIndex(activeTab, {
        data,
        fileIndex,
        preloadedData,
        simplifiedState: simplifiedSearchState,
        workflowState: workflowSearchState,
        dataflowState: dataflowSearchState,
      }),
    [
      activeTab,
      data,
      fileIndex,
      preloadedData,
      simplifiedSearchState,
      workflowSearchState,
      dataflowSearchState,
    ]
  );

  const handleSearchSelect = useCallback(
    (item, mode) => {
      setSearchStatusMsg(null);
      if (!item) return;

      if (mode === "knowledge" || mode === "dependencies" || mode === "architecture") {
        const graph =
          mode === "knowledge"
            ? data?.knowledge_graph
            : mode === "dependencies"
            ? data?.dependency_graph
            : data?.architecture_map;
        const targetNode =
          (item.node && graph?.nodes?.find((n) => n.id === item.node.id)) ||
          graph?.nodes?.find((n) => n.id === item.id) ||
          null;
        if (!targetNode) {
          setSearchStatusMsg("This entity is not represented in the current graph view.");
          return;
        }
        setSelectedNode(targetNode);
        onSelectDiagramNode?.(targetNode);
        setLocalFocus({ nodeId: targetNode.id, ts: Date.now() });
        return;
      }

      if (mode === "simplified" || mode === "workflows" || mode === "dataflow") {
        setExplorerSearchCommand({ mode, item, ts: Date.now() });
      }
    },
    [data, onSelectDiagramNode]
  );

  return (
    <div
      ref={fullscreenContainerRef}
      className={`mo-view-enter flex h-full w-full flex-col overflow-hidden ${
        isFullscreen ? "bg-[#0B0F14] text-[#E6EDF3]" : "bg-transparent"
      }`}
    >
      {/* Sub-header toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#8B949E]/18 bg-[#11161D]/55 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-2">
          <SegmentedPillControl
            options={TABS}
            value={activeTab}
            onChange={setActiveTab}
            interactionKey="arch_view_tabs"
          />
          {activeTab !== "workflows" && activeTab !== "dataflow" && (
            <InfoButton
              helpId={
                activeTab === "simplified"
                  ? "simplification-feature"
                  : activeTab === "dependencies"
                  ? "dependency-feature"
                  : activeTab === "architecture"
                  ? "architecture-feature"
                  : "function-map-feature"
              }
              size="sm"
            />
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 text-[11px] text-[#6E7681] md:flex">
            {activeTab === "simplified" && (
              <span>
                5-level progressive drill-down · Application → Code
              </span>
            )}
            {activeTab === "knowledge" && (
              <span>
                {(data.knowledge_graph?.nodes?.length || 0).toLocaleString()} symbols ·{" "}
                {(data.knowledge_graph?.edges?.length || 0).toLocaleString()} relationships
              </span>
            )}
            {activeTab === "dependencies" && (
              <span>
                {(data.dependency_graph?.nodes?.length || 0).toLocaleString()} modules/pkgs ·{" "}
                {(data.dependency_graph?.edges?.length || 0).toLocaleString()} imports
              </span>
            )}
            {activeTab === "architecture" && (
              <span>
                {(data.architecture_map?.nodes?.length || 0).toLocaleString()} directories ·{" "}
                {(data.architecture_map?.edges?.length || 0).toLocaleString()} layer links
              </span>
            )}
            {activeTab === "workflows" && (
              <span>
                Execution paths · Static AST &amp; call-graph inference
              </span>
            )}
            {activeTab === "dataflow" && (
              <span>
                Variable lineage &amp; cross-function data flow
              </span>
            )}
          </div>

          <VisualSearchBar
            mode={activeTab}
            searchIndex={searchIndex}
            onSelectResult={handleSearchSelect}
            statusMessage={searchStatusMsg}
          />

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            aria-pressed={isFullscreen}
            title={isFullscreen ? "Exit fullscreen (Esc)" : "Fullscreen visualization"}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[9px] border border-[#232D3A] bg-[#0B0F14]/80 text-[#8B949E] transition-colors hover:border-[#2EA09E] hover:bg-[#171E27] hover:text-[#E6EDF3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
          >
            {isFullscreen ? (
              <Minimize className="h-4 w-4 text-[#2EA09E]" />
            ) : (
              <Maximize className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Main Graph Viewport + Inspector Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div ref={modeContainerRef} className="h-full w-full">
            {activeTab === "simplified" && (
              <SimplifiedExplorer
                sessionId={sessionId}
                initialScope={simplificationScope}
                onOpenFile={onOpenFile}
                onNavigateToView={onNavigateToView}
                onSelectSymbolId={onSelectSymbolId}
                onAskAI={onAskAI}
                externalSearchCommand={explorerSearchCommand?.mode === "simplified" ? explorerSearchCommand : null}
                onSearchStateChange={setSimplifiedSearchState}
              />
            )}
            {activeTab === "knowledge" && (
              <KnowledgeGraph
                graph={data.knowledge_graph}
                selectedNodeId={selectedNode?.id}
                focusRequest={localFocus}
                onNodeSelect={handleSelectNode}
                onNodeOpenSource={handleOpenSourceForNode}
              />
            )}
            {activeTab === "dependencies" && (
              <DependencyGraph
                graph={data.dependency_graph}
                selectedNodeId={selectedNode?.id}
                focusRequest={localFocus}
                onNodeSelect={handleSelectNode}
                onNodeOpenSource={handleOpenSourceForNode}
              />
            )}
            {activeTab === "architecture" && (
              <ArchitectureMap
                graph={data.architecture_map}
                selectedNodeId={selectedNode?.id}
                focusRequest={localFocus}
                onNodeSelect={handleSelectNode}
                onNodeOpenSource={handleOpenSourceForNode}
              />
            )}
            {activeTab === "workflows" && (
              <Suspense fallback={<ModeFallback />}>
                <WorkflowExplorer
                  data={data}
                  sessionId={sessionId}
                  preloadedWorkflows={preloadedData?.workflowsPayload}
                  initialTarget={workflowTarget}
                  activeSymbolContext={activeSymbolContext}
                  onOpenFile={onOpenFile}
                  onNavigate={onNavigate}
                  onNavigateToView={onNavigateToView}
                  onSelectSymbolId={onSelectSymbolId}
                  onAskAI={onAskAI}
                  externalSearchCommand={explorerSearchCommand?.mode === "workflows" ? explorerSearchCommand : null}
                  onSearchStateChange={setWorkflowSearchState}
                />
              </Suspense>
            )}
            {activeTab === "dataflow" && (
              <Suspense fallback={<ModeFallback />}>
                <DataFlowExplorer
                  data={data}
                  sessionId={sessionId}
                  preloadedDataflow={preloadedData?.dataflowSummary}
                  activeSymbolContext={activeSymbolContext}
                  onOpenFile={onOpenFile}
                  onNavigate={onNavigate}
                  onNavigateToView={onNavigateToView}
                  onAskAI={onAskAI}
                  externalSearchCommand={explorerSearchCommand?.mode === "dataflow" ? explorerSearchCommand : null}
                  onSearchStateChange={setDataflowSearchState}
                />
              </Suspense>
            )}
          </div>
        </div>

        {selectedNode &&
          activeTab !== "simplified" &&
          activeTab !== "workflows" &&
          activeTab !== "dataflow" && (
          <aside className="mo-spring-panel absolute inset-x-0 bottom-0 z-20 h-[48%] max-h-[380px] border-t border-[#232D3A] shadow-2xl md:static md:inset-auto md:h-auto md:max-h-none md:w-80 md:shrink-0 md:border-t-0 md:border-l">
            <NodeDetail
              node={selectedNode}
              symbolContext={activeSymbolContext}
              symbolLoading={symbolLoading}
              currentTab={activeTab}
              onClose={() => {
                setSelectedNode(null);
                onClearSelection?.();
              }}
              onOpenFile={onOpenFile}
              onAnalyzeImpact={(nodeId) => onNavigate?.("impact", { nodeId })}
              onNavigateToView={onNavigateToView}
              onSelectRelatedSymbol={onSelectRelatedSymbol}
              onAskAI={(selected, symCtx) =>
                onAskAI?.({
                  viewId: activeTab,
                  node: selected,
                  symbolContext: symCtx,
                })
              }
            />
          </aside>
        )}
      </div>
    </div>
  );
}
