import React, { useEffect, useMemo, useRef, useState } from "react";
import { getSourceFile } from "../api";
import { highlightCode } from "../utils/highlight";

const LINE_HEIGHT = 21;
const OVERSCAN = 12;

const css = {
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(4, 9, 18, 0.78)",
    zIndex: 100,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "24px",
  },
  panel: {
    width: "min(1100px, 100%)",
    height: "min(88vh, 900px)",
    background: "#0d1526",
    border: "1px solid #2a3f63",
    borderRadius: "14px",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    boxShadow: "0 24px 80px rgba(0,0,0,0.6)",
  },
  header: {
    padding: "14px 20px",
    borderBottom: "1px solid #1e2d45",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    flexWrap: "wrap",
    flexShrink: 0,
  },
  fileName: {
    fontSize: "15px",
    fontWeight: "700",
    color: "#f1f5f9",
  },
  filePath: {
    fontSize: "12px",
    color: "#64748b",
    fontFamily: "monospace",
    wordBreak: "break-all",
    width: "100%",
  },
  badge: (color) => ({
    padding: "2px 10px",
    background: color + "22",
    color,
    borderRadius: "12px",
    fontSize: "11px",
    fontWeight: "600",
    whiteSpace: "nowrap",
  }),
  closeBtn: {
    marginLeft: "auto",
    background: "transparent",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#94a3b8",
    cursor: "pointer",
    fontSize: "14px",
    padding: "6px 12px",
  },
  toolbar: {
    padding: "10px 20px",
    borderBottom: "1px solid #1e2d45",
    display: "flex",
    gap: "10px",
    alignItems: "center",
    flexWrap: "wrap",
    flexShrink: 0,
  },
  searchBox: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    flex: 1,
    minWidth: "220px",
  },
  input: {
    flex: 1,
    padding: "6px 12px",
    background: "#0a1220",
    border: "1px solid #1e2d45",
    borderRadius: "7px",
    color: "#e2e8f0",
    fontSize: "12.5px",
    outline: "none",
  },
  btn: (primary) => ({
    padding: "6px 12px",
    background: primary ? "rgba(56,189,248,0.12)" : "transparent",
    border: primary ? "1px solid rgba(56,189,248,0.35)" : "1px solid #1e2d45",
    borderRadius: "7px",
    color: primary ? "#38bdf8" : "#94a3b8",
    cursor: "pointer",
    fontSize: "12px",
    whiteSpace: "nowrap",
  }),
  matchInfo: {
    fontSize: "12px",
    color: "#64748b",
    whiteSpace: "nowrap",
  },
  codeWrap: {
    flex: 1,
    overflow: "auto",
    background: "#0a1120",
    position: "relative",
  },
  codeInner: {
    display: "flex",
    position: "relative",
  },
  gutter: (count) => ({
    position: "sticky",
    left: 0,
    background: "#0a1120",
    color: "#3f5170",
    textAlign: "right",
    paddingRight: "14px",
    paddingLeft: "14px",
    userSelect: "none",
    borderRight: "1px solid #1a2740",
    flexShrink: 0,
    minWidth: `${Math.max(3, String(count).length)}ch`,
  }),
  gutterCell: {
    height: LINE_HEIGHT + "px",
    lineHeight: LINE_HEIGHT + "px",
    fontSize: "12px",
    fontFamily: "Consolas, monospace",
  },
  codeCol: {
    padding: "0 24px 0 18px",
    minWidth: "60%",
  },
  line: {
    height: LINE_HEIGHT + "px",
    lineHeight: LINE_HEIGHT + "px",
    fontSize: "13px",
    whiteSpace: "pre",
    color: "#cdd6e4",
  },
  loading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: "14px",
    color: "#64748b",
    fontSize: "14px",
  },
  error: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: "14px",
    color: "#f87171",
    fontSize: "14px",
    padding: "40px",
    textAlign: "center",
  },
  related: {
    padding: "8px 20px",
    borderTop: "1px solid #1e2d45",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
    fontSize: "12px",
    color: "#64748b",
    flexShrink: 0,
  },
  relatedBtn: {
    background: "transparent",
    border: "1px solid #1e2d45",
    borderRadius: "6px",
    color: "#94a3b8",
    cursor: "pointer",
    fontSize: "11.5px",
    padding: "4px 10px",
    maxWidth: "220px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  relatedBtnActive: {
    borderColor: "rgba(56,189,248,0.4)",
    color: "#38bdf8",
  },
};

