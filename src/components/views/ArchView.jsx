import React, { useEffect, useMemo, useState } from "react";
import { Workflow, GitFork, Layers, SlidersHorizontal } from "lucide-react";
import ArchitectureMap from "../ArchitectureMap";
import DependencyGraph from "../DependencyGraph";
import KnowledgeGraph from "../KnowledgeGraph";
import NodeDetail from "../NodeDetail";
import SimplifiedExplorer from "../SimplifiedExplorer";

const TABS = [
  { id: "simplified", label: "Simplified Map", icon: SlidersHorizontal },
  { id: "knowledge", label: "Function Map", icon: Workflow },
  { id: "dependencies", label: "Dependency Graph", icon: GitFork },
  { id: "architecture", label: "Layer Architecture", icon: Layers },
];

export default function ArchView({
  data,
  sessionId,
  defaultTab = "knowledge",
  activeSymbolContext,
  symbolLoading = false,
  focusRequest,
  simplificationScope,
  onSelectDiagramNode,
  onSelectSymbolId,
  onClearSelection,
  onOpenFile,
  onNavigate,
  onNavigateToView,
  onSelectRelatedSymbol,
}) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [selectedNode, setSelectedNode] = useState(null);
  const [localFocus, setLocalFocus] = useState(null);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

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

  return (
    <div className="mo-view-enter flex h-full w-full flex-col overflow-hidden bg-transparent">
      {/* Sub-header toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#A9B8C2]/18 bg-[#0C1E2A]/55 px-4 py-2.5 backdrop-blur-2xl sm:px-6">
        <div className="flex flex-wrap items-center gap-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                }}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 ${
                  active
                    ? "bg-[#344956] text-[#FFF3E5] shadow-xs"
                    : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="hidden items-center gap-3 text-[11px] text-[#8295A2] md:flex">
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
        </div>
      </div>

      {/* Main Graph Viewport + Inspector Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div key={activeTab} className="mo-view-enter h-full w-full">
            {activeTab === "simplified" && (
              <SimplifiedExplorer
                sessionId={sessionId}
                initialScope={simplificationScope}
                onOpenFile={onOpenFile}
                onNavigateToView={onNavigateToView}
                onSelectSymbolId={onSelectSymbolId}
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
          </div>
        </div>

        {selectedNode && activeTab !== "simplified" && (
          <aside className="absolute inset-y-0 right-0 z-20 w-80 max-w-full border-l border-[#344956] shadow-2xl md:static md:w-80 md:shrink-0">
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
            />
          </aside>
        )}
      </div>
    </div>
  );
}
