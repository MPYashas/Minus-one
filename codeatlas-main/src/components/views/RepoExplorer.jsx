import React, { useMemo, useState } from "react";

const LAYER_COLORS = {
  API:              "#3b82f6",
  "Business Logic": "#10b981",
  Data:             "#f59e0b",
  Utility:          "#6b7280",
  Config:           "#8b5cf6",
  Tests:            "#ec4899",
  UI:               "#06b6d4",
  Core:             "#64748b",
};

const css = {
  page: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    overflow: "hidden",
    background: "#080d16",
  },
  toolbar: {
    display: "flex",
    gap: "12px",
    padding: "16px 24px",
    borderBottom: "1px solid #1e2d45",
    alignItems: "center",
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    padding: "8px 14px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#f1f5f9",
    fontSize: "13px",
    outline: "none",
  },
  filterSelect: {
    padding: "8px 12px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#94a3b8",
    fontSize: "13px",
    outline: "none",
    cursor: "pointer",
  },
  body: {
    display: "flex",
    flex: 1,
    overflow: "hidden",
  },
  fileList: {
    width: "380px",
    minWidth: "280px",
    borderRight: "1px solid #1e2d45",
    overflowY: "auto",
    padding: "8px 0",
  },
  fileItem: (selected) => ({
    padding: "10px 20px",
    cursor: "pointer",
    background: selected ? "rgba(56,189,248,0.08)" : "transparent",
    borderLeft: selected ? "2px solid #38bdf8" : "2px solid transparent",
    transition: "all 0.1s",
  }),
  fileName: {
    fontSize: "13px",
    color: "#94a3b8",
    wordBreak: "break-all",
  },
  fileMeta: {
    fontSize: "11px",
    color: "#475569",
    marginTop: "2px",
    display: "flex",
    gap: "8px",
    alignItems: "center",
  },
  layerDot: (layer) => ({
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: LAYER_COLORS[layer] || "#64748b",
    flexShrink: 0,
  }),
  detail: {
    flex: 1,
    overflowY: "auto",
    padding: "24px 28px",
  },
  detailTitle: {
    fontSize: "16px",
    fontWeight: "600",
    color: "#f1f5f9",
    marginBottom: "4px",
    wordBreak: "break-all",
  },
  detailMeta: {
    fontSize: "12px",
    color: "#64748b",
    marginBottom: "24px",
  },
  section: {
    marginBottom: "24px",
  },
  sectionTitle: {
    fontSize: "12px",
    fontWeight: "600",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "10px",
    paddingBottom: "6px",
    borderBottom: "1px solid #1e2d45",
  },
  chip: (color) => ({
    display: "inline-block",
    padding: "3px 10px",
    background: (color || "#64748b") + "22",
    color: color || "#64748b",
    borderRadius: "4px",
    fontSize: "12px",
    margin: "3px 3px 3px 0",
    fontFamily: "monospace",
  }),
  emptyState: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    color: "#475569",
    fontSize: "14px",
    flexDirection: "column",
    gap: "8px",
  },
  countBadge: {
    padding: "12px 24px",
    borderBottom: "1px solid #1e2d45",
    fontSize: "12px",
    color: "#475569",
    flexShrink: 0,
  },
};