function Spinner() {
  return (
    <div style={{
      width: "34px", height: "34px",
      border: "3px solid #1e2d45", borderTopColor: "#38bdf8",
      borderRadius: "50%", animation: "spin2 0.9s linear infinite",
    }} />
  );
}

// Renders a single line, highlighting search matches
function CodeLine({ line, search, active }) {
  if (!search) return <span>{line.map((t, i) => t.cls ? <span key={i} className={`tok-${t.cls}`}>{t.text}</span> : <span key={i}>{t.text}</span>)}</span>;

  const full = line.map((t) => t.text).join("");
  const lower = full.toLowerCase();
  const target = search.toLowerCase();
  const parts = [];
  let i = 0;
  while (i < full.length) {
    const idx = lower.indexOf(target, i);
    if (idx === -1) { parts.push({ text: full.slice(i), hit: false }); break; }
    if (idx > i) parts.push({ text: full.slice(i, idx), hit: false });
    parts.push({ text: full.substr(idx, target.length), hit: true });
    i = idx + target.length;
  }
  return (
    <>
      {parts.map((p, i) =>
        p.hit
          ? <mark key={i} className={active ? "mo-search-active" : "mo-search-hit"} style={{ color: "#fde68a", background: "none", padding: 0 }}>{p.text}</mark>
          : <span key={i}>{p.text}</span>
      )}
    </>
  );
}

