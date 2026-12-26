import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Route,
  Workflow,
  GitFork,
  ArrowLeft,
  Code2,
  Box,
  Layers,
  ListTree,
  ArrowRightLeft,
} from "lucide-react";
import {
  getFileSymbols,
  getSourceFile,
  locateSymbolFromSource,
  resolveSymbolNavigation,
} from "../api";
import { highlightCode } from "../utils/highlight";
import { Badge, Button, Skeleton } from "./ui/Primitives";
import { useToast } from "./ui/ToastProvider";

const COBOL_EXT_RE = /\.(?:cob|cbl|cpy|pco|cobol)$/i;
const FORTRAN_EXT_RE = /\.(?:f|for|f77|f90|f95|f03|f08|pf)$/i;

function resolveViewerLanguage(path, rawLanguage) {
  const lang = String(rawLanguage || "").trim();
  if (COBOL_EXT_RE.test(path || "") || /^(?:cobol|cob|cbl|cpy|pco)$/i.test(lang)) {
    return { highlightLang: "cobol", displayLabel: "COBOL" };
  }
  if (FORTRAN_EXT_RE.test(path || "") || /^(?:fortran|f|for|f77|f90|f95|f03|f08|pf)$/i.test(lang)) {
    return { highlightLang: "fortran", displayLabel: "Fortran" };
  }
  return { highlightLang: lang, displayLabel: lang };
}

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

const SYMBOL_ICON = {
  class: Box,
  function: Code2,
  method: Code2,
  variable: Layers,
  file: FileCode2,
};

