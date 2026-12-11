import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  Search,
  ChevronUp,
  ChevronDown,
  RotateCcw,
  Copy,
  Check,
  AlertTriangle,
  FileCode2,
} from "lucide-react";
import { getSourceFile } from "../api";
import { highlightCode } from "../utils/highlight";
import { Badge, Button, Skeleton } from "./ui/Primitives";
import { useToast } from "./ui/ToastProvider";

const LINE_HEIGHT = 22;
const OVERSCAN = 12;

function CodeLine({ line, search, active }) {
  if (!search) {
    return (
      <span>
        {line.map((t, i) =>
          t.cls ? (
            <span key={i} className={`tok-${t.cls}`}>
              {t.text}
            </span>
          ) : (
            <span key={i}>{t.text}</span>
          )
        )}
      </span>
    );
  }

  const full = line.map((t) => t.text).join("");
  const lower = full.toLowerCase();
  const target = search.toLowerCase();
  const parts = [];
  let i = 0;
  while (i < full.length) {
    const idx = lower.indexOf(target, i);
    if (idx === -1) {
      parts.push({ text: full.slice(i), hit: false });
      break;
    }
    if (idx > i) parts.push({ text: full.slice(i, idx), hit: false });
    parts.push({ text: full.substr(idx, target.length), hit: true });
    i = idx + target.length;
  }
  return (
    <>
      {parts.map((p, idx) =>
        p.hit ? (
          <mark
            key={idx}
            className={active ? "mo-search-active" : "mo-search-hit"}
            style={{ color: "#FFF3E5", padding: 0 }}
          >
            {p.text}
          </mark>
        ) : (
          <span key={idx}>{p.text}</span>
        )
      )}
    </>
  );
}

