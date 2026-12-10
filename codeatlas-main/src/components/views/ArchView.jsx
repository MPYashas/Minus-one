import React, { useState } from "react";
import ArchitectureMap from "../ArchitectureMap";
import DependencyGraph from "../DependencyGraph";
import KnowledgeGraph from "../KnowledgeGraph";
import NodeDetail from "../NodeDetail";

const css = {
  page: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",          // must be explicit for children to resolve height
    overflow: "hidden",
    background: "#080d16",
  },
  toolbar: {
    display: "flex",
    gap: "0",
    padding: "12px 24px",
    borderBottom: "1px solid #1e2d45",
    alignItems: "center",
    flexShrink: 0,            // toolbar never shrinks
  },
  tab: (active) => ({
    padding: "8px 20px",
    background: active ? "rgba(56,189,248,0.1)" : "transparent",
    border: active ? "1px solid rgba(56,189,248,0.25)" : "1px solid transparent",
    borderRadius: "8px",
    color: active ? "#f1f5f9" : "#64748b",
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: active ? "600" : "400",
    marginRight: "6px",
    transition: "all 0.15s",
  }),
  body: {
    display: "flex",
    flex: 1,                  // fills all space below toolbar
    minHeight: 0,             // critical: lets flex children shrink below content size
    overflow: "hidden",
  },
  graphArea: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    position: "relative",
  },
  detailPanel: {
    width: "300px",
    minWidth: "240px",
    flexShrink: 0,
    borderLeft: "1px solid #1e2d45",
    overflowY: "auto",
    background: "#0d1526",
  },
};

const TABS = [
  { id: "architecture", label: "Architecture Map" },
  { id: "dependencies", label: "Dependency Graph" },
  { id: "knowledge",    label: "Knowledge Graph" },
];

export default function ArchView({ data }) {
  const [activeTab, setActiveTab] = useState("architecture");
  const [selectedNode, setSelectedNode] = useState(null);

  return (
    <div style={css.page}>
      <div style={css.toolbar}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            style={css.tab(activeTab === tab.id)}
            onClick={() => { setActiveTab(tab.id); setSelectedNode(null); }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div style={css.body}>
        <div style={css.graphArea}>
          {activeTab === "architecture" && (
            <ArchitectureMap graph={data.architecture_map} onNodeSelect={setSelectedNode} />
          )}
          {activeTab === "dependencies" && (
            <DependencyGraph graph={data.dependency_graph} onNodeSelect={setSelectedNode} />
          )}
          {activeTab === "knowledge" && (
            <KnowledgeGraph graph={data.knowledge_graph} onNodeSelect={setSelectedNode} />
          )}
        </div>

        {selectedNode && (
          <div style={css.detailPanel}>
            <NodeDetail node={selectedNode} onClose={() => setSelectedNode(null)} />
          </div>
        )}
      </div>
    </div>
  );
}
