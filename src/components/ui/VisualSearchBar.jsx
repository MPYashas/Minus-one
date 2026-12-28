import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  Search,
  X,
  Box,
  Code2,
  FileCode2,
  Package,
  GitFork,
  Layers,
  Route,
  ArrowRightLeft,
  Sparkles,
  Variable,
  Play,
} from "lucide-react";
import { useMotion } from "../../utils/motionSystem";
import {
  SEARCH_MODE_CONFIG,
  searchModeEntities,
  splitHighlightSegments,
} from "../../utils/visualSearch";

const KIND_META = {
  class: { icon: Box, color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/12 border-[#3B82F6]/25" },
  function: { icon: Code2, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  variable: { icon: Variable, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
  file: { icon: FileCode2, color: "text-[#CBD5E1]", bg: "bg-[#CBD5E1]/10 border-[#CBD5E1]/20" },
  package: { icon: Package, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
  import: { icon: GitFork, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  module: { icon: Layers, color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/12 border-[#3B82F6]/25" },
  module_group: { icon: Layers, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  application: { icon: Sparkles, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  layer: { icon: Layers, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  component: { icon: Box, color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/12 border-[#3B82F6]/25" },
  entry_point: { icon: Play, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
  workflow: { icon: Route, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  step: { icon: Route, color: "text-[#CBD5E1]", bg: "bg-[#CBD5E1]/10 border-[#CBD5E1]/20" },
  call: { icon: Code2, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  condition: { icon: GitFork, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
  loop: { icon: Route, color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/12 border-[#3B82F6]/25" },
  error: { icon: Route, color: "text-[#F87171]", bg: "bg-[#F87171]/12 border-[#F87171]/25" },
  source: { icon: ArrowRightLeft, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  parameter: { icon: ArrowRightLeft, color: "text-[#2EA09E]", bg: "bg-[#2EA09E]/12 border-[#2EA09E]/25" },
  transform: { icon: Sparkles, color: "text-[#3B82F6]", bg: "bg-[#3B82F6]/12 border-[#3B82F6]/25" },
  destination: { icon: ArrowRightLeft, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
  return: { icon: ArrowRightLeft, color: "text-[#F59E0B]", bg: "bg-[#F59E0B]/12 border-[#F59E0B]/25" },
};

function HighlightedText({ text, query }) {
  const segments = useMemo(() => splitHighlightSegments(text, query), [text, query]);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark
            key={i}
            className="rounded-[2px] bg-[#2EA09E]/25 px-0.5 text-[#E6EDF3]"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}

export default function VisualSearchBar({
  mode,
  searchIndex = [],
  onSelectResult,
  statusMessage = null,
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const wrapRef = useRef(null);
  const barRef = useRef(null);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const firstRenderRef = useRef(true);

  const { prefersReducedMotion, intensity, getDuration } = useMotion("visual_live_search");
  const modeCfg = SEARCH_MODE_CONFIG[mode] || SEARCH_MODE_CONFIG.knowledge;

  // Short debounce (90ms) to keep typing responsive while avoiding redundant filtering
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Reset active index when query or mode changes
  useEffect(() => {
    setActiveIdx(0);
  }, [debouncedQuery, mode]);

  const results = useMemo(() => {
    if (!debouncedQuery.trim()) return [];
    return searchModeEntities(searchIndex, debouncedQuery, mode, 10);
  }, [searchIndex, debouncedQuery, mode]);

  const openSearch = useCallback(() => {
    setExpanded(true);
    if (query.trim()) setDropdownOpen(true);
  }, [query]);

  const collapseSearch = useCallback((restoreFocus = false) => {
    setDropdownOpen(false);
    setExpanded(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  // Horizontal expand/collapse animation on the same toolbar control
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const targetWidth = expanded
      ? typeof window !== "undefined" && window.innerWidth < 640
        ? Math.min(220, Math.max(170, window.innerWidth - 140))
        : 280
      : 32;

    if (firstRenderRef.current || prefersReducedMotion || intensity === "minimal") {
      firstRenderRef.current = false;
      gsap.set(bar, { width: targetWidth });
      if (expanded) {
        window.requestAnimationFrame(() => inputRef.current?.focus());
      }
      return;
    }

    const dur = Math.max(0.16, Math.min(0.24, getDuration(200) / 1000));
    const tween = gsap.to(bar, {
      width: targetWidth,
      duration: dur,
      ease: "power2.out",
      onComplete: () => {
        if (expanded) inputRef.current?.focus();
      },
    });
    return () => tween.kill();
  }, [expanded, prefersReducedMotion, intensity, getDuration]);

  // Outside click: collapse only when no active query is being preserved; otherwise just close dropdown
  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (!wrapRef.current || wrapRef.current.contains(e.target)) return;
      setDropdownOpen(false);
      if (!query.trim()) {
        setExpanded(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [query]);

  // Keyboard shortcut `/` when not focused in another input
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = document.activeElement?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") return;
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openSearch]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (!dropdownOpen || !listRef.current) return;
    const activeEl = listRef.current.children[activeIdx];
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIdx, dropdownOpen]);

  const handleSelect = useCallback(
    (item) => {
      if (!item) return;
      setDropdownOpen(false);
      onSelectResult?.(item, mode);
    },
    [onSelectResult, mode]
  );

  const showPanel = expanded && dropdownOpen && (query.trim().length > 0 || Boolean(statusMessage));

  return (
    <div ref={wrapRef} className="relative" data-testid="visual-search-root">
      <div
        ref={barRef}
        style={{ width: 32 }}
        className={`flex h-8 items-center overflow-hidden rounded-[9px] border transition-colors duration-150 ${
          expanded
            ? "border-[#2EA09E]/75 bg-[#0B0F14] shadow-sm"
            : "border-[#232D3A] bg-[#0B0F14]/80 hover:border-[#2EA09E] hover:bg-[#171E27]"
        }`}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            if (!expanded) {
              openSearch();
            } else {
              inputRef.current?.focus();
              if (query.trim()) setDropdownOpen(true);
            }
          }}
          aria-expanded={expanded}
          aria-label={expanded ? `Focus ${modeCfg.label} search` : `Search ${modeCfg.label}`}
          title={`Search ${modeCfg.label} (/)`}
          data-testid="visual-search-trigger"
          className="flex h-8 w-[30px] shrink-0 cursor-pointer items-center justify-center text-[#8B949E] transition-colors hover:text-[#E6EDF3] focus-visible:outline-none"
        >
          <Search className={`h-3.5 w-3.5 ${expanded ? "text-[#2EA09E]" : ""}`} />
        </button>

        <input
          ref={inputRef}
          type="text"
          tabIndex={expanded ? 0 : -1}
          value={query}
          onFocus={() => {
            if (query.trim()) setDropdownOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setDropdownOpen(next.trim().length > 0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!dropdownOpen && query.trim()) setDropdownOpen(true);
              setActiveIdx((i) => (results.length ? Math.min(results.length - 1, i + 1) : 0));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              if (results[activeIdx]) {
                e.preventDefault();
                handleSelect(results[activeIdx]);
              }
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (dropdownOpen) {
                setDropdownOpen(false);
              } else {
                collapseSearch(true);
              }
            }
          }}
          placeholder={modeCfg.placeholder}
          aria-label={modeCfg.placeholder}
          data-testid="visual-search-input"
          className={`min-w-0 flex-1 bg-transparent pr-1 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:outline-none ${
            expanded ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        />

        {expanded && (
          <button
            type="button"
            onClick={() => {
              if (query) {
                setQuery("");
                setDebouncedQuery("");
                setDropdownOpen(false);
                inputRef.current?.focus();
              } else {
                collapseSearch(true);
              }
            }}
            aria-label={query ? "Clear search" : "Collapse search"}
            data-testid="visual-search-clear"
            className="mr-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {showPanel && (
        <div
          role="listbox"
          aria-label={`${modeCfg.label} search results`}
          data-testid="visual-search-results"
          className="mo-glass-l4 fixed inset-x-3 top-28 z-50 overflow-hidden rounded-[12px] border border-[#232D3A] bg-[#11161D]/98 p-1.5 shadow-2xl sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-1.5 sm:w-[376px]"
        >
          {statusMessage && (
            <div className="mb-1 rounded-[8px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FCD34D]">
              {statusMessage}
            </div>
          )}

          {query.trim().length > 0 && (
            <>
              <div ref={listRef} className="max-h-72 space-y-0.5 overflow-y-auto">
                {results.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-[#6E7681]">
                    {modeCfg.emptyHint}
                  </div>
                ) : (
                  results.map((item, idx) => {
                    const meta = KIND_META[item.kind] || KIND_META.function;
                    const Icon = meta.icon;
                    const isSelected = idx === activeIdx;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelect(item);
                        }}
                        onClick={(e) => {
                          if (e.detail === 0) handleSelect(item);
                        }}
                        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] border px-2.5 py-1.5 text-left transition-colors ${
                          isSelected
                            ? "border-[#2EA09E]/35 bg-[#171E27]"
                            : "border-transparent hover:bg-[#171E27]/70"
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${meta.color}`} />
                        <div className="min-w-0 flex-1">
                          <div className="mo-code truncate text-xs font-semibold text-[#E6EDF3]">
                            <HighlightedText text={item.label} query={debouncedQuery || query} />
                          </div>
                          {item.context && (
                            <div className="mo-code truncate text-[10.5px] text-[#6E7681]">
                              <HighlightedText text={item.context} query={debouncedQuery || query} />
                            </div>
                          )}
                        </div>
                        <span
                          className={`shrink-0 rounded-[5px] border px-1.5 py-0.5 text-[10px] font-medium ${meta.bg} ${meta.color}`}
                        >
                          {item.typeLabel}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-1 flex items-center justify-between border-t border-[#1C242E] px-2 pt-1 text-[10px] text-[#6E7681]">
                <span>{modeCfg.label}</span>
                <span>↑↓ navigate · Enter focus · Esc close</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