export default function SourceViewer({
  sessionId,
  path,
  initialLine,
  related,
  onOpenRelated,
  onClose,
}) {
  const [state, setState] = useState({ status: "loading" });
  const [search, setSearch] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const scrollRef = useRef(null);
  const toast = useToast();
  const fileMeta = state.status === "ok" ? state.file : null;

  useEffect(() => {
    setState({ status: "loading" });
    setSearch("");
    setMatchIdx(0);
    getSourceFile(sessionId, path)
      .then((file) => {
        setState({
          status: "ok",
          file,
          lines: highlightCode(file.content, file.language),
        });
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

  useEffect(() => {
    setMatchIdx(0);
  }, [search, path]);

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
      toast.success("Source code copied to clipboard");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Unable to access clipboard");
    }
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
    <div
      className="mo-modal-overlay fixed inset-0 z-[100] flex items-center justify-center bg-[#040D13]/82 p-3 sm:p-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="mo-modal-panel flex h-[min(88vh,900px)] w-[min(1120px,100%)] flex-col overflow-hidden rounded-[12px] border border-[#344956] bg-[#0C1E2A] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-[#344956] bg-[#0C1E2A] px-5 py-3.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#344956] bg-[#071721] text-[#FFF3E5]">
            <FileCode2 className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold text-[#FFF3E5]">
            {fileMeta?.name || path.split("/").pop()}
          </span>
          {fileMeta && <Badge tone="ui">{fileMeta.language}</Badge>}
          {fileMeta && <Badge tone="neutral">{state.file.line_count.toLocaleString()} lines</Badge>}
          {fileMeta && <Badge tone="neutral">{fmtSize(state.file.size)}</Badge>}
          {related?.isEntry && <Badge tone="amber">entry point</Badge>}
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto"
            onClick={onClose}
            title="Close (Esc)"
          >
            <X className="h-3.5 w-3.5" />
            Close
          </Button>
          <div className="mo-code w-full text-xs break-all text-[#8295A2]">{path}</div>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-[#344956] bg-[#071721]/55 px-5 py-2.5">
          <div className="flex min-w-[220px] flex-1 items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8295A2]" />
              <input
                className="w-full rounded-[10px] border border-[#344956] bg-[#071721] py-1.5 pr-3 pl-8 text-xs text-[#FFF3E5] placeholder:text-[#8295A2] focus:border-[#A9B8C2]/60 focus:outline-none"
                placeholder="Search in file…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.shiftKey ? prevMatch() : nextMatch();
                  }
                }}
              />
            </div>
            {search && (
              <>
                <span className="px-1.5 text-xs font-medium whitespace-nowrap text-[#A9B8C2]">
                  {matchLines.length ? `${matchIdx + 1} / ${matchLines.length}` : "no matches"}
                </span>
                <Button size="sm" variant="secondary" onClick={prevMatch} title="Previous match">
                  <ChevronUp className="h-3.5 w-3.5" />
                </Button>
                <Button size="sm" variant="secondary" onClick={nextMatch} title="Next match">
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => matchLines.length && jumpTo(matchLines[0])}
                  title="Jump to first match"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>
          <Button
            size="sm"
            variant="primary"
            onClick={copyCode}
            disabled={state.status !== "ok"}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy code"}
          </Button>
        </div>

        {/* Code Body */}
        <div
          ref={scrollRef}
          className="relative flex-1 overflow-auto bg-[#071721]"
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop);
            setViewH(e.currentTarget.clientHeight);
          }}
        >
          {state.status === "loading" && (
            <div className="space-y-2.5 p-6">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          )}

          {state.status === "error" && (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center text-[#FFF3E5]">
              <AlertTriangle className="h-8 w-8 text-amber-300" />
              <div className="text-sm font-medium">
                {state.message || "Failed to load source file."}
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setState({ status: "loading" });
                  getSourceFile(sessionId, path)
                    .then((file) =>
                      setState({
                        status: "ok",
                        file,
                        lines: highlightCode(file.content, file.language),
                      })
                    )
                    .catch((err) => setState({ status: "error", message: err.message }));
                }}
              >
                Retry
              </Button>
              <div className="text-xs text-[#8295A2]">
                The session may have expired, or this file type is not retained for viewing.
              </div>
            </div>
          )}

          {state.status === "ok" && (
            <div className="relative flex" style={{ minHeight: total * LINE_HEIGHT }}>
              <div
                className="sticky left-0 shrink-0 border-r border-[#344956]/55 bg-[#071721] px-3.5 text-right text-[#8295A2]/55 select-none"
                style={{
                  minWidth: `${Math.max(3, String(total).length)}ch`,
                  paddingTop: start * LINE_HEIGHT,
                }}
              >
                {visible.map((_, i) => {
                  const n = start + i + 1;
                  const isMatch = matchLines.includes(start + i);
                  const isActive = matchLines.length && matchLines[matchIdx] === start + i;
                  return (
                    <div
                      key={n}
                      className="mo-code text-xs"
                      style={{
                        height: LINE_HEIGHT,
                        lineHeight: `${LINE_HEIGHT}px`,
                        color: isActive ? "#e8b482" : isMatch ? "#FFF3E5" : undefined,
                        fontWeight: isActive ? 700 : undefined,
                      }}
                    >
                      {n}
                    </div>
                  );
                })}
              </div>

              <div
                className="mo-code min-w-[60%] pr-6 pl-5"
                style={{ paddingTop: start * LINE_HEIGHT }}
              >
                {visible.map((line, i) => {
                  const lineNo = start + i;
                  const isActive = matchLines.length && matchLines[matchIdx] === lineNo;
                  return (
                    <div
                      key={lineNo}
                      className="text-[13px] whitespace-pre text-[#FFF3E5]/90"
                      style={{
                        height: LINE_HEIGHT,
                        lineHeight: `${LINE_HEIGHT}px`,
                        background: isActive ? "rgba(52, 73, 86, 0.35)" : undefined,
                      }}
                    >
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
          <div className="flex flex-wrap items-center gap-2 border-t border-[#344956] bg-[#0C1E2A] px-5 py-2.5 text-xs text-[#A9B8C2]">
            <span>
              Also in{" "}
              <code className="mo-code font-semibold text-[#FFF3E5]">
                {related.list[0].dir || "root"}
              </code>
              :
            </span>
            {related.list.slice(0, 12).map((f) => {
              const active = f.path === path;
              return (
                <button
                  key={f.path}
                  type="button"
                  title={f.path}
                  onClick={() => onOpenRelated?.(f.path)}
                  className={`max-w-[200px] cursor-pointer truncate rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "border-[#496373] bg-[#344956] text-[#FFF3E5]"
                      : "border-[#344956] bg-[#071721] text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                  }`}
                >
                  {f.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
