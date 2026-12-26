import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, X, ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { getHelpEntry } from "../../data/helpRegistry";

const LEVEL_BADGE = {
  feature: { label: "Feature", cls: "border-cyan-400/35 bg-cyan-950/50 text-cyan-200" },
  metric: { label: "Metric", cls: "border-teal-400/35 bg-teal-950/50 text-teal-200" },
  interaction: { label: "Control", cls: "border-sky-400/35 bg-[#171E27] text-[#E6EDF3]" },
};

export function ContextualHelp({ entry, anchorEl, open, onClose }) {
  const popoverRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  useEffect(() => {
    if (!open) setExpanded(false);
  }, [open, entry?.id]);

  const updatePosition = useCallback(() => {
    if (!open || !anchorEl || !popoverRef.current) return;
    const rect = anchorEl.getBoundingClientRect();
    const popRect = popoverRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 8;

    const popW = Math.min(360, vw - margin * 2);
    const popH = popRect.height || 260;

    let left = rect.left + rect.width / 2 - popW / 2;
    left = Math.max(margin, Math.min(vw - popW - margin, left));

    let top = rect.bottom + gap;
    if (top + popH > vh - margin && rect.top - gap - popH >= margin) {
      top = rect.top - gap - popH;
    } else if (top + popH > vh - margin) {
      top = Math.max(margin, vh - popH - margin);
    }

    setCoords({ top, left, width: popW, ready: true });
  }, [open, anchorEl]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, expanded, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchorEl?.focus?.();
      }
    };

    const onPointerDown = (e) => {
      const pop = popoverRef.current;
      if (!pop) return;
      if (pop.contains(e.target) || anchorEl?.contains?.(e.target)) return;
      onClose();
    };

    const onViewportChange = () => updatePosition();

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("resize", onViewportChange, { passive: true });
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, onClose, anchorEl, updatePosition]);

  if (!open || !entry || typeof document === "undefined") return null;

  const badge = LEVEL_BADGE[entry.level] || LEVEL_BADGE.feature;
  const hasDetails = Boolean(entry.howToInterpret || entry.example || entry.limitations);

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={entry.title}
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: `${coords.width || 340}px`,
        zIndex: 180,
        visibility: coords.ready ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
      className="mo-glass-l4 rounded-[14px] border border-cyan-400/25 bg-[#11161D]/95 p-4 text-xs text-[#E6EDF3] shadow-[0_18px_48px_rgba(2,8,14,0.72)]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#232D3A]/75 pb-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-bold tracking-wide uppercase ${badge.cls}`}
            >
              {badge.label}
            </span>
            {entry.category && (
              <span className="text-[10px] font-medium text-[#6E7681]">{entry.category}</span>
            )}
          </div>
          <h3 className="mt-1 text-sm font-bold tracking-tight text-white">{entry.title}</h3>
        </div>
        <button
          type="button"
          onClick={() => {
            onClose();
            anchorEl?.focus?.();
          }}
          className="cursor-pointer rounded-[7px] p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-300/75 focus-visible:outline-none"
          aria-label="Close explanation"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Core Concise Sections */}
      <div className="mt-3 max-h-[55vh] space-y-2.5 overflow-y-auto pr-0.5 leading-relaxed">
        {entry.contextNote && (
          <div className="flex items-start gap-1.5 rounded-[8px] border border-cyan-400/30 bg-[#0B0F14]/80 px-2.5 py-2 text-[11px] text-cyan-100">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-cyan-300" />
            <span>{entry.contextNote}</span>
          </div>
        )}

        <div>
          <div className="text-[10px] font-bold tracking-wider text-cyan-300/90 uppercase">
            What is it?
          </div>
          <p className="mt-0.5 text-[11.5px] text-[#E6EDF3]/95">{entry.whatItIs}</p>
        </div>

        <div>
          <div className="text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
            What MinusOne does
          </div>
          <p className="mt-0.5 text-[11.5px] text-[#8B949E]">{entry.howMinusOneDoesIt}</p>
        </div>

        <div>
          <div className="text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
            Why it matters
          </div>
          <p className="mt-0.5 text-[11.5px] text-[#8B949E]">{entry.whyItMatters}</p>
        </div>

        {hasDetails && expanded && (
          <div className="space-y-2.5 border-t border-[#232D3A]/60 pt-2.5">
            {entry.howToInterpret && (
              <div>
                <div className="text-[10px] font-bold tracking-wider text-teal-300/90 uppercase">
                  How to interpret
                </div>
                <p className="mt-0.5 text-[11.5px] text-[#8B949E]">{entry.howToInterpret}</p>
              </div>
            )}
            {entry.example && (
              <div className="rounded-[8px] border border-[#232D3A]/70 bg-[#0B0F14]/75 px-2.5 py-2">
                <div className="text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
                  Example
                </div>
                <p className="mt-0.5 text-[11px] text-[#E6EDF3]/90">{entry.example}</p>
              </div>
            )}
            {entry.limitations && (
              <div>
                <div className="text-[10px] font-bold tracking-wider text-amber-300/90 uppercase">
                  Limitations
                </div>
                <p className="mt-0.5 text-[11px] text-amber-100/85">{entry.limitations}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {hasDetails && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2.5 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-cyan-300 transition-colors hover:text-cyan-200 focus-visible:ring-2 focus-visible:ring-cyan-300/75 focus-visible:outline-none"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show less
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              How to read &amp; limitations
            </>
          )}
        </button>
      )}
    </div>,
    document.fullscreenElement || document.body
  );
}

export function InfoButton({
  helpId,
  context = null,
  size = "xs",
  className = "",
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  const popoverId = useId();

  const entry = getHelpEntry(helpId, context);
  if (!entry) return null;

  const iconSize = size === "sm" ? "h-4 w-4" : "h-3.5 w-3.5";

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`Explain ${entry.title}`}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={`What is ${entry.title}?`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full p-0.5 text-cyan-300/75 transition-colors hover:bg-cyan-400/12 hover:text-cyan-200 focus-visible:ring-2 focus-visible:ring-cyan-300/75 focus-visible:outline-none ${className}`}
      >
        <Info className={iconSize} strokeWidth={2} />
      </button>
      <ContextualHelp
        entry={entry}
        anchorEl={btnRef.current}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
