import React, { useEffect, useState } from "react";
import { Workflow, GitFork, Layers } from "lucide-react";
import ArchitectureMap from "../ArchitectureMap";
import DependencyGraph from "../DependencyGraph";
import KnowledgeGraph from "../KnowledgeGraph";
import NodeDetail from "../NodeDetail";

const TABS = [
  { id: "knowledge", label: "Function Map", icon: Workflow },
  { id: "dependencies", label: "Dependency Graph", icon: GitFork },
  { id: "architecture", label: "Layer Architecture", icon: Layers },
];

export default function ArchView({
  data,
  defaultTab = "knowledge",
  onOpenFile,
  onNavigate,
}) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [selectedNode, setSelectedNode] = useState(null);

  useEffect(() => {
    setActiveTab(defaultTab);
    setSelectedNode(null);
  }, [defaultTab]);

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
                  setSelectedNode(null);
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
            {activeTab === "knowledge" && (
              <KnowledgeGraph
                graph={data.knowledge_graph}
                selectedNodeId={selectedNode?.id}
                onNodeSelect={setSelectedNode}
              />
            )}
            {activeTab === "dependencies" && (
              <DependencyGraph
                graph={data.dependency_graph}
                selectedNodeId={selectedNode?.id}
                onNodeSelect={setSelectedNode}
              />
            )}
            {activeTab === "architecture" && (
              <ArchitectureMap
                graph={data.architecture_map}
                selectedNodeId={selectedNode?.id}
                onNodeSelect={setSelectedNode}
              />
            )}
          </div>
        </div>

        {selectedNode && (
          <aside className="absolute inset-y-0 right-0 z-20 w-80 max-w-full border-l border-[#344956] shadow-2xl md:static md:w-80 md:shrink-0">
            <NodeDetail
              node={selectedNode}
              onClose={() => setSelectedNode(null)}
              onOpenFile={onOpenFile}
              onAnalyzeImpact={(nodeId) => onNavigate?.("impact", { nodeId })}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