export default function SourceViewer({
  sessionId,
  path,
  initialLine,
  initialSymbolId,
  highlightRange,
  emphasizeKey,
  related,
  onOpenRelated,
  onNavigateToView,
  onSymbolLocated,
  canGoBack = false,
  onBack,
  onClose,
}) {
  const [state, setState] = useState({ status: "loading" });
  const [search, setSearch] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [selectedLine, setSelectedLine] = useState(initialLine || highlightRange?.start || null);
  const [activeRange, setActiveRange] = useState(highlightRange || null);
  const [pulseNonce, setPulseNonce] = useState(emphasizeKey || 0);
  const [fileSymbols, setFileSymbols] = useState([]);
  const [showOutline, setShowOutline] = useState(true);
  const [symbolInfo, setSymbolInfo] = useState(null);
  const [symbolLoading, setSymbolLoading] = useState(false);
  const [lineNotice, setLineNotice] = useState(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const scrollRef = useRef(null);
  const onSymbolLocatedRef = useRef(onSymbolLocated);
  const toast = useToast();
  const fileMeta = state.status === "ok" ? state.file : null;
  const focusLine = initialLine || highlightRange?.start || null;
  const highlightStart = highlightRange?.start || null;
  const highlightEnd = highlightRange?.end || null;

  useEffect(() => {
    onSymbolLocatedRef.current = onSymbolLocated;
  }, [onSymbolLocated]);

  const scrollToLine = useCallback((lineNo) => {
    if (!lineNo || !scrollRef.current) return;
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = Math.max(0, (lineNo - 8) * LINE_HEIGHT);
      }
    });
  }, []);

  // Load source file + symbol outline
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    setSearch("");
    setMatchIdx(0);
    setLineNotice(null);
    setSelectedLine(focusLine);
    setActiveRange(highlightRange || null);
    if (focusLine) {
      setPulseNonce((n) => n + 1);
    }

    getSourceFile(sessionId, path)
      .then((file) => {
        if (cancelled) return;
        const { highlightLang } = resolveViewerLanguage(path, file.language);
        setState({
          status: "ok",
          file,
          lines: highlightCode(file.content, highlightLang),
        });
        if (focusLine != null) {
          if (focusLine < 1 || focusLine > file.line_count) {
            setLineNotice(
              `Referenced line ${focusLine} is out of bounds (file has ${file.line_count} lines).`
            );
          } else {
            scrollToLine(focusLine);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setState({ status: "error", message: err.message });
      });

    getFileSymbols(sessionId, path)
      .then((res) => {
        if (!cancelled) setFileSymbols(res.symbols || []);
      })
      .catch(() => {
        if (!cancelled) setFileSymbols([]);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, path, focusLine, highlightStart, highlightEnd, scrollToLine]);

  // Resolve initial symbol context if opened from a diagram or with a line
  useEffect(() => {
    let cancelled = false;
    if (!initialSymbolId && focusLine == null) {
      locateSymbolFromSource(sessionId, path, null)
        .then((res) => {
          if (!cancelled) setSymbolInfo(res);
        })
        .catch(() => {
          if (!cancelled) setSymbolInfo(null);
        });
      return () => {
        cancelled = true;
      };
    }

    setSymbolLoading(true);
    const req = initialSymbolId
      ? resolveSymbolNavigation(sessionId, initialSymbolId)
      : locateSymbolFromSource(sessionId, path, focusLine);

    req
      .then((res) => {
        if (cancelled) return;
        setSymbolInfo(res);
        onSymbolLocatedRef.current?.(res);
        if (res?.line_warning) setLineNotice(res.line_warning);
        const s = res?.symbol;
        if (s?.line_start && !highlightStart) {
          setActiveRange({ start: s.line_start, end: s.line_end || s.line_start });
        }
      })
      .catch(() => {
        if (!cancelled) setSymbolInfo(null);
      })
      .finally(() => {
        if (!cancelled) setSymbolLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, path, initialSymbolId, focusLine, highlightStart]);

  const handleSelectLine = useCallback(
    (lineNo) => {
      setSelectedLine(lineNo);
      setLineNotice(null);
      setSymbolLoading(true);
      locateSymbolFromSource(sessionId, path, lineNo)
        .then((res) => {
          setSymbolInfo(res);
          onSymbolLocatedRef.current?.(res);
          if (res?.line_warning) setLineNotice(res.line_warning);
          const s = res?.symbol;
          if (s?.type !== "file" && s?.line_start) {
            setActiveRange({ start: s.line_start, end: s.line_end || s.line_start });
          } else {
            setActiveRange({ start: lineNo, end: lineNo });
          }
          setPulseNonce((n) => n + 1);
        })
        .catch(() => {
          setActiveRange({ start: lineNo, end: lineNo });
        })
        .finally(() => setSymbolLoading(false));
    },
    [sessionId, path, onSymbolLocated]
  );

  const handleSelectOutlineSymbol = useCallback(
    (sym) => {
      const start = sym.line_start || 1;
      const end = sym.line_end || start;
      setSelectedLine(start);
      setActiveRange({ start, end });
      setPulseNonce((n) => n + 1);
      setLineNotice(null);
      scrollToLine(start);

      setSymbolLoading(true);
      resolveSymbolNavigation(sessionId, sym.id)
        .then((res) => {
          setSymbolInfo(res);
          onSymbolLocatedRef.current?.(res);
        })
        .catch(() => {})
        .finally(() => setSymbolLoading(false));
    },
    [sessionId, scrollToLine]
  );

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

  const activeSym = symbolInfo?.symbol;
  const reps = symbolInfo?.representations || {};
  const rels = symbolInfo?.relationships || {};

  return (
    <div
      className="mo-modal-overlay fixed inset-0 z-[100] flex items-center justify-center bg-[#040D13]/75 p-3 sm:p-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="mo-modal-panel mo-glass-l4 flex h-[min(90vh,920px)] w-[min(1220px,100%)] flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-[#A9B8C2]/20 bg-[#0C1E2A]/55 px-5 py-3.5">
          {canGoBack && onBack && (
            <Button
              size="sm"
              variant="secondary"
              onClick={onBack}
              title="Return to previous location"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Button>
          )}
          <div className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#344956] bg-[#071721] text-[#FFF3E5]">
            <FileCode2 className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold text-[#FFF3E5]">
            {fileMeta?.name || path.split("/").pop()}
          </span>
          {fileMeta && (
            <Badge tone="ui">
              {resolveViewerLanguage(path, fileMeta.language).displayLabel}
            </Badge>
          )}
          {fileMeta && <Badge tone="neutral">{(state.file?.line_count ?? 0).toLocaleString()} lines</Badge>}
          {fileMeta && <Badge tone="neutral">{fmtSize(state.file.size)}</Badge>}
          {related?.isEntry && <Badge tone="amber">entry point</Badge>}
          {activeSym && activeSym.type !== "file" && (
            <Badge tone="sky">
              {activeSym.type}: {activeSym.name}
            </Badge>
          )}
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
        <div className="flex flex-wrap items-center gap-2 border-b border-[#344956] bg-[#071721]/55 px-5 py-2.5">
          {fileSymbols.length > 0 && (
            <Button
              size="sm"
              variant={showOutline ? "primary" : "secondary"}
              onClick={() => setShowOutline((v) => !v)}
              title="Toggle file symbols outline"
            >
              <ListTree className="h-3.5 w-3.5" />
              Symbols ({fileSymbols.length})
            </Button>
          )}

          <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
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

        {/* Selected Symbol Synchronization Bar */}
        {activeSym && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#344956]/75 bg-[#0C1E2A]/85 px-5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold tracking-wider text-[#8295A2] uppercase">
                Selected
              </span>
              <span className="mo-code font-bold text-[#FFF3E5]">{activeSym.name}</span>
              <Badge tone="neutral">{activeSym.type}</Badge>
              {activeSym.line_start != null && (
                <span className="mo-code text-[11px] text-[#8295A2]">
                  L{activeSym.line_start}
                  {activeSym.line_end && activeSym.line_end !== activeSym.line_start
                    ? `–${activeSym.line_end}`
                    : ""}
                </span>
              )}
              {rels.callers?.length > 0 && (
                <span className="text-[11px] text-[#A9B8C2]">
                  · {rels.callers.length} caller{rels.callers.length === 1 ? "" : "s"}
                </span>
              )}
              {rels.callees?.length > 0 && (
                <span className="text-[11px] text-[#A9B8C2]">
                  · {rels.callees.length} call{rels.callees.length === 1 ? "" : "s"}
                </span>
              )}
              {symbolLoading && <span className="text-[11px] text-[#8295A2]">Resolving…</span>}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {reps.function_map?.available && onNavigateToView && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onNavigateToView("functions", symbolInfo);
                    onClose();
                  }}
                >
                  <Workflow className="h-3.5 w-3.5" />
                  View in Function Map
                </Button>
              )}
              {reps.dependency_graph?.available && onNavigateToView && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onNavigateToView("dependencies", symbolInfo);
                    onClose();
                  }}
                >
                  <GitFork className="h-3.5 w-3.5" />
                  View in Dependency Graph
                </Button>
              )}
              {reps.workflow_explorer?.available && onNavigateToView && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onNavigateToView("workflows", symbolInfo);
                    onClose();
                  }}
                >
                  <Route className="h-3.5 w-3.5" />
                  View in Workflow Explorer
                </Button>
              )}
              {path.endsWith(".py") && onNavigateToView && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onNavigateToView("dataflow", symbolInfo);
                    onClose();
                  }}
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  Data Flow
                </Button>
              )}
              {!symbolLoading &&
                !reps.function_map?.available &&
                !reps.dependency_graph?.available &&
                !reps.workflow_explorer?.available && (
                  <span className="text-[11px] text-[#8295A2]">
                    No visualization node mapped for this line
                  </span>
                )}
            </div>
          </div>
        )}

        {lineNotice && (
          <div className="flex items-center gap-2 border-b border-amber-700/40 bg-amber-950/35 px-5 py-1.5 text-xs text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{lineNotice}</span>
          </div>
        )}

        {/* Main Body: Optional Symbol Outline + Virtualized Code Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {showOutline && fileSymbols.length > 0 && (
            <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r border-[#344956] bg-[#071721]/65 p-2.5 md:flex">
              <div className="mb-2 px-2 text-[10.5px] font-bold tracking-wider text-[#8295A2] uppercase">
                File Symbols
              </div>
              <div className="space-y-1">
                {fileSymbols.map((sym) => {
                  const Icon = SYMBOL_ICON[sym.type] || Code2;
                  const isActive = activeSym?.id === sym.id;
                  return (
                    <button
                      key={sym.id}
                      type="button"
                      onClick={() => handleSelectOutlineSymbol(sym)}
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-xs transition-colors ${
                        isActive
                          ? "bg-[#344956] text-[#FFF3E5]"
                          : "text-[#A9B8C2] hover:bg-[#263744]/80 hover:text-[#FFF3E5]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[#6EA8C7]" />
                      <span className="mo-code min-w-0 flex-1 truncate font-medium">
                        {sym.name}
                      </span>
                      {sym.line_start != null && (
                        <span className="mo-code shrink-0 text-[10px] text-[#8295A2]">
                          L{sym.line_start}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </aside>
          )}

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
                      .then((file) => {
                        const { highlightLang } = resolveViewerLanguage(path, file.language);
                        setState({
                          status: "ok",
                          file,
                          lines: highlightCode(file.content, highlightLang),
                        });
                      })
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
                    const inHighlight =
                      (activeRange &&
                        n >= activeRange.start &&
                        n <= (activeRange.end || activeRange.start)) ||
                      selectedLine === n;
                    return (
                      <div
                        key={n}
                        onClick={() => handleSelectLine(n)}
                        className="mo-code cursor-pointer text-xs"
                        style={{
                          height: LINE_HEIGHT,
                          lineHeight: `${LINE_HEIGHT}px`,
                          color: isActive
                            ? "#e8b482"
                            : inHighlight
                            ? "#6EA8C7"
                            : isMatch
                            ? "#FFF3E5"
                            : undefined,
                          fontWeight: isActive || inHighlight ? 700 : undefined,
                        }}
                      >
                        {n}
                      </div>
                    );
                  })}
                </div>

                <div
                  className="mo-code min-w-[60%] pr-6 pl-3"
                  style={{ paddingTop: start * LINE_HEIGHT }}
                >
                  {visible.map((line, i) => {
                    const lineNo = start + i;
                    const oneBased = lineNo + 1;
                    const isActive = matchLines.length && matchLines[matchIdx] === lineNo;
                    const inHighlight =
                      (activeRange &&
                        oneBased >= activeRange.start &&
                        oneBased <= (activeRange.end || activeRange.start)) ||
                      selectedLine === oneBased;
                    return (
                      <div
                        key={`${lineNo}-${inHighlight ? pulseNonce : 0}`}
                        onClick={() => handleSelectLine(oneBased)}
                        className={`cursor-pointer text-[13px] whitespace-pre text-[#FFF3E5]/90 ${
                          inHighlight ? "mo-line-emphasis" : ""
                        }`}
                        style={{
                          height: LINE_HEIGHT,
                          lineHeight: `${LINE_HEIGHT}px`,
                          background: isActive
                            ? "rgba(52, 73, 86, 0.45)"
                            : inHighlight
                            ? "rgba(110, 168, 199, 0.16)"
                            : undefined,
                          borderLeft: inHighlight ? "2px solid #6EA8C7" : "2px solid transparent",
                          paddingLeft: 8,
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
