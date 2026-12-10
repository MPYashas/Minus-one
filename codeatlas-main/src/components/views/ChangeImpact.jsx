import React, { useState, useMemo } from "react";
import { getImpact } from "../../api";

const DEPTH_COLORS = ["#38bdf8", "#818cf8", "#f472b6", "#fb923c"];
const TYPE_COLORS = {
  file:     "#38bdf8",
  class:    "#818cf8",
  function: "#22d3ee",
  variable: "#fbbf24",
  package:  "#f87171",
  unknown:  "#64748b",
};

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
    lineHeight: "1.5",
  },
  searchRow: {
    padding: "16px 28px",
    borderBottom: "1px solid #1e2d45",
    display: "flex",
    gap: "10px",
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    padding: "10px 14px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#f1f5f9",
    fontSize: "13px",
    outline: "none",
  },
  analyzeBtn: (disabled) => ({
    padding: "10px 20px",
    background: disabled ? "#1e2d45" : "linear-gradient(135deg, #38bdf8, #818cf8)",
    border: "none",
    borderRadius: "8px",
    color: disabled ? "#475569" : "#fff",
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize: "13px",
    fontWeight: "600",
    flexShrink: 0,
    transition: "all 0.15s",
  }),
  body: {
    flex: 1,
    overflowY: "auto",
    padding: "24px 28px",
  },
  sourceCard: {
    padding: "16px 20px",
    background: "#0d1526",
    border: "1px solid rgba(56,189,248,0.3)",
    borderRadius: "10px",
    marginBottom: "24px",
  },
  sourceLabel: {
    fontSize: "11px",
    fontWeight: "600",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "4px",
  },
  sourceName: {
    fontSize: "15px",
    fontWeight: "600",
    color: "#38bdf8",
    wordBreak: "break-all",
  },
  sourceType: {
    fontSize: "12px",
    color: "#475569",
    marginTop: "2px",
  },
  sectionTitle: {
    fontSize: "13px",
    fontWeight: "600",
    color: "#94a3b8",
    marginBottom: "12px",
    paddingBottom: "8px",
    borderBottom: "1px solid #1e2d45",
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
  itemCard: {
    padding: "12px 16px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    marginBottom: "8px",
  },
  itemTop: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: "4px",
    gap: "8px",
  },
  itemLabel: {
    fontSize: "13px",
    color: "#e2e8f0",
    wordBreak: "break-all",
    fontFamily: "monospace",
  },
  depthBadge: (depth) => ({
    padding: "2px 8px",
    background: (DEPTH_COLORS[depth - 1] || "#64748b") + "22",
    color: DEPTH_COLORS[depth - 1] || "#64748b",
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: "600",
    flexShrink: 0,
    whiteSpace: "nowrap",
  }),
  typeBadge: (type) => ({
    padding: "2px 8px",
    background: (TYPE_COLORS[type] || "#64748b") + "22",
    color: TYPE_COLORS[type] || "#64748b",
    borderRadius: "4px",
    fontSize: "11px",
    flexShrink: 0,
  }),
  explanation: {
    fontSize: "12px",
    color: "#64748b",
    marginTop: "4px",
    lineHeight: "1.5",
  },
  relBadge: {
    padding: "1px 6px",
    background: "#1e2d45",
    color: "#94a3b8",
    borderRadius: "4px",
    fontSize: "11px",
    marginTop: "4px",
    display: "inline-block",
  },
  emptyNote: {
    fontSize: "13px",
    color: "#475569",
    padding: "12px 0",
  },
  note: {
    marginTop: "24px",
    padding: "12px 16px",
    background: "rgba(251,191,36,0.07)",
    border: "1px solid rgba(251,191,36,0.2)",
    borderRadius: "8px",
    fontSize: "12px",
    color: "#fbbf24",
    lineHeight: "1.6",
  },
  errorBox: {
    padding: "12px 16px",
    background: "rgba(239,68,68,0.08)",
    border: "1px solid rgba(239,68,68,0.25)",
    borderRadius: "8px",
    color: "#f87171",
    fontSize: "13px",
    marginTop: "12px",
  },
  suggestions: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px",
    padding: "12px 28px",
    borderBottom: "1px solid #1e2d45",
    flexShrink: 0,
  },
  suggestionChip: (active) => ({
    padding: "5px 12px",
    background: active ? "rgba(56,189,248,0.1)" : "#0d1526",
    border: `1px solid ${active ? "rgba(56,189,248,0.3)" : "#1e2d45"}`,
    borderRadius: "20px",
    color: active ? "#38bdf8" : "#64748b",
    cursor: "pointer",
    fontSize: "12px",
    transition: "all 0.1s",
  }),
};

