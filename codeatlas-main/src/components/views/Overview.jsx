import React from "react";
import Logo from "../Logo";

const css = {
  page: {
    flex: 1,
    overflowY: "auto",
    padding: "32px 40px",
    background: "#080d16",
  },
  hero: {
    marginBottom: "36px",
  },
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
  sectionTitle: {
    fontSize: "16px",
    fontWeight: "600",
    color: "#94a3b8",
    marginBottom: "16px",
    paddingBottom: "8px",
    borderBottom: "1px solid #1e2d45",
  },
  grid2: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "20px",
    marginBottom: "36px",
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
    padding: "8px 0",
    borderBottom: "1px solid #1e2d4530",
    fontSize: "13px",
  },
  badge: (color) => ({
    padding: "2px 8px",
    background: color + "22",
    color: color,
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
};

const STAT_CARDS = [
  { key: "file_count",     label: "Files",     accent: "#38bdf8" },
  { key: "class_count",    label: "Classes",   accent: "#818cf8" },
  { key: "function_count", label: "Functions", accent: "#34d399" },
  { key: "variable_count", label: "Variables", accent: "#fbbf24" },
  { key: "import_count",   label: "Imports",   accent: "#f472b6" },
];

export default function Overview({ data, onNavigate }) {
  // Guard: if data shape is unexpected, show a clear message instead of crashing
  if (!data || !data.summary || !data.architecture_map || !data.dependency_graph) {
    return (
      <div style={{ padding: "40px", color: "#f87171", fontFamily: "monospace" }}>
        Error: Analysis data is missing or malformed.
        <pre style={{ marginTop: "12px", fontSize: "12px", color: "#64748b" }}>
          {JSON.stringify(data, null, 2)}
        </pre>
      </div>
    );
  }

  const { summary, architecture_map, dependency_graph, knowledge_graph } = data;

  const topDirs = architecture_map.nodes
    .filter((n) => n.type === "directory")
    .sort((a, b) => (b.metadata?.file_count || 0) - (a.metadata?.file_count || 0))
    .slice(0, 6);

  const entryPoints = dependency_graph.nodes
    .filter((n) => n.metadata?.is_entry_point)
    .slice(0, 5);

  const externalPkgs = dependency_graph.nodes
    .filter((n) => n.type === "package")
    .slice(0, 8);

  return (
    <div style={css.page}>
      {/* Hero */}
      <div style={css.hero}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
          <Logo size={36} />
          <h1 style={css.heroTitle}>Repository Overview</h1>
        </div>
        <p style={css.heroSub}>
          Your codebase has been analyzed. Explore the architecture graph, trace
          dependencies, ask the AI assistant questions, and check code health.
        </p>
        {(summary.languages || []).map((lang) => (
          <span key={lang} style={css.langBadge}>{lang}</span>
        ))}
      </div>

      {/* Truncation warning */}
      {summary.truncated && (
        <div style={css.truncatedBanner}>
          ⚠️ This repository was large — analysis was capped at the first{" "}
          {summary.file_count.toLocaleString()} files. Results may be incomplete.
        </div>
      )}

      {/* Stats */}
      <div style={css.statsGrid}>
        {STAT_CARDS.map(({ key, label, accent }) => (
          <div key={key} style={css.statCard(accent)}>
            <div style={css.statValue(accent)}>
              {(summary[key] ?? 0).toLocaleString()}
            </div>
            <div style={css.statLabel}>{label}</div>
          </div>
        ))}
        <div style={css.statCard("#f87171")}>
          <div style={css.statValue("#f87171")}>
            {architecture_map.nodes.length.toLocaleString()}
          </div>
          <div style={css.statLabel}>Arch Nodes</div>
        </div>
        <div style={css.statCard("#fb923c")}>
          <div style={css.statValue("#fb923c")}>
            {dependency_graph.edges.length.toLocaleString()}
          </div>
          <div style={css.statLabel}>Dep Edges</div>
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
            style={css.actionBtn(accent)}
            onClick={() => onNavigate(view)}
          >
            {label} →
          </button>
        ))}
      </div>

      {/* Directory structure + entry points */}
      <div style={css.grid2}>
        <div style={css.panel}>
          <div style={css.panelTitle}>Top Directories by File Count</div>
          {topDirs.length === 0 && (
            <div style={{ color: "#475569", fontSize: "13px" }}>No directories detected.</div>
          )}
          {topDirs.map((dir) => (
            <div key={dir.id} style={css.listItem}>
              <span style={{ color: "#94a3b8" }}>{dir.label}</span>
              <span style={css.badge("#38bdf8")}>
                {dir.metadata?.file_count ?? 0} files
              </span>
            </div>
          ))}
        </div>

        <div style={css.panel}>
          <div style={css.panelTitle}>Entry Points</div>
          {entryPoints.length === 0 ? (
            <div style={{ color: "#475569", fontSize: "13px" }}>No entry points detected.</div>
          ) : (
            entryPoints.map((f) => (
              <div key={f.id} style={css.listItem}>
                <span style={{ color: "#94a3b8", wordBreak: "break-all" }}>{f.label}</span>
                <span style={css.badge("#fbbf24")}>entry</span>
              </div>
            ))
          )}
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
                <span style={{ ...css.langBadge, color: "#475569" }}>
                  +{dependency_graph.nodes.filter((n) => n.type === "package").length - 8} more
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
