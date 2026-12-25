import React, { useState, useRef, useEffect } from "react";
import { Sparkles, Send, AlertCircle, RotateCcw, Copy, Check, FileCode2 } from "lucide-react";
import { askAI, clearAIHistory, getAIHistory } from "../../api";
import { Badge, Button, Card, PageHeader, Skeleton } from "../ui/Primitives";
import { InfoButton } from "../ui/ContextualHelp";
import { CrossfadeIcon, HoldToConfirmButton, MaskReveal } from "../ui/MotionPrimitives";
import { useToast } from "../ui/ToastProvider";
import { useSuccessPulse } from "../../utils/motionSystem";

const SAMPLE_QUESTIONS = [
  "How is this project structured?",
  "Which functions are most central to this codebase?",
  "What are the main classes and what do they do?",
  "Where are the entry points for this application?",
  "Which files have the most dependencies?",
];

function renderInline(text) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      return (
        <code
          key={i}
          className="mo-code rounded-[6px] border border-[#344956] bg-[#0C1E2A] px-1.5 py-0.5 text-[12px] font-medium text-[#FFF3E5]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      return (
        <strong key={i} className="font-semibold text-[#FFF3E5]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function renderMarkdown(text) {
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
          className="mo-code my-2.5 overflow-x-auto rounded-[10px] border border-[#344956] bg-[#071721] px-3.5 py-3 text-xs leading-relaxed text-[#FFF3E5]"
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
        <div key={keyCount++} className="ml-3 flex gap-2 py-0.5 text-[13px] leading-relaxed text-[#A9B8C2]">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#FFF3E5]" />
          <span>{renderInline(line.slice(2))}</span>
        </div>
      );
    } else if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
      const clean = line.replace(/^#{1,3}\s+/, "");
      parts.push(
        <div key={keyCount++} className="mt-2.5 mb-1 text-sm font-bold text-[#FFF3E5]">
          {renderInline(clean)}
        </div>
      );
    } else if (line.trim() === "") {
      parts.push(<div key={keyCount++} className="h-2" />);
    } else {
      parts.push(
        <p key={keyCount++} className="text-[13px] leading-relaxed text-[#A9B8C2]">
          {renderInline(line)}
        </p>
      );
    }
  }
  if (codeBlock) flush();

  return <div className="space-y-1">{parts}</div>;
}

export default function AIAssistant({ sessionId, onOpenFile }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiUnavailable, setAiUnavailable] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);
  const messagesEndRef = useRef(null);
  const toast = useToast();
  const { pulsing: answerPulse, trigger: triggerAnswerPulse } = useSuccessPulse(550);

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
      const res = await askAI(sessionId, question);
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
          <div className="mb-4 rounded-[12px] border border-amber-700/60 bg-amber-950/35 p-4 text-xs text-amber-100">
            <div className="font-bold">AI assistant is not configured</div>
            <p className="mt-1 text-amber-200/85">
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
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] border border-[#344956] bg-[#071721] text-[#FFF3E5]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-[#FFF3E5]">
                  Explore your codebase conversationally
                </h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-[#A9B8C2]">
                  Ask about architecture, entry points, class hierarchies, or key modules. Choose a starter prompt below or type your own.
                </p>

                <div className="mo-stagger mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                  {SAMPLE_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="cursor-pointer rounded-[10px] border border-[#344956] bg-[#071721] px-3.5 py-2 text-xs font-medium text-[#A9B8C2] transition-all hover:-translate-y-0.5 hover:border-[#A9B8C2]/50 hover:bg-[#263744] hover:text-[#FFF3E5]"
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
                    <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-[#8295A2] uppercase">
                      You
                    </span>
                    <div className="max-w-[80%] rounded-[12px] rounded-br-[4px] border border-[#496373] bg-[#344956] px-4 py-3 text-[13px] leading-relaxed text-[#FFF3E5] shadow-sm">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              if (msg.role === "error") {
                return (
                  <div key={i} className="mo-view-enter flex flex-col items-start">
                    <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-rose-300 uppercase">
                      Error
                    </span>
                    <div className="flex max-w-[85%] items-start gap-2 rounded-[12px] border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                      <span>{msg.content}</span>
                    </div>
                  </div>
                );
              }
              return (
                <div key={i} className="mo-view-enter flex flex-col items-start">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold tracking-wider text-[#8295A2] uppercase">
                      Minus One AI
                    </span>
                    {msg.model && <Badge tone="neutral">{msg.model}</Badge>}
                  </div>
                  <MaskReveal className="group relative max-w-[88%] rounded-[12px] rounded-bl-[4px] border border-[#344956] bg-[#071721]/85 px-4 py-3.5 pr-10">
                    {renderMarkdown(msg.content)}
                    {msg.references?.length > 0 && (
                      <div className="mt-3 border-t border-[#344956]/65 pt-2.5">
                        <div className="mb-1.5 text-[10px] font-bold tracking-wider text-[#8295A2] uppercase">
                          Retrieved Source References
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.references.map((ref, rIdx) => (
                            <button
                              key={`${ref.file}-${ref.line_start}-${rIdx}`}
                              type="button"
                              onClick={() => onOpenFile?.(ref.file, ref.line_start, ref.line_end)}
                              title={ref.reason || `Open ${ref.file}:${ref.line_start}`}
                              className="mo-code inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#344956] bg-[#0C1E2A]/90 px-2.5 py-1 text-[11px] font-medium text-[#A9B8C2] transition-colors hover:border-cyan-300/45 hover:bg-[#263744] hover:text-[#FFF3E5]"
                            >
                              <FileCode2 className="h-3 w-3 shrink-0 text-cyan-300" />
                              <span className="max-w-[200px] truncate">{ref.file}</span>
                              <span className="text-[#8295A2]">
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
                      className="absolute top-2.5 right-2.5 cursor-pointer rounded-[8px] border border-transparent p-1.5 text-[#8295A2] opacity-75 transition-all hover:border-[#344956] hover:bg-[#263744] hover:text-[#FFF3E5] hover:opacity-100"
                      title="Copy response"
                      aria-label="Copy response"
                    >
                      <CrossfadeIcon stateKey={copiedIdx === i ? "copied" : "copy"}>
                        {copiedIdx === i ? (
                          <Check className="h-3.5 w-3.5 text-emerald-300" />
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
                <span className="mb-1 text-[10.5px] font-semibold tracking-wider text-[#8295A2] uppercase">
                  Minus One AI
                </span>
                <div className="w-72 space-y-2 rounded-[12px] border border-[#344956] bg-[#071721]/85 p-4">
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-3/5" />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Bar */}
          <div className="flex items-end gap-2.5 border-t border-[#344956]/70 bg-[#071721]/60 px-4 py-3.5 sm:px-5">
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
              className="max-h-32 min-h-[42px] flex-1 resize-none rounded-[10px] border border-[#344956] bg-[#0C1E2A] px-3.5 py-2.5 text-xs text-[#FFF3E5] placeholder:text-[#8295A2] focus:border-[#A9B8C2]/65 focus:outline-none"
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