function ImpactSection({ title, items, emptyText }) {
  if (items.length === 0) {
    return (
      <div style={{ marginBottom: "28px" }}>
        <div style={css.sectionTitle}>{title} <span style={{ color: "#1e2d45" }}>0</span></div>
        <div style={css.emptyNote}>{emptyText}</div>
      </div>
    );
  }
  return (
    <div style={{ marginBottom: "28px" }}>
      <div style={css.sectionTitle}>
        {title}
        <span
          style={{
            padding: "1px 8px",
            background: "#1e2d45",
            borderRadius: "10px",
            fontSize: "11px",
            color: "#64748b",
          }}
        >
          {items.length}
        </span>
      </div>
      {items.map((item, i) => (
        <div key={item.id + i} style={css.itemCard}>
          <div style={css.itemTop}>
            <span style={css.itemLabel}>{item.label || item.id}</span>
            <div style={{ display: "flex", gap: "6px" }}>
              <span style={css.typeBadge(item.type)}>{item.type}</span>
              <span style={css.depthBadge(item.depth)}>depth {item.depth}</span>
            </div>
          </div>
          <span style={css.relBadge}>{item.relationship}</span>
          <div style={css.explanation}>{item.explanation}</div>
        </div>
      ))}
    </div>
  );
}

export default function ChangeImpact({ data, sessionId }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Build a list of searchable nodes for suggestions
  const allNodes = useMemo(() => {
    const nodes = [];
    for (const n of data.knowledge_graph.nodes) {
      if (n.type === "class" || n.type === "function") {
        nodes.push({ id: n.id, label: n.label, type: n.type });
      }
    }
    for (const n of data.dependency_graph.nodes) {
      if (n.type === "file") {
        nodes.push({ id: n.id, label: n.id, type: "file" });
      }
    }
    return nodes;
  }, [data]);

  const suggestions = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return allNodes
      .filter((n) => n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q))
      .slice(0, 8);
  }, [allNodes, query]);

  const analyze = async (nodeId) => {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await getImpact(sessionId, nodeId);
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={css.page}>
      <div style={css.header}>
        <div style={css.title}>⚡ Change Impact Analysis</div>
        <div style={css.subtitle}>
          Select a function, class, or file to see which parts of the codebase
          may be affected if it changes. Based on static analysis.
        </div>
      </div>

      <div style={css.searchRow}>
        <input
          style={css.searchInput}
          placeholder="Search for a function, class, or file…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) analyze(query.trim());
          }}
        />
        <button
          style={css.analyzeBtn(!query.trim() || loading)}
          disabled={!query.trim() || loading}
          onClick={() => analyze(query.trim())}
        >
          {loading ? "Analyzing…" : "Analyze"}
        </button>
      </div>

      {/* Suggestions */}
      {suggestions.length > 0 && !result && (
        <div style={css.suggestions}>
          {suggestions.map((s) => (
            <button
              key={s.id}
              style={css.suggestionChip(false)}
              onClick={() => { setQuery(s.id); analyze(s.id); }}
            >
              {s.type === "file" ? "📄 " : s.type === "class" ? "⬡ " : "ƒ "}
              {s.label}
            </button>
          ))}
        </div>
      )}

      <div style={css.body}>
        {error && <div style={css.errorBox}>{error}</div>}

        {!result && !loading && !error && (
          <div style={{ color: "#475569", fontSize: "13px", marginTop: "20px" }}>
            Search for a symbol above. You can type a full ID (e.g.{" "}
            <code style={{ color: "#64748b" }}>app.services.analyzer.analyze</code>
            ) or a file path.
          </div>
        )}

        {loading && (
          <div style={{ color: "#64748b", fontSize: "13px", marginTop: "20px" }}>
            Analyzing impact…
          </div>
        )}

        {result && (
          <>
            {/* Source node */}
            <div style={css.sourceCard}>
              <div style={css.sourceLabel}>Analyzing changes to</div>
              <div style={css.sourceName}>{result.source.label}</div>
              <div style={css.sourceType}>
                {result.source.type} · {result.source.id}
              </div>
            </div>

            <ImpactSection
              title="⬆ Affected by this change"
              items={result.affected_by_change}
              emptyText="No other code statically references this symbol."
            />

            <ImpactSection
              title="⬇ This component depends on"
              items={result.depends_on}
              emptyText="No static dependencies detected."
            />

            <div style={css.note}>
              ⚠ {result.note}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
