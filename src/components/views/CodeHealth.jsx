import React, { useState, useEffect } from "react";
import { getHealth } from "../../api";

const css = {
  page: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    overflow: "hidden",
    background: "#080d16",
  },
  header: {
    padding: "20px 28px",
    borderBottom: "1px solid #1e2d45",
    flexShrink: 0,
  },
  title: {
    fontSize: "16px",
    fontWeight: "600",
    color: "#f1f5f9",
    marginBottom: "4px",
  },
  subtitle: {
    fontSize: "12px",
    color: "#475569",
  },
  body: {
    flex: 1,
    overflowY: "auto",
    padding: "24px 28px",
  },
  statsRow: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
    gap: "14px",
    marginBottom: "32px",
  },
  statCard: (accent) => ({
    background: "#0d1526",
    border: `1px solid ${accent}33`,
    borderRadius: "10px",
    padding: "16px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  }),
  statVal: (accent) => ({
    fontSize: "28px",
    fontWeight: "700",
    color: accent,
    lineHeight: 1,
  }),
  statLbl: {
    fontSize: "11px",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  grid2: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "20px",
    marginBottom: "24px",
  },
  panel: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "10px",
    padding: "18px 20px",
  },
  panelTitle: {
    fontSize: "12px",
    fontWeight: "600",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "12px",
    paddingBottom: "8px",
    borderBottom: "1px solid #1e2d45",
  },
  row: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "7px 0",
    borderBottom: "1px solid #1e2d4530",
    fontSize: "12px",
    gap: "8px",
  },
  rowLabel: {
    color: "#94a3b8",
    wordBreak: "break-all",
    fontFamily: "monospace",
    flex: 1,
  },
  badge: (color) => ({
    padding: "2px 8px",
    background: (color || "#38bdf8") + "22",
    color: color || "#38bdf8",
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: "600",
    flexShrink: 0,
    whiteSpace: "nowrap",
  }),
  emptyState: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "60%",
    color: "#475569",
    fontSize: "14px",
    flexDirection: "column",
    gap: "8px",
  },
  loadingBox: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "60%",
    color: "#64748b",
    fontSize: "13px",
  },
  errorBox: {
    padding: "12px 16px",
    background: "rgba(239,68,68,0.08)",
    border: "1px solid rgba(239,68,68,0.25)",
    borderRadius: "8px",
    color: "#f87171",
    fontSize: "13px",
  },
  pkgGrid: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px",
  },
  pkgChip: {
    padding: "4px 10px",
    background: "#1e2d45",
    borderRadius: "20px",
    fontSize: "12px",
    color: "#94a3b8",
  },
  healthScore: {
    padding: "20px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "10px",
    marginBottom: "24px",
    display: "flex",
    alignItems: "center",
    gap: "20px",
  },
  scoreCircle: (color) => ({
    width: "72px",
    height: "72px",
    borderRadius: "50%",
    border: `3px solid ${color}`,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "22px",
    fontWeight: "700",
    color: color,
    flexShrink: 0,
  }),
  scoreText: {
    flex: 1,
  },
  scoreLbl: {
    fontSize: "15px",
    fontWeight: "600",
    color: "#f1f5f9",
    marginBottom: "4px",
  },
  scoreDesc: {
    fontSize: "12px",
    color: "#64748b",
    lineHeight: "1.5",
  },
};

const STAT_CONFIG = [
  { key: "file_count",             label: "Files",              accent: "#38bdf8" },
  { key: "class_count",            label: "Classes",            accent: "#818cf8" },
  { key: "function_count",         label: "Functions",          accent: "#34d399" },
  { key: "import_count",           label: "Imports",            accent: "#f472b6" },
  { key: "external_package_count", label: "Ext. Packages",      accent: "#f87171" },
  { key: "dependency_edge_count",  label: "Dep. Edges",         accent: "#fb923c" },
  { key: "knowledge_edge_count",   label: "Knowledge Edges",    accent: "#a78bfa" },
];

function computeScore(health) {
  if (!health) return { score: "–", label: "Unknown", color: "#64748b", desc: "Loading…" };
  const { summary, top_imported_files, complex_classes, top_called_functions } = health;

  let score = 100;
  // Penalize for high concentrations
  if (top_imported_files.length > 0) {
    const maxFanIn = top_imported_files[0]?.imported_by || 0;
    if (maxFanIn > 20) score -= 20;
    else if (maxFanIn > 10) score -= 10;
  }
  if (complex_classes.length > 0) {
    const maxMethods = complex_classes[0]?.method_count || 0;
    if (maxMethods > 20) score -= 15;
    else if (maxMethods > 10) score -= 7;
  }
  if (summary.external_package_count > 50) score -= 10;

  score = Math.max(0, Math.min(100, score));

  if (score >= 80) return { score, label: "Healthy", color: "#34d399", desc: "The codebase looks well-structured with reasonable coupling." };
  if (score >= 60) return { score, label: "Fair", color: "#fbbf24", desc: "Some areas have high coupling or large classes. Worth reviewing." };
  return { score, label: "Review needed", color: "#f87171", desc: "High fan-in or oversized classes detected. Consider refactoring." };
}

