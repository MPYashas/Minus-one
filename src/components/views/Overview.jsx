import React, { useMemo } from "react";
import Logo from "../Logo";
import DirectoryTree from "../DirectoryTree";
import DirTreemap from "../DirTreemap";

const css = {
  page: {
    flex: 1,
    overflowY: "auto",
    padding: "32px 40px",
    background: "#080d16",
  },
  hero: { marginBottom: "36px" },
  heroTitle: {
    fontSize: "28px",
    fontWeight: "700",
    color: "#f1f5f9",
    marginBottom: "8px",
  },
  heroSub: {
    fontSize: "15px",
    color: "#64748b",
    lineHeight: "1.6",
  },
  statsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
    gap: "16px",
    marginBottom: "36px",
  },
  statCard: (accent) => ({
    background: "#0d1526",
    border: `1px solid ${accent}33`,
    borderRadius: "12px",
    padding: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    cursor: "pointer",
  }),
  statValue: (accent) => ({
    fontSize: "32px",
    fontWeight: "700",
    color: accent,
    lineHeight: 1,
  }),
  statLabel: {
    fontSize: "12px",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  statHint: {
    fontSize: "11px",
    color: "#475569",
    marginTop: "2px",
  },
  sectionTitle: {
    fontSize: "16px",
    fontWeight: "600",
    color: "#94a3b8",
    marginBottom: "16px",
    paddingBottom: "8px",
    borderBottom: "1px solid #1e2d45",
  },
  panel: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "12px",
    padding: "20px",
  },
  panelTitle: {
    fontSize: "13px",
    fontWeight: "600",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "12px",
  },
  listItem: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "8px 10px",
    borderRadius: "8px",
    borderBottom: "1px solid #1e2d4530",
    fontSize: "13px",
    cursor: "pointer",
  },
  badge: (color) => ({
    padding: "2px 8px",
    background: color + "22",
    color,
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: "600",
  }),
  quickActions: {
    display: "flex",
    gap: "12px",
    flexWrap: "wrap",
    marginBottom: "36px",
  },
  actionBtn: (accent) => ({
    padding: "10px 20px",
    background: accent + "15",
    border: `1px solid ${accent}40`,
    borderRadius: "8px",
    color: accent,
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: "500",
    transition: "all 0.15s",
  }),
  truncatedBanner: {
    padding: "12px 16px",
    background: "rgba(251,191,36,0.08)",
    border: "1px solid rgba(251,191,36,0.3)",
    borderRadius: "8px",
    color: "#fbbf24",
    fontSize: "13px",
    marginBottom: "24px",
  },
  langBadge: {
    padding: "4px 12px",
    background: "#1e2d45",
    borderRadius: "20px",
    fontSize: "12px",
    color: "#94a3b8",
    marginRight: "8px",
  },
  explorerGrid: {
    display: "grid",
    gridTemplateColumns: "320px 1fr",
    gap: "16px",
    marginBottom: "20px",
  },
  treePanel: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "12px",
    height: "460px",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  filesPanel: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "12px",
    padding: "16px 18px",
    height: "460px",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  breadcrumb: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    fontSize: "13px",
    marginBottom: "10px",
    flexWrap: "wrap",
    flexShrink: 0,
  },
  crumb: (last, idx, arr) => ({
    background: "none",
    border: "none",
    color: last ? "#e2e8f0" : "#38bdf8",
    cursor: last ? "default" : "pointer",
    fontSize: "13px",
    fontWeight: last ? 600 : 400,
    padding: 0,
  }),
  fileRow: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "7px 10px",
    borderRadius: "8px",
    fontSize: "13px",
    cursor: "pointer",
    color: "#94a3b8",
  },
  fileName: { fontFamily: "Consolas, monospace", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  fileList: { flex: 1, overflowY: "auto" },
  treemapPanel: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "12px",
    padding: "18px 20px",
    marginBottom: "36px",
  },
  emptyInline: { color: "#475569", fontSize: "13px", padding: "16px 0" },
};

const STAT_CARDS = [
  { key: "file_count",     label: "Files",     accent: "#38bdf8", type: "files",     hint: "browse all files" },
  { key: "class_count",    label: "Classes",   accent: "#818cf8", type: "classes",   hint: "inspect classes" },
  { key: "function_count", label: "Functions", accent: "#34d399", type: "functions", hint: "inspect functions" },
  { key: "variable_count", label: "Variables", accent: "#fbbf24", type: "variables", hint: "inspect variables" },
  { key: "import_count",   label: "Imports",   accent: "#f472b6", type: "imports",   hint: "trace imports" },
];

