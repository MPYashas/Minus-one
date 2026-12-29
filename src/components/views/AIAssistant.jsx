import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles, Send, AlertCircle, RotateCcw, Copy, Check, FileCode2, X } from "lucide-react";
import { askAI, clearAIHistory, getAIHistory } from "../../api";
import { Badge, Button, Card, PageHeader, Skeleton } from "../ui/Primitives";
import { InfoButton } from "../ui/ContextualHelp";
import { CrossfadeIcon, HoldToConfirmButton, MaskReveal } from "../ui/MotionPrimitives";
import { useToast } from "../ui/ToastProvider";
import { useSuccessPulse } from "../../utils/motionSystem";
import {
  buildReferenceResolver,
  resolveSourceReference,
  tokenizeTextWithReferences,
} from "../../utils/aiSourceReferences";
import { toAISelectionPayload } from "../../utils/aiSelectionContext";

const SAMPLE_QUESTIONS = [
  "How is this project structured?",
  "Which functions are most central to this codebase?",
  "What are the main classes and what do they do?",
  "Where are the entry points for this application?",
  "Which files have the most dependencies?",
];

function ReferenceButton({ rawText, resolved, onRefClick, children }) {
  const targetDesc =
    resolved.status === "ambiguous"
      ? `${resolved.candidates.length} matches in workspace`
      : resolved.lineStart
      ? `${resolved.path}:${resolved.lineStart}`
      : resolved.path;

  return (
    <button
      type="button"
      onClick={() => onRefClick?.(rawText)}
      title={`Open ${targetDesc}`}
      className="mo-code inline cursor-pointer rounded-[6px] border border-[#232D3A] bg-[#11161D] px-1.5 py-0.5 text-[12px] font-medium text-[#E6EDF3] underline decoration-[#2EA09E]/65 underline-offset-2 transition-colors hover:border-[#2EA09E]/70 hover:bg-[#171E27] hover:text-[#2EA09E]"
    >
      {children}
    </button>
  );
}

function renderProseSegment(text, resolver, onRefClick, keyPrefix) {
  const segments = tokenizeTextWithReferences(text, resolver);
  return segments.map((seg, idx) =>
    seg.type === "ref" ? (
      <ReferenceButton
        key={`${keyPrefix}-${idx}`}
        rawText={seg.value}
        resolved={seg.resolved}
        onRefClick={onRefClick}
      >
        {seg.value}
      </ReferenceButton>
    ) : (
      <React.Fragment key={`${keyPrefix}-${idx}`}>{seg.value}</React.Fragment>
    )
  );
}

function renderInline(text, resolver, onRefClick) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      const inner = tok.slice(1, -1);
      const resolved = resolveSourceReference(inner, resolver);
      if (resolved) {
        return (
          <ReferenceButton key={i} rawText={inner} resolved={resolved} onRefClick={onRefClick}>
            {inner}
          </ReferenceButton>
        );
      }
      return (
        <code
          key={i}
          className="mo-code rounded-[6px] border border-[#232D3A] bg-[#11161D] px-1.5 py-0.5 text-[12px] font-medium text-[#E6EDF3]"
        >
          {inner}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      const inner = tok.slice(2, -2);
      return (
        <strong key={i} className="font-semibold text-[#E6EDF3]">
          {renderProseSegment(inner, resolver, onRefClick, `b-${i}`)}
        </strong>
      );
    }
    if (tok.startsWith("[") && tok.endsWith(")")) {
      const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const [, label, target] = linkMatch;
        const resolved =
          resolveSourceReference(target, resolver) || resolveSourceReference(label, resolver);
        if (resolved) {
          return (
            <ReferenceButton
              key={i}
              rawText={resolveSourceReference(target, resolver) ? target : label}
              resolved={resolved}
              onRefClick={onRefClick}
            >
              {label}
            </ReferenceButton>
          );
        }
      }
    }
    return (
      <React.Fragment key={i}>
        {renderProseSegment(tok, resolver, onRefClick, `p-${i}`)}
      </React.Fragment>
    );
  });
}