export default function RepoExplorer({ data }) {
  const [search, setSearch] = useState("");
  const [layerFilter, setLayerFilter] = useState("all");
  const [selectedFile, setSelectedFile] = useState(null);

  // Build an index of all knowledge-graph nodes grouped by file
  const fileKnowledge = useMemo(() => {
    const map = {};
    for (const node of data.knowledge_graph.nodes) {
      if (node.type === "file") {
        const fileId = node.id.replace(/^file:/, "");
        map[fileId] = { classes: [], functions: [], variables: [] };
      }
    }
    for (const node of data.knowledge_graph.nodes) {
      if (node.type === "class" || node.type === "function" || node.type === "variable") {
        // Find which file defines this via "defines" edges
      }
    }
    // Use edges to link symbols to files
    for (const edge of data.knowledge_graph.edges) {
      if (edge.type === "defines") {
        const fileId = edge.source.replace(/^file:/, "");
        const target = data.knowledge_graph.nodes.find((n) => n.id === edge.target);
        if (target && map[fileId]) {
          map[fileId][target.type + "s"]?.push(target);
        }
      }
    }
    return map;
  }, [data]);

  // Build import map from dependency graph
  const fileImports = useMemo(() => {
    const map = {};
    for (const edge of data.dependency_graph.edges) {
      if (edge.type === "imports") {
        if (!map[edge.source]) map[edge.source] = [];
        const target = data.dependency_graph.nodes.find((n) => n.id === edge.target);
        map[edge.source].push(target?.label || edge.target);
      }
    }
    return map;
  }, [data]);

  const files = useMemo(() => {
    return data.dependency_graph.nodes
      .filter((n) => n.type === "file")
      .filter((n) => {
        if (layerFilter !== "all" && n.metadata?.layer !== layerFilter) return false;
        if (search && !n.id.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [data, search, layerFilter]);

  const layers = useMemo(() => {
    const s = new Set(
      data.dependency_graph.nodes
        .filter((n) => n.type === "file")
        .map((n) => n.metadata?.layer)
        .filter(Boolean)
    );
    return ["all", ...s];
  }, [data]);

  const sel = selectedFile
    ? { ...selectedFile, ...fileKnowledge[selectedFile.id] }
    : null;

  return (
    <div style={css.page}>
      <div style={css.toolbar}>
        <input
          style={css.searchInput}
          placeholder="Search files…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          style={css.filterSelect}
          value={layerFilter}
          onChange={(e) => setLayerFilter(e.target.value)}
        >
          {layers.map((l) => (
            <option key={l} value={l}>
              {l === "all" ? "All layers" : l}
            </option>
          ))}
        </select>
      </div>

      <div style={css.countBadge}>
        {files.length.toLocaleString()} file{files.length !== 1 ? "s" : ""} shown
      </div>

      <div style={css.body}>
        {/* File list */}
        <div style={css.fileList}>
          {files.map((file) => (
            <div
              key={file.id}
              style={css.fileItem(selectedFile?.id === file.id)}
              onClick={() => setSelectedFile(file)}
            >
              <div style={css.fileName}>{file.id}</div>
              <div style={css.fileMeta}>
                <span style={css.layerDot(file.metadata?.layer)} />
                <span>{file.metadata?.layer || "Core"}</span>
                {file.metadata?.is_entry_point && (
                  <span style={{ color: "#fbbf24" }}>entry</span>
                )}
              </div>
            </div>
          ))}
          {files.length === 0 && (
            <div style={{ padding: "24px", color: "#475569", fontSize: "13px" }}>
              No files match your filter.
            </div>
          )}
        </div>

        {/* Detail panel */}
        <div style={css.detail}>
          {!sel ? (
            <div style={css.emptyState}>
              <span style={{ fontSize: "32px" }}>🗂</span>
              <span>Select a file to see its details</span>
            </div>
          ) : (
            <>
              <div style={css.detailTitle}>{sel.id}</div>
              <div style={css.detailMeta}>
                Layer: {sel.metadata?.layer || "Core"}
                {sel.metadata?.is_entry_point ? " · Entry Point" : ""}
              </div>

              {sel.classes?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Classes ({sel.classes.length})</div>
                  {sel.classes.map((cls) => (
                    <div key={cls.id} style={{ marginBottom: "10px" }}>
                      <span style={css.chip("#818cf8")}>{cls.label}</span>
                      {cls.metadata?.bases?.length > 0 && (
                        <span style={{ fontSize: "12px", color: "#64748b", marginLeft: "6px" }}>
                          extends {cls.metadata.bases.join(", ")}
                        </span>
                      )}
                      {cls.metadata?.methods?.length > 0 && (
                        <div style={{ marginTop: "4px", paddingLeft: "8px" }}>
                          {cls.metadata.methods.map((m) => (
                            <span key={m} style={css.chip("#475569")}>{m}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {sel.functions?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Functions ({sel.functions.length})</div>
                  {sel.functions.map((fn) => (
                    <span key={fn.id} style={css.chip("#34d399")}>
                      {fn.metadata?.is_async ? "async " : ""}
                      {fn.label}
                      {fn.metadata?.params?.length
                        ? `(${fn.metadata.params.slice(0, 4).join(", ")}${fn.metadata.params.length > 4 ? "…" : ""})`
                        : "()"}
                    </span>
                  ))}
                </div>
              )}

              {sel.variables?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Variables ({sel.variables.length})</div>
                  {sel.variables.map((v) => (
                    <span key={v.id} style={css.chip("#fbbf24")}>{v.label}</span>
                  ))}
                </div>
              )}

              {fileImports[sel.id]?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>
                    Imports ({fileImports[sel.id].length})
                  </div>
                  {fileImports[sel.id].map((imp, i) => (
                    <span key={i} style={css.chip("#38bdf8")}>{imp}</span>
                  ))}
                </div>
              )}

              {!sel.classes?.length &&
                !sel.functions?.length &&
                !sel.variables?.length &&
                !fileImports[sel.id]?.length && (
                  <div style={{ color: "#475569", fontSize: "13px" }}>
                    No symbols or imports extracted from this file.
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
