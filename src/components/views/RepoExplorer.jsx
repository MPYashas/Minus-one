import React, { useMemo, useState } from "react";
import DirectoryTree from "../DirectoryTree";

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
  breadcrumbBar: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "12px 24px",
    borderBottom: "1px solid #1e2d45",
    flexShrink: 0,
    flexWrap: "wrap",
  },
  crumb: (last) => ({
    background: "none",
    border: "none",
    color: last ? "#e2e8f0" : "#38bdf8",
    cursor: last ? "default" : "pointer",
    fontSize: "13px",
    fontWeight: last ? 600 : 400,
    padding: 0,
  }),
  count: {
    marginLeft: "auto",
    fontSize: "12px",
    color: "#475569",
  },
  body: {
    display: "flex",
    flex: 1,
    overflow: "hidden",
  },
  treeCol: {
    width: "360px",
    minWidth: "280px",
    borderRight: "1px solid #1e2d45",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
  },
  fileList: {
    width: "340px",
    minWidth: "260px",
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
    marginBottom: "18px",
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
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
  openSourceBtn: {
    padding: "8px 18px",
    background: "rgba(56,189,248,0.12)",
    border: "1px solid rgba(56,189,248,0.35)",
    borderRadius: "8px",
    color: "#38bdf8",
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: "500",
  },
  skeleton: {
    padding: "24px",
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
};

export default function RepoExplorer({
  data,
  sessionId,
  fileIndex,
  fileIndexLoading,
  selectedDir,
  onSelectDir,
  onOpenFile,
  selectedFile,
  setSelectedFile,
}) {
  // Build an index of all knowledge-graph nodes grouped by file
  const fileKnowledge = useMemo(() => {
    const map = {};
    const nodeById = new Map(data.knowledge_graph.nodes.map((n) => [n.id, n]));
    for (const node of data.knowledge_graph.nodes) {
      if (node.type === "file") {
        map[node.id.replace(/^file:/, "")] = { classes: [], functions: [], variables: [] };
      }
    }
    for (const edge of data.knowledge_graph.edges) {
      if (edge.type === "defines") {
        const fileId = edge.source.replace(/^file:/, "");
        const target = nodeById.get(edge.target);
        if (target && map[fileId]) {
          map[fileId][target.type + "s"]?.push(target);
        }
      }
    }
    return map;
  }, [data]);

  const fileImports = useMemo(() => {
    const map = {};
    for (const edge of data.dependency_graph.edges) {
      if (edge.type === "imports") {
        if (!map[edge.source]) map[edge.source] = [];
        map[edge.source].push(edge.target);
      }
    }
    return map;
  }, [data]);

  const files = useMemo(() => {
    if (fileIndex?.length) return fileIndex;
    return data.dependency_graph.nodes
      .filter((n) => n.type === "file")
      .map((n) => ({
        path: n.id, name: n.label,
        dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
        ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "",
        language: "text", is_code: true, is_entry_point: !!n.metadata?.is_entry_point,
        layer: n.metadata?.layer, size: 0,
      }));
  }, [fileIndex, data]);

  const dirFiles = useMemo(() => {
    const dir = selectedDir || "";
    return files.filter((f) => (f.dir || "") === dir);
  }, [files, selectedDir]);

  const sel = useMemo(() => {
    if (selectedFile) {
      const meta = files.find((f) => f.path === selectedFile);
      if (meta) return { id: meta.path, metadata: meta, ...(fileKnowledge[meta.path] || {}) };
    }
    return null;
  }, [selectedFile, files, fileKnowledge]);

  const breadcrumb = (selectedDir || "").split("/").filter(Boolean);

  return (
    <div className="mo-explorer-split" style={css.page}>
      {/* Breadcrumb + counts */}
      <div style={css.breadcrumbBar}>
        <span style={{ fontSize: "11px", color: "#475569", textTransform: "uppercase", letterSpacing: "0.5px" }}>
          Directory
        </span>
        <button style={css.crumb(breadcrumb.length === 0)} onClick={() => onSelectDir("")}>
          📁 root
        </button>
        {breadcrumb.map((seg, i) => (
          <React.Fragment key={i}>
            <span style={{ color: "#475569" }}>/</span>
            <button
              style={css.crumb(i === breadcrumb.length - 1)}
              onClick={() => onSelectDir(breadcrumb.slice(0, i + 1).join("/"))}
            >
              {seg}
            </button>
          </React.Fragment>
        ))}
        <span style={css.count}>
          {dirFiles.length} file{dirFiles.length !== 1 ? "s" : ""} in this directory
        </span>
      </div>

      <div style={css.body}>
        {/* Directory tree */}
        <div style={css.treeCol}>
          <DirectoryTree
            files={files}
            selectedDir={selectedDir}
            onSelectDir={onSelectDir}
            onOpenFile={onOpenFile}
          />
        </div>

        {/* Files in the selected directory */}
        <div className="mo-explorer-list" style={css.fileList}>
          {fileIndexLoading && !files.length ? (
            <div style={{ padding: "20px" }}>
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="mo-skeleton" style={{ height: "42px", marginBottom: "8px" }} />
              ))}
            </div>
          ) : (
            dirFiles.map((f) => (
              <div
                key={f.path}
                style={css.fileItem(selectedFile === f.path)}
                onClick={() => setSelectedFile(f.path)}
                onDoubleClick={() => onOpenFile(f.path)}
                title={`${f.path} — click to select, double-click to open source`}
              >
                <div style={css.fileName}>{f.name}</div>
                <div style={css.fileMeta}>
                  <span style={css.layerDot(f.layer)} />
                  <span>{f.layer || f.language || "file"}</span>
                  {f.is_entry_point && <span style={{ color: "#fbbf24" }}>entry</span>}
                  {!!f.size && <span>{(f.size / 1024).toFixed(1)} KB</span>}
                </div>
              </div>
            ))
          )}
          {!fileIndexLoading && dirFiles.length === 0 && (
            <div style={{ padding: "24px", color: "#475569", fontSize: "13px" }}>
              No files directly in this directory. Expand the tree and select a subdirectory.
            </div>
          )}
        </div>

        {/* Detail panel */}
        <div style={css.detail}>
          {!sel ? (
            <div style={css.emptyState}>
              <span style={{ fontSize: "32px" }}>🗂</span>
              <span>Select a file to see its details</span>
              <span style={{ fontSize: "12px" }}>Click once to select · double-click to open source</span>
            </div>
          ) : (
            <>
              <div style={css.detailTitle}>{sel.id}</div>
              <div style={css.detailMeta}>
                <span style={css.layerDot(sel.metadata?.layer)} />
                <span>{sel.metadata?.layer || sel.metadata?.language || "Core"}</span>
                {sel.metadata?.is_entry_point && <span style={{ color: "#fbbf24" }}>· Entry Point</span>}
                {!!sel.metadata?.size && <span>{(sel.metadata.size / 1024).toFixed(1)} KB</span>}
                <button className="mo-clickable" style={css.openSourceBtn} onClick={() => onOpenFile(sel.id)}>
                  ⤓ View Source
                </button>
              </div>

              {sel.classes?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Classes ({sel.classes.length})</div>
                  {sel.classes.map((cls) => (
                    <div key={cls.id} style={{ marginBottom: "10px" }}>
                      <span style={css.chip("#818cf8")}>{cls.label}</span>
                      {cls.metadata?.line != null && (
                        <span
                          style={{ fontSize: "11px", color: "#38bdf8", cursor: "pointer", marginLeft: "4px" }}
                          title="Open source at class definition"
                          onClick={() => onOpenFile(sel.id, cls.metadata.line)}
                        >
                          :{cls.metadata.line}
                        </span>
                      )}
                      {cls.metadata?.bases?.length > 0 && (
                        <span style={{ fontSize: "12px", color: "#64748b", marginLeft: "6px" }}>
                          extends {cls.metadata.bases.join(", ")}
                        </span>
                      )}
                      {cls.metadata?.methods?.length > 0 && (
                        <div style={{ marginTop: "4px", paddingLeft: "8px" }}>
                          {cls.metadata.methods.map((m) => (
                            <span key={m.name} style={css.chip("#475569")}>
                              {m.is_async ? "async " : ""}{m.name}({(m.params || []).slice(0, 4).join(", ")})
                            </span>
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
                    <span
                      key={fn.id}
                      style={{ ...css.chip("#34d399"), cursor: "pointer" }}
                      title="Open source at function definition"
                      onClick={() => onOpenFile(sel.id, fn.metadata?.line)}
                    >
                      {fn.metadata?.is_async ? "async " : ""}
                      {fn.label}
                      {fn.metadata?.params?.length
                        ? `(${fn.metadata.params.slice(0, 4).join(", ")}${fn.metadata.params.length > 4 ? "…" : ""})`
                        : "()"}
                      {fn.metadata?.returns ? ` → ${fn.metadata.returns}` : ""}
                    </span>
                  ))}
                </div>
              )}

              {sel.variables?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Variables ({sel.variables.length})</div>
                  {sel.variables.map((v) => (
                    <span key={v.id} style={css.chip("#fbbf24")}>
                      {v.label}
                      {v.metadata?.type ? `: ${v.metadata.type}` : ""}
                    </span>
                  ))}
                </div>
              )}

              {fileImports[sel.id]?.length > 0 && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>
                    Imports ({fileImports[sel.id].length})
                  </div>
                  {fileImports[sel.id].map((imp, i) => (
                    <span key={i} style={css.chip("#38bdf8")}>
                      {imp.startsWith("pkg:") ? "📦 " + imp.slice(4) : imp}
                    </span>
                  ))}
                </div>
              )}

              {sel.metadata?.is_entry_point && (
                <div style={css.section}>
                  <div style={css.sectionTitle}>Entry Point</div>
                  <div style={{ fontSize: "13px", color: "#94a3b8", lineHeight: 1.6 }}>
                    This file is detected as an application entry point (main module or
                    <code style={{ color: "#fbbf24" }}> if __name__ == "__main__" </code>
                    guard).
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