function renderMarkdown(text, resolver, onRefClick) {
  if (!text) return null;
  const parts = [];
  const lines = text.split("\n");
  let codeBlock = false;
  let codeLines = [];
  let keyCount = 0;

  const flush = () => {
    if (codeLines.length) {
      parts.push(
        <pre
          key={keyCount++}
          className="mo-code my-2.5 overflow-x-auto rounded-[10px] border border-[#232D3A] bg-[#0B0F14] px-3.5 py-3 text-xs leading-relaxed text-[#E6EDF3]"
        >
          {codeLines.join("\n")}
        </pre>
      );
      codeLines = [];
    }
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      if (codeBlock) {
        flush();
        codeBlock = false;
      } else {
        codeBlock = true;
      }
      continue;
    }
    if (codeBlock) {
      codeLines.push(line);
      continue;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      parts.push(
        <div key={keyCount++} className="ml-3 flex gap-2 py-0.5 text-[13px] leading-relaxed text-[#8B949E]">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#E6EDF3]" />
          <span>{renderInline(line.slice(2), resolver, onRefClick)}</span>
        </div>
      );
    } else if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
      const clean = line.replace(/^#{1,3}\s+/, "");
      parts.push(
        <div key={keyCount++} className="mt-2.5 mb-1 text-sm font-bold text-[#E6EDF3]">
          {renderInline(clean, resolver, onRefClick)}
        </div>
      );
    } else if (line.trim() === "") {
      parts.push(<div key={keyCount++} className="h-2" />);
    } else {
      parts.push(
        <p key={keyCount++} className="text-[13px] leading-relaxed text-[#8B949E]">
          {renderInline(line, resolver, onRefClick)}
        </p>
      );
    }
  }
  if (codeBlock) flush();

  return <div className="space-y-1">{parts}</div>;
}

