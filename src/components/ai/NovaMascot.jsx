import React from "react";
import { Sparkles, X } from "lucide-react";

const STATE_META = {
  idle: { label: "Ready", dot: "bg-[#2EA09E]" },
  typing: { label: "Listening", dot: "bg-[#38B5B3]" },
  thinking: { label: "Analyzing", dot: "bg-[#6EA8C7]" },
  responding: { label: "Responding", dot: "bg-[#38B5B3]" },
  success: { label: "Complete", dot: "bg-[#84B59A]" },
  error: { label: "Attention", dot: "bg-[#E09B6B]" },
};

/**
 * Original MinusOne geometric robot companion (NOVA).
 * Supports state-driven facial/visor expressions:
 *   "idle" | "typing" | "thinking" | "responding" | "success" | "error"
 */
export function NovaAvatar({ state = "idle", size = 34, className = "" }) {
  const safeState = STATE_META[state] ? state : "idle";
  const shouldFloat = safeState === "idle" || safeState === "success";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 transition-transform duration-200 ${shouldFloat ? "nova-float" : ""} ${className}`}
    >
      {/* Antenna / Sensor Crest */}
      <line x1="20" y1="3.5" x2="20" y2="8" stroke="#2EA09E" strokeWidth="1.6" strokeLinecap="round" />
      <circle
        cx="20"
        cy="3"
        r="1.9"
        fill={safeState === "error" ? "#E09B6B" : safeState === "thinking" ? "#6EA8C7" : "#38B5B3"}
      />

      {/* Geometric Head Shell */}
      <rect
        x="6.5"
        y="8"
        width="27"
        height="22"
        rx="7"
        fill="#11161D"
        stroke={safeState === "error" ? "#C98B83" : "#2EA09E"}
        strokeOpacity={safeState === "idle" ? "0.55" : "0.85"}
        strokeWidth="1.5"
      />

      {/* Side Ear Nodes */}
      <rect x="4" y="15" width="2.5" height="8" rx="1.2" fill="#232D3A" />
      <rect x="33.5" y="15" width="2.5" height="8" rx="1.2" fill="#232D3A" />

      {/* Visor Screen */}
      <rect x="10" y="12" width="20" height="12" rx="4" fill="#0B0F14" stroke="#232D3A" strokeWidth="1" />

      {/* State-driven Visor Eyes */}
      {safeState === "idle" && (
        <>
          <rect x="13.5" y="15.8" width="3.5" height="4.4" rx="1.75" fill="#2EA09E" />
          <rect x="23" y="15.8" width="3.5" height="4.4" rx="1.75" fill="#2EA09E" />
        </>
      )}

      {safeState === "typing" && (
        <>
          <rect x="14.2" y="16" width="3.8" height="4.2" rx="1.6" fill="#38B5B3" />
          <rect x="23.5" y="16" width="3.8" height="4.2" rx="1.6" fill="#38B5B3" />
        </>
      )}

      {safeState === "thinking" && (
        <>
          <circle cx="14.5" cy="18" r="1.6" fill="#6EA8C7" className="nova-think-1" />
          <circle cx="20" cy="18" r="1.6" fill="#38B5B3" className="nova-think-2" />
          <circle cx="25.5" cy="18" r="1.6" fill="#6EA8C7" className="nova-think-3" />
        </>
      )}

      {safeState === "responding" && (
        <>
          <rect x="13.5" y="15.6" width="3.2" height="3.2" rx="1.6" fill="#38B5B3" />
          <rect x="23.3" y="15.6" width="3.2" height="3.2" rx="1.6" fill="#38B5B3" />
          <rect x="16" y="20.4" width="1.8" height="2.4" rx="0.9" fill="#2EA09E" className="nova-speak-1" />
          <rect x="19.1" y="20" width="1.8" height="3.2" rx="0.9" fill="#38B5B3" className="nova-speak-2" />
          <rect x="22.2" y="20.4" width="1.8" height="2.4" rx="0.9" fill="#2EA09E" className="nova-speak-3" />
        </>
      )}

      {safeState === "success" && (
        <>
          <path d="M13 18.5 Q15.2 15.2 17.4 18.5" stroke="#84B59A" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          <path d="M22.6 18.5 Q24.8 15.2 27 18.5" stroke="#84B59A" strokeWidth="1.9" strokeLinecap="round" fill="none" />
        </>
      )}

      {safeState === "error" && (
        <>
          <line x1="13.5" y1="16" x2="17" y2="19.5" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="17" y1="16" x2="13.5" y2="19.5" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="23" y1="16" x2="26.5" y2="19.5" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="26.5" y1="16" x2="23" y2="19.5" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}

      {/* Compact Geometric Collar */}
      <path d="M14 31.5 H26 L24.5 35.5 H15.5 Z" fill="#171E27" stroke="#232D3A" strokeWidth="1" />
    </svg>
  );
}

const NOVA_QUICK_PROMPTS = [
  "Explain this repository.",
  "Where are the main entry points?",
  "Identify potential architectural issues.",
];

/**
 * Interactive NOVA trigger + lightweight non-obstructive contextual popover.
 */
export default function NovaMascot({
  state = "idle",
  repoName = "",
  open = false,
  onToggle,
  onClose,
  onSelectPrompt,
}) {
  const meta = STATE_META[state] || STATE_META.idle;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`NOVA Assistant (${meta.label})`}
        title={`NOVA · ${meta.label} — Click for quick repository prompts`}
        className="group inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-[#232D3A] bg-[#11161D] px-2 py-1 text-left transition-colors hover:border-[#2EA09E]/65 hover:bg-[#171E27] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
      >
        <NovaAvatar state={state} size={28} className="group-hover:scale-105" />
        <div className="hidden pr-1 sm:block">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E6EDF3]">
            <span>NOVA</span>
            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
          </div>
          <div className="text-[10px] leading-tight text-[#6E7681]">{meta.label}</div>
        </div>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="NOVA Repository Companion"
          className="mo-view-enter absolute top-full left-0 z-40 mt-2 w-72 rounded-[12px] border border-[#232D3A] bg-[#11161D] p-3.5 shadow-2xl sm:w-80"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <NovaAvatar state={state} size={34} />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#E6EDF3]">
                  <span>NOVA</span>
                  <span className="rounded bg-[#2EA09E]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#2EA09E]">
                    {meta.label}
                  </span>
                </div>
                <p className="text-[11px] text-[#8B949E]">
                  {repoName ? `Grounded in ${repoName}` : "Repository intelligence companion"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
              aria-label="Minimize NOVA panel"
              title="Minimize"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-2.5 text-[11.5px] leading-relaxed text-[#8B949E]">
            I analyze your static call graph, dependencies, and data flows. Click any file or symbol in my answers to jump straight to source.
          </p>

          <div className="mt-3 space-y-1.5">
            <div className="text-[10px] font-semibold tracking-wider text-[#6E7681] uppercase">
              Quick Questions
            </div>
            {NOVA_QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  onClose?.();
                  onSelectPrompt?.(q);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A]/80 bg-[#0B0F14] px-2.5 py-1.5 text-left text-[11.5px] text-[#8B949E] transition-colors hover:border-[#2EA09E]/50 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                <span className="truncate">{q}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
