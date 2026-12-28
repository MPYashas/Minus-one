import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, X, Sparkles } from "lucide-react";
import { getHelpEntry } from "../../data/helpRegistry";

const LEVEL_BADGE = {
  feature: { label: "Feature", cls: "border-[#2EA09E]/35 bg-[#2EA09E]/12 text-[#2EA09E]" },
  metric: { label: "Metric", cls: "border-[#3B82F6]/35 bg-[#3B82F6]/12 text-[#93C5FD]" },
  interaction: { label: "Control", cls: "border-[#232D3A] bg-[#171E27] text-[#CBD5E1]" },
};

export function ContextualHelp({
  entry,
  anchorEl,
  open,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) {
  const popoverRef = useRef(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  const updatePosition = useCallback(() => {
    if (!open || !anchorEl || !popoverRef.current) return;
    const rect = anchorEl.getBoundingClientRect();
    const popRect = popoverRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 8;

    const popW = Math.min(340, vw - margin * 2);
    const popH = popRect.height || 180;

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
  }, [open, updatePosition]);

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

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={entry.title}
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: `${coords.width || 320}px`,
        zIndex: 180,
        visibility: coords.ready ? "visible" : "hidden",
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="mo-glass-l4 rounded-[12px] border border-[#2EA09E]/30 bg-[#11161D]/98 p-3.5 text-xs text-[#E6EDF3] shadow-[0_18px_48px_rgba(2,8,14,0.72)]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#232D3A]/75 pb-2">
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
          <h3 className="mt-1 text-[13px] font-bold tracking-tight text-white">{entry.title}</h3>
        </div>
        <button
          type="button"
          onClick={() => {
            onClose();
            anchorEl?.focus?.();
          }}
          className="cursor-pointer rounded-[7px] p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-white focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
          aria-label="Close explanation"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Concise Body */}
      <div className="mt-2.5 space-y-2 leading-relaxed">
        {entry.contextNote && (
          <div className="flex items-start gap-1.5 rounded-[8px] border border-[#2EA09E]/30 bg-[#0B0F14]/80 px-2.5 py-1.5 text-[11px] text-[#CBD5E1]">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#2EA09E]" />
            <span>{entry.contextNote}</span>
          </div>
        )}

        <p className="text-[11.5px] text-[#E6EDF3]/95">{entry.whatItIs}</p>

        {entry.howMinusOneDoesIt && (
          <p className="text-[11px] text-[#8B949E]">{entry.howMinusOneDoesIt}</p>
        )}

        {entry.limitations && (
          <p className="rounded-[7px] border border-[#F59E0B]/25 bg-[#F59E0B]/8 px-2.5 py-1.5 text-[10.5px] text-[#FCD34D]/90">
            {entry.limitations}
          </p>
        )}
      </div>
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
  const openTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const lastHoverOpenAtRef = useRef(0);
  const suppressNextFocusRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open || openTimerRef.current) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      lastHoverOpenAtRef.current = Date.now();
      setOpen(true);
    }, 140);
  }, [open]);

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 160);
  }, []);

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
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={() => {
          if (suppressNextFocusRef.current) {
            suppressNextFocusRef.current = false;
            return;
          }
          clearTimers();
          setOpen(true);
        }}
        onBlur={(e) => {
          const next = e.relatedTarget;
          if (next && btnRef.current?.contains(next)) return;
          scheduleClose();
        }}
        onClick={(e) => {
          e.stopPropagation();
          clearTimers();
          if (open && Date.now() - lastHoverOpenAtRef.current < 350) {
            return;
          }
          setOpen((v) => !v);
        }}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full p-0.5 text-cyan-300/75 transition-colors hover:bg-cyan-400/12 hover:text-cyan-200 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${className}`}
      >
        <Info className={iconSize} strokeWidth={2} />
      </button>
      <ContextualHelp
        entry={entry}
        anchorEl={btnRef.current}
        open={open}
        onMouseEnter={() => {
          if (closeTimerRef.current) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
          }
        }}
        onMouseLeave={scheduleClose}
        onClose={() => {
          clearTimers();
          suppressNextFocusRef.current = true;
          setOpen(false);
        }}
      />
    </>
  );
}