export default function AIAssistant({
  sessionId,
  data,
  fileIndex,
  onOpenFile,
  preloadedContext = null,
  onClearPreloadedContext,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiUnavailable, setAiUnavailable] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);
  const [ambiguousMatch, setAmbiguousMatch] = useState(null);
  const messagesEndRef = useRef(null);
  const toast = useToast();
  const { pulsing: answerPulse, trigger: triggerAnswerPulse } = useSuccessPulse(550);

  const activeContext =
    preloadedContext && preloadedContext.sessionId === sessionId ? preloadedContext : null;

  const referenceResolver = useMemo(
    () => buildReferenceResolver({ sessionId, fileIndex, data }),
    [sessionId, fileIndex, data]
  );

  useEffect(() => {
    setAmbiguousMatch(null);
  }, [sessionId]);

  const handleReferenceClick = useCallback(
    (rawRef) => {
      if (!referenceResolver || referenceResolver.sessionId !== sessionId) {
        toast.info("Reference is no longer valid for the active workspace.");
        return;
      }
      const resolved = resolveSourceReference(rawRef, referenceResolver);
      if (!resolved) {
        toast.info("Referenced file or symbol was not found in the active repository.");
        return;
      }
      if (resolved.status === "ambiguous") {
        setAmbiguousMatch({ label: resolved.label || rawRef, candidates: resolved.candidates });
        return;
      }
      setAmbiguousMatch(null);
      onOpenFile?.(resolved.path, resolved.lineStart, resolved.lineEnd, resolved.symbolId);
    },
    [referenceResolver, sessionId, onOpenFile, toast]
  );

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) return;
    getAIHistory(sessionId)
      .then((res) => {
        if (cancelled) return;
        const turns = Array.isArray(res?.history) ? res.history : [];
        if (turns.length > 0) {
          setMessages(
            turns.map((t) => ({
              role: t.role === "assistant" ? "ai" : t.role,
              content: t.content,
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (text) => {
    const question = text.trim();
    if (!question || loading) return;

    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setInput("");
    setLoading(true);

    try {
      const selectionPayload = toAISelectionPayload(activeContext);
      const res = await askAI(sessionId, question, selectionPayload);
      setMessages((prev) => [
        ...prev,
        {
          role: "ai",
          content: res.answer,
          model: res.model,
          references: Array.isArray(res.references) ? res.references : [],
        },
      ]);
      triggerAnswerPulse();
    } catch (err) {
      const isUnconfigured = err.message?.includes("not configured");
      if (isUnconfigured) setAiUnavailable(true);
      toast.error(err.message || "AI request failed");
      setMessages((prev) => [...prev, { role: "error", content: err.message }]);
    } finally {
      setLoading(false);
    }
  };

  const copyAnswer = async (text, idx) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      toast.success("Response copied");
      window.setTimeout(() => setCopiedIdx(null), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const canSend = input.trim().length > 0 && !loading;

  return (
    <div className="mo-view-enter flex h-full flex-col overflow-hidden bg-transparent px-5 py-6 sm:px-8">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
        <PageHeader
          icon={Sparkles}
          title="AI Assistant"
          helpId="ai-feature"
          subtitle="Ask architectural or symbol-level questions grounded strictly in static analysis telemetry."
          actions={
            messages.length > 0 && (
              <div className="flex items-center gap-1.5">
                <InfoButton helpId="action-clear-ai" />
                <HoldToConfirmButton
                  icon={RotateCcw}
                  label="Hold to Clear Chat"
                  holdingLabel="Clearing…"
                  confirmedLabel="Cleared"
                  holdDurationMs={750}
                  onConfirm={() => {
                    setMessages([]);
                    clearAIHistory(sessionId).catch(() => {});
                    toast.info("Conversation cleared");
                  }}
                />
              </div>
            )
          }
        />

        {aiUnavailable && (
          <div className="mb-4 rounded-[12px] bg-[#11161D] p-4 text-xs text-[#E6EDF3]">
            <div className="font-bold">AI assistant is not configured</div>
            <p className="mt-1 text-[#8B949E]">
              Set <code className="mo-code font-semibold">GEMINI_API_KEY</code> or{" "}
              <code className="mo-code font-semibold">OPENAI_API_KEY</code> in{" "}
              <code className="mo-code font-semibold">.env</code> and restart the backend.
            </p>
          </div>
        )}

        <Card pulseSuccess={answerPulse} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Message Feed */}
          <div className="flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
            {messages.length === 0 && !aiUnavailable && (
              <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-[#0B0F14] text-[#E6EDF3]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-[#E6EDF3]">
                  Explore your codebase conversationally
                </h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-[#8B949E]">
                  Ask about architecture, entry points, class hierarchies, or key modules. Choose a starter prompt below or type your own.
                </p>

                <div className="mo-stagger mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                  {SAMPLE_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="cursor-pointer rounded-[10px] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#8B949E] transition-all hover:-translate-y-0.5 hover:bg-[#171E27] hover:text-[#E6EDF3]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => {
              if (msg.role === "user") {
                return (
                  <div key={i} className="mo-view-enter flex flex-col items-end">
                    <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-[#6E7681] uppercase">
                      You
                    </span>
                    <div className="max-w-[80%] rounded-[12px] rounded-br-[4px] bg-[#171E27] px-4 py-3 text-[13px] leading-relaxed text-[#E6EDF3]">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              if (msg.role === "error") {
                return (
                  <div key={i} className="mo-view-enter flex flex-col items-start">
                    <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-[#8B949E] uppercase">
                      Error
                    </span>
                    <div className="flex max-w-[85%] items-start gap-2 rounded-[12px] bg-[#171E27] px-4 py-3 text-xs text-[#E6EDF3]">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8B949E]" />
                      <span>{msg.content}</span>
                    </div>
                  </div>
                );
              }
              return (
                <div key={i} className="mo-view-enter flex flex-col items-start">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold tracking-wider text-[#6E7681] uppercase">
                      Minus One AI
                    </span>
                    {msg.model && <Badge tone="neutral">{msg.model}</Badge>}
                  </div>
                  <MaskReveal className="group relative max-w-[88%] rounded-[12px] rounded-bl-[4px] bg-[#0B0F14] px-4 py-3.5 pr-10">
                    {renderMarkdown(msg.content, referenceResolver, handleReferenceClick)}
                    {msg.references?.length > 0 && (
                      <div className="mt-3 border-t border-[#1C242E] pt-2.5">
                        <div className="mb-1.5 text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
                          Retrieved Source References
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.references.map((ref, rIdx) => (
                            <button
                              key={`${ref.file}-${ref.line_start}-${rIdx}`}
                              type="button"
                              onClick={() => {
                                const check = resolveSourceReference(ref.file, referenceResolver);
                                if (!check || check.status !== "resolved") {
                                  toast.info("Referenced file is not present in the active workspace.");
                                  return;
                                }
                                onOpenFile?.(check.path, ref.line_start, ref.line_end);
                              }}
                              title={ref.reason || `Open ${ref.file}:${ref.line_start}`}
                              className="mo-code inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                            >
                              <FileCode2 className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                              <span className="max-w-[200px] truncate">{ref.file}</span>
                              <span className="text-[#6E7681]">
                                :{ref.line_start}
                                {ref.line_end && ref.line_end !== ref.line_start ? `-${ref.line_end}` : ""}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => copyAnswer(msg.content, i)}
                      className="absolute top-2.5 right-2.5 cursor-pointer rounded-[8px] p-1.5 text-[#6E7681] opacity-75 transition-all hover:bg-[#171E27] hover:text-[#E6EDF3] hover:opacity-100"
                      title="Copy response"
                      aria-label="Copy response"
                    >
                      <CrossfadeIcon stateKey={copiedIdx === i ? "copied" : "copy"}>
                        {copiedIdx === i ? (
                          <Check className="h-3.5 w-3.5 text-[#2EA09E]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </CrossfadeIcon>
                    </button>
                  </MaskReveal>
                </div>
              );
            })}

            {loading && (
              <div className="flex flex-col items-start">
                <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-[#6E7681] uppercase">
                  Minus One AI
                </span>
                <div className="w-72 space-y-2 rounded-[12px] border border-[#232D3A] bg-[#0B0F14]/85 p-4">
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-3/5" />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {ambiguousMatch && (
            <div className="border-t border-[#232D3A] bg-[#11161D] px-4 py-2.5 sm:px-5">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#E6EDF3]">
                <span>
                  Multiple matches for <code className="mo-code text-[#2EA09E]">{ambiguousMatch.label}</code> — select target:
                </span>
                <button
                  type="button"
                  onClick={() => setAmbiguousMatch(null)}
                  className="cursor-pointer rounded p-0.5 text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  aria-label="Dismiss match selector"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ambiguousMatch.candidates.map((cand, cIdx) => (
                  <button
                    key={`${cand.path}-${cand.symbolId || cand.lineStart || cIdx}`}
                    type="button"
                    onClick={() => {
                      setAmbiguousMatch(null);
                      onOpenFile?.(cand.path, cand.lineStart, cand.lineEnd, cand.symbolId);
                    }}
                    className="mo-code inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#232D3A] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#E6EDF3] transition-colors hover:border-[#2EA09E]/70 hover:text-[#2EA09E]"
                  >
                    <FileCode2 className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                    <span>{cand.path}</span>
                    {cand.lineStart ? <span className="text-[#6E7681]">:{cand.lineStart}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeContext && (
            <div className="border-t border-[#2EA09E]/35 bg-[#11161D]/90 px-4 py-2.5 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                    <span className="font-semibold text-[#E6EDF3]">Preloaded Context</span>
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
                {onClearPreloadedContext && (
                  <button
                    type="button"
                    onClick={onClearPreloadedContext}
                    className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                    title="Clear preloaded element context"
                    aria-label="Clear preloaded element context"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Input Bar */}
          <div className="flex items-end gap-2.5 border-t border-[#232D3A]/70 bg-[#0B0F14]/60 px-4 py-3.5 sm:px-5">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (canSend) sendMessage(input);
                }
              }}
              rows={1}
              placeholder="Ask about this repository… (Enter to send, Shift+Enter for newline)"
              className="max-h-32 min-h-[42px] flex-1 resize-none rounded-[10px] border border-[#232D3A] bg-[#11161D] px-3.5 py-2.5 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/65 focus:outline-none"
            />
            <Button
              size="md"
              variant="primary"
              loading={loading}
              loadingLabel="Thinking…"
              disabled={!canSend}
              onClick={() => sendMessage(input)}
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
