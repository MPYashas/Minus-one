import React from "react";
import { Sparkles } from "lucide-react";

/**
 * Consistent "Ask AI" shortcut button for Visual Intelligence right-side
 * inspector panels. Preloads element context into the AI Assistant without
 * auto-submitting a question.
 */
export default function AskAIButton({ onClick, elementLabel, className = "" }) {
  const tooltip = elementLabel
    ? `Open AI Assistant with context for ${elementLabel}`
    : "Open AI Assistant with this selected element's context";

  return (
    <button
      type="button"
      onClick={onClick}
      title={tooltip}
      aria-label={tooltip}
      className={`group inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-[#2EA09E]/45 bg-[#2EA09E]/12 px-3 py-1.5 text-xs font-semibold text-[#E6EDF3] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#2EA09E]/80 hover:bg-[#2EA09E]/20 hover:text-[#38B5B3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${className}`}
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2EA09E] transition-transform duration-200 group-hover:scale-110 group-hover:text-[#38B5B3]" />
      <span>Ask AI</span>
    </button>
  );
}
