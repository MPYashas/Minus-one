import React, { useEffect, useMemo, useRef, useState } from "react";
import { Info, X } from "lucide-react";
import { computeLanguageDistribution } from "../utils/languageStats";

const MAX_INLINE_LANGS = 3;
const ANIM_DURATION_MS = 1250;

const STATUS_DESCRIPTIONS = {
  complete: "All detected source files were parsed cleanly.",
  partial: "Some files were skipped, unsupported, or had syntax errors; remaining valid files were analyzed.",
  unsupported: "No supported source files were found for full AST analysis.",
};

/**
 * Fixed-width, right-aligned repository language distribution display.
 * Shows only `Language (xx.x%)` inline; full file counts live in the `(i)` popover.
 * Animates both numbers and bar segments synchronously from 0% using ease-out rAF.
 */
export default function LanguageDistribution({ summary, sessionId = null }) {
  const [infoOpen, setInfoOpen] = useState(false);
  const wrapRef = useRef(null);

  const { totalFiles, segments } = useMemo(
    () => computeLanguageDistribution(summary),
    [summary]
  );

  const distKey = useMemo(
    () =>
      `${sessionId || "default"}:${totalFiles}:${segments
        .map((s) => `${s.id}:${s.files ?? 0}`)
        .join(",")}`,
    [sessionId, totalFiles, segments]
  );

  const [progress, setProgress] = useState(() => {
    if (totalFiles <= 0) return 1;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      return 1;
    }
    return 0;
  });

  useEffect(() => {
    if (totalFiles <= 0) {
      setProgress(1);
      return undefined;
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      setProgress(1);
      return undefined;
    }

    setProgress(0);
    let rafId = null;
    const startTime = performance.now();

    const tick = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, Math.max(0, elapsed / ANIM_DURATION_MS));
      const eased = 1 - Math.pow(1 - t, 3);
      setProgress(eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [distKey, totalFiles]);

  useEffect(() => {
    if (!infoOpen) return undefined;
    const onDocDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setInfoOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") setInfoOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [infoOpen]);

  const statusKey = summary?.analysis_status;
  const statusLabel =
    statusKey === "complete"
      ? "Analysis Complete"
      : statusKey === "partial"
      ? "Partial Analysis"
      : statusKey
      ? "Unsupported Only"
      : null;

  const inlineSegments = segments.slice(0, MAX_INLINE_LANGS);
  const overflowCount = Math.max(0, segments.length - MAX_INLINE_LANGS);

  return (
    <div
      ref={wrapRef}
      data-testid="language-distribution"
      className="relative flex w-[280px] max-w-full shrink-0 flex-col items-end gap-1.5 text-right"
    >
      {/* Status + (i) Detailed Language Breakdown Trigger */}
      <div className="flex items-center justify-end gap-2 text-xs font-medium text-[#E6EDF3]">
        {statusLabel && (
          <>
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                statusKey === "complete"
                  ? "bg-[#2EA09E]"
                  : statusKey === "partial"
                  ? "bg-[#D97706]"
                  : "bg-[#8B949E]"
              }`}
            />
            <span>{statusLabel}</span>
          </>
        )}
        <button
          type="button"
          onClick={() => setInfoOpen((v) => !v)}
          aria-expanded={infoOpen}
          aria-label="Language distribution details"
          title="View detailed language file counts"
          data-testid="language-info-button"
          className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-[#232D3A] bg-[#11161D] text-[#8B949E] transition-colors hover:border-[#2EA09E]/70 hover:text-[#E6EDF3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
        >
          <Info className="h-3 w-3" />
        </button>
      </div>

      {/* Compact Inline Language Labels: Language (xx.x%) only */}
      {segments.length > 0 && (
        <div
          data-testid="language-inline-list"
          className="flex w-full flex-wrap items-center justify-end gap-x-2.5 gap-y-1 text-xs"
        >
          {inlineSegments.map((seg) => (
            <div key={seg.id} className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: seg.color }}
              />
              <span className="max-w-[96px] truncate font-medium text-[#E6EDF3]" title={seg.name}>
                {seg.name}
              </span>
              {totalFiles > 0 && (seg.files || 0) > 0 && (
                <span className="text-[11px] text-[#8B949E] tabular-nums">
                  ({progress >= 1 ? seg.pctLabel : `${(seg.pct * progress).toFixed(1)}%`})
                </span>
              )}
            </div>
          ))}
          {overflowCount > 0 && (
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              className="cursor-pointer rounded bg-[#171E27] px-1.5 py-0.5 text-[10.5px] font-medium text-[#2EA09E] hover:bg-[#1F2936]"
              title={`View all ${segments.length} detected languages`}
            >
              +{overflowCount} more
            </button>
          )}
        </div>
      )}

      {/* Fixed-Width Proportional Distribution Bar (always 280px) */}
      {totalFiles > 0 && (
        <div
          data-testid="language-distribution-bar"
          className="flex h-[6px] w-[280px] max-w-full overflow-hidden rounded-full bg-[#171E27]"
        >
          {segments
            .filter((s) => (s.files || 0) > 0)
            .map((seg) => (
              <div
                key={seg.id}
                data-testid="language-bar-segment"
                style={{
                  width: `${seg.barWidthPct * progress}%`,
                  backgroundColor: seg.color,
                }}
                className="h-full first:rounded-l-full last:rounded-r-full"
                title={`${seg.name}: ${seg.pctLabel}`}
              />
            ))}
        </div>
      )}

      {/* Information (i) Popover with Full Language File Counts */}
      {infoOpen && (
        <div
          role="dialog"
          aria-label="Language Breakdown"
          data-testid="language-info-popover"
          className="mo-glass-level-2 absolute top-full right-0 z-50 mt-2 w-72 rounded-[12px] p-3.5 text-left shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-[#232D3A]/80 pb-2">
            <span className="text-xs font-bold text-[#E6EDF3]">
              Language Distribution
            </span>
            <button
              type="button"
              onClick={() => setInfoOpen(false)}
              aria-label="Close language details"
              className="cursor-pointer rounded p-0.5 text-[#6E7681] hover:bg-[#171E27] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {statusLabel && (
            <div className="mt-2 rounded-[8px] border border-[#232D3A]/70 bg-[#0B0F14]/65 px-2.5 py-2 text-[11px] leading-snug text-[#8B949E]">
              <span className="font-semibold text-[#E6EDF3]">{statusLabel}: </span>
              {STATUS_DESCRIPTIONS[statusKey] || "Repository telemetry summary."}
            </div>
          )}

          <div className="mt-2.5 max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {segments.length === 0 ? (
              <div className="py-3 text-center text-[11px] text-[#6E7681]">
                No language statistics detected.
              </div>
            ) : (
              segments.map((seg) => (
                <div
                  key={seg.id}
                  className="flex items-center justify-between gap-2 rounded-[8px] bg-[#0B0F14]/55 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="truncate font-medium text-[#E6EDF3]">
                      {seg.name}
                    </span>
                  </div>
                  <div className="shrink-0 text-[11px] text-[#8B949E] tabular-nums">
                    {seg.files != null
                      ? `${seg.files.toLocaleString()} ${seg.files === 1 ? "file" : "files"}`
                      : "—"}
                    {totalFiles > 0 && (seg.files || 0) > 0 ? ` — ${seg.pctLabel}` : ""}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