export default function SourceViewer({ sessionId, path, initialLine, related, onOpenRelated, onClose }) {
  const [state, setState] = useState({ status: "loading" });
  const [search, setSearch] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const scrollRef = useRef(null);
  const fileMeta = state.status === "ok" ? state.file : null;

  useEffect(() => {
    setState({ status: "loading" });
    setSearch("");
    setMatchIdx(0);
    getSourceFile(sessionId, path)
      .then((file) => {
        setState({ status: "ok", file, lines: highlightCode(file.content, file.language) });
        if (initialLine && scrollRef.current) {
          requestAnimationFrame(() => {
            if (scrollRef.current) {
              scrollRef.current.scrollTop = Math.max(0, (initialLine - 8) * LINE_HEIGHT);
            }
          });
        }
      })
      .catch((err) => setState({ status: "error", message: err.message }));
  }, [sessionId, path, initialLine]);

  const matchLines = useMemo(() => {
    if (!search || state.status !== "ok") return [];
    const lower = search.toLowerCase();
    const lines = [];
    state.file.content.split("\n").forEach((l, i) => {
      if (l.toLowerCase().includes(lower)) lines.push(i);
    });
    return lines;
  }, [search, state]);

  useEffect(() => { setMatchIdx(0); }, [search, path]);

  const jumpTo = (lineIdx) => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = Math.max(0, (lineIdx - 6) * LINE_HEIGHT);
    }
  };

  const nextMatch = () => {
    if (matchLines.length === 0) return;
    const next = (matchIdx + 1) % matchLines.length;
    setMatchIdx(next);
    jumpTo(matchLines[next]);
  };

  const prevMatch = () => {
    if (matchLines.length === 0) return;
    const next = (matchIdx - 1 + matchLines.length) % matchLines.length;
    setMatchIdx(next);
    jumpTo(matchLines[next]);
  };

  const copyCode = async () => {
    if (state.status !== "ok") return;
    try {
      await navigator.clipboard.writeText(state.file.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard unavailable */ }
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const total = state.status === "ok" ? state.lines.length : 0;
  const start = Math.max(0, Math.floor(scrollTop / LINE_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((scrollTop + viewH) / LINE_HEIGHT) + OVERSCAN);
  const visible = state.status === "ok" ? state.lines.slice(start, end) : [];

  const fmtSize = (bytes) => {
    if (bytes == null) return "–";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  };

  return (
    <div className="mo-modal-overlay" style={css.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mo-modal-panel" style={css.panel}>
        {/* Header */}
        <div style={css.header}>
          <span style={css.fileName}>{fileMeta?.name || path.split("/").pop()}</span>
          {fileMeta && <span style={css.badge("#38bdf8")}>{fileMeta.language}</span>}
          {fileMeta && <span style={css.badge("#475569")}>{state.file.line_count.toLocaleString()} lines</span>}
          {fileMeta && <span style={css.badge("#475569")}>{fmtSize(state.file.size)}</span>}
          {related?.isEntry && <span style={css.badge("#fbbf24")}>entry point</span>}
          <button style={css.closeBtn} onClick={onClose} title="Close (Esc)">✕ Close</button>
          <div style={css.filePath}>{path}</div>
        </div>

        {/* Toolbar */}
        <div style={css.toolbar}>
          <div style={css.searchBox}>
            <input
              className="mo-input"
              style={css.input}
              placeholder="Search in file…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.shiftKey ? prevMatch() : nextMatch(); } }}
            />
            {search && (
              <>
                <span style={css.matchInfo}>
                  {matchLines.length ? `${matchIdx + 1} / ${matchLines.length}` : "no matches"}
                </span>
                <button style={css.btn(false)} onClick={prevMatch} title="Previous match (Shift+Enter)">↑</button>
                <button style={css.btn(false)} onClick={nextMatch} title="Next match (Enter)">↓</button>
                <button style={css.btn(false)} onClick={() => matchLines.length && jumpTo(matchLines[0])}>↻</button>
              </>
            )}
          </div>
          <button style={css.btn(state.status === "ok")} onClick={copyCode} disabled={state.status !== "ok"}>
            {copied ? "✓ Copied" : "⧉ Copy code"}
          </button>
        </div>

        {/* Body */}
        <div
          ref={scrollRef}
          style={css.codeWrap}
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop);
            setViewH(e.currentTarget.clientHeight);
          }}
        >
          {state.status === "loading" && (
            <div style={css.loading}><Spinner /> Loading source…</div>
          )}
          {state.status === "error" && (
            <div style={css.error}>
              <span style={{ fontSize: "28px" }}>⚠</span>
              <div>{state.message || "Failed to load source file."}</div>
              <button style={css.btn(true)} onClick={() => {
                setState({ status: "loading" });
                getSourceFile(sessionId, path)
                  .then((file) => setState({ status: "ok", file, lines: highlightCode(file.content, file.language) }))
                  .catch((err) => setState({ status: "error", message: err.message }));
              }}>Retry</button>
              <div style={{ fontSize: "12px", color: "#475569" }}>
                The session may have expired, or this file type is not retained for viewing.
              </div>
            </div>
          )}
          {state.status === "ok" && (
            <div style={css.codeInner}>
              <div style={css.gutter(total)}>
                {visible.map((_, i) => {
                  const n = start + i + 1;
                  const isMatch = matchLines.includes(start + i);
                  const isActive = matchLines.length && matchLines[matchIdx] === start + i;
                  return (
                    <div key={n} style={{
                      ...css.gutterCell,
                      color: isActive ? "#fb923c" : isMatch ? "#fbbf24" : undefined,
                      fontWeight: isActive ? 700 : undefined,
                      cursor: "pointer",
                    }}>{n}</div>
                  );
                })}
              </div>
              <div className="mo-code" style={css.codeCol}>
                {visible.map((line, i) => {
                  const lineNo = start + i;
                  const isActive = matchLines.length && matchLines[matchIdx] === lineNo;
                  return (
                    <div key={lineNo} style={{
                      ...css.line,
                      background: isActive ? "rgba(251,146,60,0.10)" : undefined,
                    }}>
                      <CodeLine line={line} search={search} active={isActive} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Related files */}
        {related?.list?.length > 0 && (
          <div style={css.related}>
            <span>Also in <code style={{ color: "#94a3b8" }}>{related.list[0].dir || "root"}</code>:</span>
            {related.list.slice(0, 12).map((f) => (
              <button
                key={f.path}
                title={f.path}
                style={{
                  ...css.relatedBtn,
                  ...(f.path === path ? css.relatedBtnActive : {}),
                }}
                onClick={() => onOpenRelated?.(f.path)}
              >
                {f.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