export default function Overview({
  data,
  sessionId,
  fileIndex,
  selectedDir,
  onSelectDir,
  onNavigate,
  onOpenFile,
}) {
  const valid = !!(
    data && data.summary && data.architecture_map &&
    data.dependency_graph && data.knowledge_graph
  );
  const summary = data?.summary || {};
  const architecture_map = data?.architecture_map || { nodes: [], edges: [] };
  const dependency_graph = data?.dependency_graph || { nodes: [], edges: [] };

  const files = useMemo(() => fileIndex || [], [fileIndex]);

  // Files in the currently selected directory (direct children)
  const dirFiles = useMemo(() => {
    const dir = selectedDir || "";
    return files.filter((f) => (f.dir || "") === dir);
  }, [files, selectedDir]);

  const dirFileCount = dirFiles.length;
  const subtreeCount = useMemo(() => {
    const dir = selectedDir || "";
    if (!dir) return files.length;
    return files.filter((f) => f.dir === dir || f.dir.startsWith(dir + "/")).length;
  }, [files, selectedDir]);

  const entryPoints = useMemo(() => {
    const fromIndex = files.filter((f) => f.is_entry_point).slice(0, 12);
    if (fromIndex.length > 0) return fromIndex.map((f) => ({ id: f.path, label: f.path, language: f.language }));
    return dependency_graph.nodes
      .filter((n) => n.metadata?.is_entry_point)
      .slice(0, 12)
      .map((n) => ({ id: n.id, label: n.label, language: null }));
  }, [files, dependency_graph]);

  if (!valid) {
    return (
      <div style={{ padding: "40px", color: "#f87171", fontFamily: "monospace" }}>
        Error: Analysis data is missing or malformed.
      </div>
    );
  }

  const externalPkgs = dependency_graph.nodes
    .filter((n) => n.type === "package")
    .slice(0, 8);

  const breadcrumb = (selectedDir || "").split("/").filter(Boolean);

  return (
    <div className="mo-view-enter mo-page-pad" style={css.page}>
      {/* Hero */}
      <div style={css.hero}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
          <Logo size={36} />
          <h1 style={css.heroTitle}>Repository Overview</h1>
        </div>
        <p style={css.heroSub}>
          Your codebase has been analyzed. Click any statistic to explore it, browse the
          repository tree, and open entry points to read their source code.
        </p>
        <div style={{ marginTop: "10px" }}>
          {(summary.languages || []).map((lang) => (
            <span key={lang} style={css.langBadge}>{lang}</span>
          ))}
        </div>
      </div>

      {summary.truncated && (
        <div style={css.truncatedBanner}>
          ⚠️ This repository was large — analysis was capped at the first{" "}
          {summary.file_count.toLocaleString()} files. Results may be incomplete.
        </div>
      )}

      {/* Clickable stats */}
      <div className="mo-stats-grid" style={css.statsGrid}>
        {STAT_CARDS.map(({ key, label, accent, type, hint }) => (
          <div
            key={key}
            className="mo-clickable"
            style={css.statCard(accent)}
            onClick={() => onNavigate("detail", { type })}
            title={`Open ${label} details`}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && onNavigate("detail", { type })}
          >
            <div style={css.statValue(accent)}>{(summary[key] ?? 0).toLocaleString()}</div>
            <div style={css.statLabel}>{label}</div>
            <div style={css.statHint}>{hint} →</div>
          </div>
        ))}
        <div
          className="mo-clickable"
          style={css.statCard("#f87171")}
          onClick={() => onNavigate("detail", { type: "archnodes" })}
          title="Open architecture nodes"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && onNavigate("detail", { type: "archnodes" })}
        >
          <div style={css.statValue("#f87171")}>{architecture_map.nodes.length.toLocaleString()}</div>
          <div style={css.statLabel}>Arch Nodes</div>
          <div style={css.statHint}>browse directories →</div>
        </div>
        <div
          className="mo-clickable"
          style={css.statCard("#fb923c")}
          onClick={() => onNavigate("detail", { type: "depedges" })}
          title="Open dependency edges"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && onNavigate("detail", { type: "depedges" })}
        >
          <div style={css.statValue("#fb923c")}>{dependency_graph.edges.length.toLocaleString()}</div>
          <div style={css.statLabel}>Dep Edges</div>
          <div style={css.statHint}>trace dependencies →</div>
        </div>
      </div>

      {/* Quick navigation */}
      <div style={css.sectionTitle}>Explore</div>
      <div style={css.quickActions}>
        {[
          { label: "Architecture Graph", view: "graph",   accent: "#38bdf8" },
          { label: "Repository Files",   view: "explorer", accent: "#34d399" },
          { label: "AI Assistant",       view: "ai",      accent: "#818cf8" },
          { label: "Change Impact",      view: "impact",  accent: "#f472b6" },
          { label: "Code Health",        view: "health",  accent: "#fbbf24" },
        ].map(({ label, view, accent }) => (
          <button
            key={view}
            className="mo-clickable"
            style={css.actionBtn(accent)}
            onClick={() => onNavigate(view)}
          >
            {label} →
          </button>
        ))}
      </div>

      {/* Directory explorer */}
      <div style={css.sectionTitle}>Repository Explorer</div>
      <div className="mo-explorer-split" style={css.explorerGrid}>
        <div style={css.treePanel}>
          <DirectoryTree
            files={files}
            selectedDir={selectedDir}
            onSelectDir={onSelectDir}
            onOpenFile={onOpenFile}
          />
        </div>

        <div style={css.filesPanel}>
          <div style={css.breadcrumb}>
            <button
              style={css.crumb(breadcrumb.length === 0, 0, [])}
              onClick={() => onSelectDir("")}
            >
              📁 root
            </button>
            {breadcrumb.map((seg, i) => (
              <React.Fragment key={i}>
                <span style={{ color: "#475569" }}>/</span>
                <button
                  style={css.crumb(i === breadcrumb.length - 1, i, breadcrumb)}
                  onClick={() => onSelectDir(breadcrumb.slice(0, i + 1).join("/"))}
                >
                  {seg}
                </button>
              </React.Fragment>
            ))}
            <span style={{ marginLeft: "auto", fontSize: "12px", color: "#64748b" }}>
              {dirFileCount} file{dirFileCount !== 1 ? "s" : ""} here · {subtreeCount} in subtree
            </span>
          </div>

          <div style={css.fileList}>
            {dirFiles.length === 0 && (
              <div style={css.emptyInline}>
                No files directly in this directory. Select a subdirectory in the tree, or
                open the Repository Explorer from the sidebar.
              </div>
            )}
            {dirFiles.map((f) => (
              <div
                key={f.path}
                className="mo-tree-row"
                style={css.fileRow}
                onClick={() => onOpenFile(f.path)}
                title={`Open ${f.path}`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && onOpenFile(f.path)}
              >
                <span style={{ fontSize: "11px", color: "#475569", width: "40px" }}>{f.ext || "–"}</span>
                <span className="mo-code" style={css.fileName}>{f.name}</span>
                {f.is_entry_point && <span style={css.badge("#fbbf24")}>entry</span>}
                {f.is_code && <span style={css.badge("#38bdf8")}>{f.language}</span>}
                <span style={{ fontSize: "11px", color: "#475569" }}>{f.size ? `${(f.size / 1024).toFixed(1)} KB` : ""}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Directory distribution treemap */}
      <div style={css.treemapPanel}>
        <div style={css.panelTitle}>Directory Distribution — click a block to browse it</div>
        <DirTreemap files={files} onSelectDir={onSelectDir} />
      </div>

      {/* Entry points + entry metadata */}
      <div className="mo-two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px", marginBottom: "36px" }}>
        <div style={css.panel}>
          <div style={css.panelTitle}>Entry Points — click to open source</div>
          {entryPoints.length === 0 ? (
            <div style={css.emptyInline}>No entry points detected.</div>
          ) : (
            entryPoints.map((f) => (
              <div
                key={f.id}
                className="mo-tree-row"
                style={css.listItem}
                onClick={() => onOpenFile(f.id)}
                title={`Open ${f.id}`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && onOpenFile(f.id)}
              >
                <span className="mo-code" style={{ color: "#94a3b8", wordBreak: "break-all" }}>
                  {f.label}
                </span>
                <span style={{ display: "flex", gap: "6px" }}>
                  {f.language && <span style={css.badge("#38bdf8")}>{f.language}</span>}
                  <span style={css.badge("#fbbf24")}>entry</span>
                </span>
              </div>
            ))
          )}
        </div>

        <div style={css.panel}>
          <div style={css.panelTitle}>Analysis Summary</div>
          {[
            ["Analyzed source files", summary.file_count],
            ["Architecture nodes", architecture_map.nodes.length],
            ["Dependency edges", dependency_graph.edges.length],
            ["Knowledge nodes", data.knowledge_graph.nodes.length],
            ["Source bytes scanned", summary.source_bytes],
          ].map(([label, value]) => (
            <div key={label} style={{ ...css.listItem, cursor: "default" }}>
              <span style={{ color: "#94a3b8" }}>{label}</span>
              <span style={css.badge("#475569")}>
                {typeof value === "number" ? value.toLocaleString() : "–"}
              </span>
            </div>
          ))}
          <button
            className="mo-clickable"
            style={{ ...css.actionBtn("#38bdf8"), marginTop: "14px" }}
            onClick={() => onNavigate("health")}
          >
            Open Code Health →
          </button>
        </div>
      </div>

      {/* External packages */}
      {externalPkgs.length > 0 && (
        <>
          <div style={css.sectionTitle}>External Dependencies</div>
          <div style={css.panel}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {externalPkgs.map((pkg) => (
                <span key={pkg.id} style={css.langBadge}>{pkg.label}</span>
              ))}
              {dependency_graph.nodes.filter((n) => n.type === "package").length > 8 && (
                <button
                  className="mo-clickable"
                  style={{ ...css.langBadge, color: "#475569", cursor: "pointer" }}
                  onClick={() => onNavigate("detail", { type: "imports" })}
                >
                  +{dependency_graph.nodes.filter((n) => n.type === "package").length - 8} more — view all imports →
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
