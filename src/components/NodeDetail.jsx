import React from "react";

const TYPE_COLORS = {
  file:      "#38bdf8",
  directory: "#34d399",
  class:     "#818cf8",
  function:  "#22d3ee",
  variable:  "#fbbf24",
  package:   "#f87171",
};

const css = {
  panel: {
    padding: "20px",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: "16px",
  },
  title: {
    fontSize: "14px",
    fontWeight: "600",
    color: "#f1f5f9",
    wordBreak: "break-all",
    flex: 1,
  },
  closeBtn: {
    background: "none",
    border: "none",
    color: "#64748b",
    cursor: "pointer",
    fontSize: "18px",
    padding: "0 0 0 8px",
    lineHeight: 1,
    flexShrink: 0,
  },
  typeBadge: (type) => ({
    display: "inline-block",
    padding: "3px 10px",
    background: (TYPE_COLORS[type] || "#64748b") + "22",
    color: TYPE_COLORS[type] || "#64748b",
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "16px",
  }),
  section: {
    marginBottom: "16px",
  },
  sectionLabel: {
    fontSize: "11px",
    fontWeight: "600",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    marginBottom: "6px",
  },
  valueText: {
    fontSize: "12px",
    color: "#94a3b8",
    wordBreak: "break-all",
    fontFamily: "monospace",
  },
  chip: {
    display: "inline-block",
    padding: "2px 8px",
    background: "#1e2d45",
    color: "#94a3b8",
    borderRadius: "4px",
    fontSize: "11px",
    margin: "2px 2px 2px 0",
    fontFamily: "monospace",
  },
  idBox: {
    padding: "8px 10px",
    background: "#080d16",
    border: "1px solid #1e2d45",
    borderRadius: "6px",
    fontSize: "11px",
    color: "#64748b",
    fontFamily: "monospace",
    wordBreak: "break-all",
  },
  divider: {
    height: "1px",
    background: "#1e2d45",
    margin: "16px 0",
  },
};

function MetaRow({ label, children }) {
  return (
    <div style={css.section}>
      <div style={css.sectionLabel}>{label}</div>
      {children}
    </div>
  );
}

export default function NodeDetail({ node, onClose }) {
  if (!node) return null;
  const m = node.metadata || {};

  return (
    <div style={css.panel}>
      <div style={css.header}>
        <div style={css.title}>{node.label}</div>
        <button style={css.closeBtn} onClick={onClose}>×</button>
      </div>

      <div style={css.typeBadge(node.type)}>{node.type}</div>

      {node.type !== "file" && node.type !== "directory" && (
        <MetaRow label="ID">
          <div style={css.idBox}>{node.id}</div>
        </MetaRow>
      )}

      {/* File / directory */}
      {(node.type === "file" || node.type === "directory") && (
        <MetaRow label="Path">
          <div style={css.idBox}>{node.id}</div>
        </MetaRow>
      )}

      {m.layer && (
        <MetaRow label="Architectural Layer">
          <span style={css.valueText}>{m.layer}</span>
        </MetaRow>
      )}

      {m.module && (
        <MetaRow label="Module">
          <span style={{ ...css.valueText }}>{m.module}</span>
        </MetaRow>
      )}

      {m.is_entry_point && (
        <MetaRow label="Role">
          <span style={{ color: "#fbbf24", fontSize: "12px", fontWeight: "600" }}>
            Entry Point
          </span>
        </MetaRow>
      )}

      {/* Class metadata */}
      {node.type === "class" && (
        <>
          {m.bases?.length > 0 && (
            <MetaRow label="Extends">
              {m.bases.map((b) => <span key={b} style={css.chip}>{b}</span>)}
            </MetaRow>
          )}
          {m.methods?.length > 0 && (
            <MetaRow label={`Methods (${m.methods.length})`}>
              {m.methods.slice(0, 20).map((mth) => (
                <span key={mth} style={css.chip}>{mth}</span>
              ))}
              {m.methods.length > 20 && (
                <span style={{ ...css.chip, color: "#475569" }}>
                  +{m.methods.length - 20} more
                </span>
              )}
            </MetaRow>
          )}
          {m.decorators?.filter(Boolean).length > 0 && (
            <MetaRow label="Decorators">
              {m.decorators.filter(Boolean).map((d) => (
                <span key={d} style={css.chip}>@{d}</span>
              ))}
            </MetaRow>
          )}
        </>
      )}

      {/* Function metadata */}
      {node.type === "function" && (
        <>
          {m.is_async && (
            <MetaRow label="Modifier">
              <span style={{ color: "#38bdf8", fontSize: "12px", fontWeight: "600" }}>async</span>
            </MetaRow>
          )}
          {m.params?.length > 0 && (
            <MetaRow label={`Parameters (${m.params.length})`}>
              {m.params.map((p) => <span key={p} style={css.chip}>{p}</span>)}
            </MetaRow>
          )}
          {m.decorators?.filter(Boolean).length > 0 && (
            <MetaRow label="Decorators">
              {m.decorators.filter(Boolean).map((d) => (
                <span key={d} style={css.chip}>@{d}</span>
              ))}
            </MetaRow>
          )}
        </>
      )}

      {/* Directory metadata */}
      {node.type === "directory" && m.file_count !== undefined && (
        <MetaRow label="File Count">
          <span style={css.valueText}>{m.file_count}</span>
        </MetaRow>
      )}

      {/* External package */}
      {node.type === "package" && (
        <MetaRow label="Origin">
          <span style={{ color: "#f87171", fontSize: "12px" }}>External package</span>
        </MetaRow>
      )}
    </div>
  );
}
