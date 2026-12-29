import React, { useLayoutEffect, useRef } from "react";
import { ArrowUp, Loader2, Sparkles, X } from "lucide-react";
import { Badge } from "../ui/Primitives";

/**
 * Auto-growing multiline message composer with contextual element banner
 * (Option B: preloaded context, never auto-submitted).
 */
export default function MessageComposer({
  value,
  onChange,
  onSubmit,
  loading = false,
  disabled = false,
  repoName = "",
  activeContext = null,
  onClearContext,
}) {
  const textareaRef = useRef(null);
  const canSend = value.trim().length > 0 && !loading && !disabled;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(168, Math.max(44, el.scrollHeight))}px`;
  }, [value]);

  return (
    <div className="border-t border-[#1C242E] bg-[#0B0F14]/90 px-4 py-3 sm:px-6">
      <div className="mx-auto max-w-3xl">
        {activeContext && (
          <div className="mb-2.5 flex items-start justify-between gap-3 rounded-[10px] border border-[#2EA09E]/40 bg-[#11161D] px-3.5 py-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                <span className="font-semibold text-[#E6EDF3]">Context Loaded</span>
                <Badge tone="ui">{activeContext.elementType}</Badge>
                <Badge tone="neutral">{activeContext.viewLabel}</Badge>
                {activeContext.repositoryName && (
                  <span className="text-[#8B949E]">
                    Repo: <strong className="font-medium text-[#E6EDF3]">{activeContext.repositoryName}</strong>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                <span className="mo-code font-semibold text-[#2EA09E]">
                  {activeContext.elementName}
                </span>
                {activeContext.filePath && (
                  <span className="mo-code truncate text-[11px] text-[#8B949E]">
                    {activeContext.filePath}
                    {activeContext.lineStart != null
                      ? `:${activeContext.lineStart}${
                          activeContext.lineEnd && activeContext.lineEnd !== activeContext.lineStart
                            ? `-${activeContext.lineEnd}`
                            : ""
                        }`
                      : ""}
                  </span>
                )}
              </div>
            </div>
            {onClearContext && (
              <button
                type="button"
                onClick={onClearContext}
                className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                title="Clear preloaded context"
                aria-label="Clear preloaded context"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-[12px] border border-[#232D3A] bg-[#11161D] p-2 transition-colors focus-within:border-[#2EA09E]/70">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            rows={1}
            disabled={disabled}
            aria-label="Ask NOVA about this repository"
            placeholder={
              activeContext
                ? `Ask about ${activeContext.elementName}…`
                : repoName
                ? `Ask NOVA about ${repoName}…`
                : "Ask about architecture, dependencies, or source code…"
            }
            className="max-h-[168px] min-h-[44px] flex-1 resize-none bg-transparent px-2.5 py-2 text-[13.5px] leading-relaxed text-[#E6EDF3] placeholder:text-[#6E7681] focus:outline-none"
          />
          <button
            type="button"
            disabled={!canSend}
            onClick={onSubmit}
            aria-label={loading ? "Generating response" : "Send message"}
            title={loading ? "Generating…" : "Send message (Enter)"}
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] transition-all focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${
              canSend
                ? "cursor-pointer bg-[#2EA09E] text-[#0B0F14] hover:bg-[#38B5B3]"
                : "cursor-not-allowed bg-[#171E27] text-[#6E7681]"
            }`}
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowUp className="h-4 w-4 stroke-[2.25]" />
            )}
          </button>
        </div>

        <div className="mt-1.5 flex items-center justify-between px-1 text-[10.5px] text-[#6E7681]">
          <span>Enter to send · Shift+Enter for newline</span>
          {repoName && (
            <span className="truncate">
              Grounded in <span className="text-[#8B949E]">{repoName}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