export default function CodeHealth({ sessionId }) {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    getHealth(sessionId)
      .then(setHealth)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [sessionId]);

  if (loading) {
    return (
      <div style={css.page}>
        <div style={css.loadingBox}>Loading health metrics…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={css.page}>
        <div style={{ padding: "28px" }}>
          <div style={css.errorBox}>{error}</div>
        </div>
      </div>
    );
  }

  const { score, label, color, desc } = computeScore(health);

  return (
    <div style={css.page}>
      <div style={css.header}>
        <div style={css.title}>♥ Code Health Dashboard</div>
        <div style={css.subtitle}>
          Metrics derived from static analysis. No runtime data is collected.
        </div>
      </div>

      <div style={css.body}>
        {/* Health score */}
        <div style={css.healthScore}>
          <div style={css.scoreCircle(color)}>{score}</div>
          <div style={css.scoreText}>
            <div style={css.scoreLbl}>{label}</div>
            <div style={css.scoreDesc}>{desc}</div>
          </div>
        </div>

        {/* Summary stats */}
        <div style={css.statsRow}>
          {STAT_CONFIG.map(({ key, label: lbl, accent }) => (
            <div key={key} style={css.statCard(accent)}>
              <div style={css.statVal(accent)}>
                {((health.summary[key] ?? 0)).toLocaleString()}
              </div>
              <div style={css.statLbl}>{lbl}</div>
            </div>
          ))}
        </div>

        {/* Top imported + top dependent */}
        <div style={css.grid2}>
          <div style={css.panel}>
            <div style={css.panelTitle}>Most Imported Files (high fan-in)</div>
            {health.top_imported_files.length === 0 ? (
              <div style={{ color: "#475569", fontSize: "12px" }}>None detected.</div>
            ) : (
              health.top_imported_files.map((f) => (
                <div key={f.id} style={css.row}>
                  <span style={css.rowLabel}>{f.label}</span>
                  <span style={css.badge("#38bdf8")}>{f.imported_by}×</span>
                </div>
              ))
            )}
          </div>

          <div style={css.panel}>
            <div style={css.panelTitle}>Files with Most Imports (high fan-out)</div>
            {health.top_dependent_files.length === 0 ? (
              <div style={{ color: "#475569", fontSize: "12px" }}>None detected.</div>
            ) : (
              health.top_dependent_files.map((f) => (
                <div key={f.id} style={css.row}>
                  <span style={css.rowLabel}>{f.label}</span>
                  <span style={css.badge("#f472b6")}>{f.depends_on} deps</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Top called functions + complex classes */}
        <div style={css.grid2}>
          <div style={css.panel}>
            <div style={css.panelTitle}>Most Called Functions</div>
            {health.top_called_functions.length === 0 ? (
              <div style={{ color: "#475569", fontSize: "12px" }}>None detected.</div>
            ) : (
              health.top_called_functions.map((f) => (
                <div key={f.id} style={css.row}>
                  <span style={css.rowLabel}>
                    {f.is_async ? "async " : ""}{f.label}
                  </span>
                  <span style={css.badge("#34d399")}>{f.callers} callers</span>
                </div>
              ))
            )}
          </div>

          <div style={css.panel}>
            <div style={css.panelTitle}>Largest Classes (by method count)</div>
            {health.complex_classes.length === 0 ? (
              <div style={{ color: "#475569", fontSize: "12px" }}>None detected.</div>
            ) : (
              health.complex_classes.map((c) => (
                <div key={c.id} style={css.row}>
                  <span style={css.rowLabel}>{c.label}</span>
                  <span style={css.badge("#818cf8")}>{c.method_count} methods</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* External packages */}
        {health.external_packages.length > 0 && (
          <div style={css.panel}>
            <div style={css.panelTitle}>
              External Packages ({health.summary.external_package_count})
            </div>
            <div style={css.pkgGrid}>
              {health.external_packages.map((p) => (
                <span key={p.id} style={css.pkgChip}>{p.label}</span>
              ))}
              {health.summary.external_package_count > 20 && (
                <span style={{ ...css.pkgChip, color: "#475569" }}>
                  +{health.summary.external_package_count - 20} more
                </span>
              )}
            </div>
          </div>
        )}

        {health.summary.truncated && (
          <div
            style={{
              marginTop: "20px",
              padding: "12px 16px",
              background: "rgba(251,191,36,0.07)",
              border: "1px solid rgba(251,191,36,0.2)",
              borderRadius: "8px",
              color: "#fbbf24",
              fontSize: "12px",
            }}
          >
            ⚠ Repository was truncated during analysis. Metrics reflect the first{" "}
            {health.summary.file_count.toLocaleString()} files only.
          </div>
        )}
      </div>
    </div>
  );
}
