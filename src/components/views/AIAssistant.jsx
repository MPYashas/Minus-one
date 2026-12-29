import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FileCode2,
  FolderGit2,
  MoreHorizontal,
  PanelLeftOpen,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { askAI, clearAIHistory, deleteSavedSession, getAIHistory } from "../../api";
import { Badge, Skeleton } from "../ui/Primitives";
import { InfoButton } from "../ui/ContextualHelp";
import { useToast } from "../ui/ToastProvider";
import {
  buildReferenceResolver,
  resolveSourceReference,
} from "../../utils/aiSourceReferences";
import { toAISelectionPayload } from "../../utils/aiSelectionContext";
import NovaMascot, { NovaAvatar } from "../ai/NovaMascot";
import { NOVA_BUBBLES } from "../../utils/novaEmotionEngine";
import AIMarkdown from "../ai/AIMarkdown";
import ConversationSidebar from "../ai/ConversationSidebar";
import MessageComposer from "../ai/MessageComposer";
import AIEvidencePanel from "../ai/AIEvidencePanel";

// Session-scoped in-memory cache so navigating from AI -> Visualization -> Back
// preserves interactive execution paths and evidence without leaking across workspaces.
const sessionMessagesCache = new Map();

const SUGGESTED_PROMPTS = [
  "Explain this repository.",
  "How does authentication work?",
  "Find important dependencies.",
  "Explain the execution flow.",
  "Identify potential architectural issues.",
  "Trace a function across files.",
];

export default function AIAssistant({
  sessionId,
  data,
  fileIndex,
  repoName = "",
  savedSessions = [],
  onRestoreSession,
  onOpenFile,
  onNavigateToView,
  preloadedContext = null,
  onClearPreloadedContext,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiUnavailable, setAiUnavailable] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);
  const [ambiguousMatch, setAmbiguousMatch] = useState(null);
  const [novaOpen, setNovaOpen] = useState(false);
  const [novaTransient, setNovaTransient] = useState(null); // "excited" | "happy" | "sad" | "surprised" | null
  const [novaBubble, setNovaBubble] = useState(null);
  const [isSleeping, setIsSleeping] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [actionsOpen, setActionsOpen] = useState(false);
  const [customTitles, setCustomTitles] = useState({});

  const feedRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const actionsRef = useRef(null);
  const inactivityTimerRef = useRef(null);
  const novaTimersRef = useRef([]);
  const toast = useToast();

  const clearNovaTimers = useCallback(() => {
    for (const tid of novaTimersRef.current) window.clearTimeout(tid);
    novaTimersRef.current = [];
  }, []);

  useEffect(() => () => clearNovaTimers(), [clearNovaTimers]);

  const triggerNovaState = useCallback(
    (emotion, bubble, emotionMs = 1600, bubbleMs = 2800) => {
      clearNovaTimers();
      setNovaTransient(emotion);
      if (bubble !== undefined) setNovaBubble(bubble);
      if (emotion && emotionMs > 0) {
        novaTimersRef.current.push(
          window.setTimeout(() => setNovaTransient(null), emotionMs)
        );
      }
      if (bubble && bubbleMs > 0) {
        novaTimersRef.current.push(
          window.setTimeout(() => setNovaBubble(null), bubbleMs)
        );
      }
    },
    [clearNovaTimers]
  );

  const activeContext =
    preloadedContext && preloadedContext.sessionId === sessionId ? preloadedContext : null;

  const referenceResolver = useMemo(
    () => buildReferenceResolver({ sessionId, fileIndex, data }),
    [sessionId, fileIndex, data]
  );

  // Derive NOVA mascot state from live interaction
  const novaState = useMemo(() => {
    if (loading) return "thinking";
    if (novaTransient) return novaTransient;
    if (isSleeping) return "sleeping";
    if (input.trim().length > 0) return "listening";
    return "idle";
  }, [loading, novaTransient, isSleeping, input]);

  // Greet user briefly when AI Assistant opens
  useEffect(() => {
    triggerNovaState("happy", NOVA_BUBBLES.greet, 1600, 3200);
    return () => clearNovaTimers();
  }, [sessionId, triggerNovaState, clearNovaTimers]);

  // Sleepy on inactivity, wake up when user returns
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const INACTIVITY_MS = 35_000;

    const resetInactivity = () => {
      if (inactivityTimerRef.current) window.clearTimeout(inactivityTimerRef.current);
      setIsSleeping((wasSleeping) => {
        if (wasSleeping) {
          triggerNovaState("happy", NOVA_BUBBLES.wake, 1500, 2800);
        }
        return false;
      });
      if (!loading) {
        inactivityTimerRef.current = window.setTimeout(() => {
          setIsSleeping(true);
          setNovaBubble(NOVA_BUBBLES.sleepy);
        }, INACTIVITY_MS);
      }
    };

    resetInactivity();
    window.addEventListener("pointerdown", resetInactivity, { passive: true });
    window.addEventListener("keydown", resetInactivity, { passive: true });
    return () => {
      if (inactivityTimerRef.current) window.clearTimeout(inactivityTimerRef.current);
      window.removeEventListener("pointerdown", resetInactivity);
      window.removeEventListener("keydown", resetInactivity);
    };
  }, [loading, triggerNovaState]);

  // Load persisted conversation history for active session (or restore cached evidence)
  useEffect(() => {
    let cancelled = false;
    setAmbiguousMatch(null);
    if (!sessionId) {
      setMessages([]);
      return undefined;
    }

    const cached = sessionMessagesCache.get(sessionId);
    if (cached && cached.length > 0) {
      setMessages(cached);
    } else {
      setMessages([]);
    }

    getAIHistory(sessionId)
      .then((res) => {
        if (cancelled) return;
        const turns = Array.isArray(res?.history) ? res.history : [];
        if (turns.length > 0 && (!cached || cached.length !== turns.length)) {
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
    if (sessionId && messages.length > 0) {
      sessionMessagesCache.set(sessionId, messages);
    }
  }, [sessionId, messages]);

  // Close actions menu on outside click
  useEffect(() => {
    const onDocClick = (e) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target)) {
        setActionsOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Intelligent scroll: only follow bottom if user hasn't intentionally scrolled up
  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance < 96;
  }, []);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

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

  const sendMessage = useCallback(
    async (text, { skipUserAppend = false } = {}) => {
      const question = String(text || "").trim();
      if (!question || loading) return;

      isNearBottomRef.current = true;
      if (!skipUserAppend) {
        setMessages((prev) => [...prev, { role: "user", content: question }]);
        setInput("");
      }
      setIsSleeping(false);
      triggerNovaState("excited", NOVA_BUBBLES.thinking, 0, 0);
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
            execution_paths: Array.isArray(res.execution_paths) ? res.execution_paths : [],
            workflow_evidence: Array.isArray(res.workflow_evidence) ? res.workflow_evidence : [],
            dataflow_evidence: Array.isArray(res.dataflow_evidence) ? res.dataflow_evidence : [],
            relationship_evidence: Array.isArray(res.relationship_evidence) ? res.relationship_evidence : [],
          },
        ]);
        triggerNovaState(
          "happy",
          res.execution_paths?.length
            ? NOVA_BUBBLES.connection
            : res.references?.length
            ? NOVA_BUBBLES.found
            : NOVA_BUBBLES.excited,
          1800,
          2800
        );
      } catch (err) {
        const isUnconfigured = err.message?.includes("not configured");
        if (isUnconfigured) setAiUnavailable(true);
        triggerNovaState("concerned", null, 2600, 0);
        toast.error(err.message || "AI request failed");
        setMessages((prev) => [
          ...prev,
          { role: "error", content: err.message, retryQuestion: question },
        ]);
        window.setTimeout(() => setNovaTransient(null), 2600);
      } finally {
        setLoading(false);
      }
    },
    [loading, activeContext, sessionId, toast, triggerNovaState]
  );

  const handleClearConversation = useCallback(() => {
    setMessages([]);
    if (sessionId) sessionMessagesCache.delete(sessionId);
    setAmbiguousMatch(null);
    setActionsOpen(false);
    clearAIHistory(sessionId).catch(() => {});
    toast.info("Started a fresh conversation");
  }, [sessionId, toast]);

  const handleRegenerate = useCallback(
    (msgIndex) => {
      if (loading) return;
      for (let i = msgIndex - 1; i >= 0; i -= 1) {
        if (messages[i]?.role === "user") {
          const promptText = messages[i].content;
          setMessages((prev) => prev.slice(0, msgIndex));
          sendMessage(promptText, { skipUserAppend: true });
          return;
        }
      }
    },
    [loading, messages, sendMessage]
  );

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

  const firstUserMsg = messages.find((m) => m.role === "user")?.content;
  const activeTitle = firstUserMsg
    ? firstUserMsg.slice(0, 44) + (firstUserMsg.length > 44 ? "…" : "")
    : "";

  const engineLabel = aiUnavailable
    ? "Unconfigured"
    : loading
    ? "Thinking…"
    : "Ready";

  return (
    <div className="mo-view-enter relative flex h-full min-h-0 overflow-hidden bg-[#0B0F14]">
      {/* Desktop / Mobile Collapsible Conversation Sidebar */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#0B0F14]/70 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      <div
        className={`${
          sidebarOpen ? "fixed inset-y-0 left-0 z-40 flex lg:static lg:z-auto" : "hidden"
        } h-full`}
      >
        <ConversationSidebar
          open={sidebarOpen}
          sessionId={sessionId}
          repoName={repoName}
          savedSessions={savedSessions}
          activeTitle={activeTitle}
          customTitles={customTitles}
          messageCount={messages.length}
          onNewConversation={handleClearConversation}
          onSelectSession={(targetSid) => {
            onRestoreSession?.(targetSid);
            if (typeof window !== "undefined" && window.innerWidth < 1024) {
              setSidebarOpen(false);
            }
          }}
          onRenameSession={(sid, title) =>
            setCustomTitles((prev) => ({ ...prev, [sid]: title }))
          }
          onDeleteSession={(sid, isCurr) => {
            if (isCurr) {
              handleClearConversation();
            } else {
              deleteSavedSession(sid)
                .then(() => toast.success("Saved session deleted"))
                .catch((err) => toast.error(err.message || "Failed to delete session"));
            }
          }}
          onClose={() => setSidebarOpen(false)}
        />
      </div>

      {/* Main Conversational Column */}
      <div data-nova-zone="true" className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Conversation Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#1C242E] bg-[#0B0F14]/95 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="cursor-pointer rounded-[8px] border border-[#232D3A] bg-[#11161D] p-1.5 text-[#8B949E] transition-colors hover:border-[#2EA09E]/60 hover:text-[#E6EDF3]"
                title="Open conversation history"
                aria-label="Open conversation history"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}

            <NovaMascot
              state={novaState}
              speechBubble={novaBubble}
              repoName={repoName}
              open={novaOpen}
              onTogglePanel={() => setNovaOpen((v) => !v)}
              onClosePanel={() => setNovaOpen(false)}
              onDismissBubble={() => setNovaBubble(null)}
              onSelectPrompt={(q) => sendMessage(q)}
            />

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-[#E6EDF3]">
                  AI Assistant
                </h1>
                <InfoButton helpId="ai-feature" size="sm" />
                <Badge tone={aiUnavailable ? "amber" : loading ? "sky" : "emerald"}>
                  {engineLabel}
                </Badge>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#6E7681]">
                {repoName && (
                  <span className="inline-flex items-center gap-1 truncate text-[#8B949E]">
                    <FolderGit2 className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                    <span className="truncate">{repoName}</span>
                  </span>
                )}
                {activeContext && (
                  <span className="hidden items-center gap-1 text-[#2EA09E] sm:inline-flex">
                    <span>·</span>
                    <span className="mo-code truncate">{activeContext.elementName}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="relative flex shrink-0 items-center gap-1.5" ref={actionsRef}>
            <button
              type="button"
              onClick={() => setActionsOpen((v) => !v)}
              className="cursor-pointer rounded-[8px] border border-[#232D3A] bg-[#11161D] p-1.5 text-[#8B949E] transition-colors hover:border-[#2EA09E]/60 hover:text-[#E6EDF3]"
              aria-label="Conversation actions"
              aria-expanded={actionsOpen}
              title="Conversation actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {actionsOpen && (
              <div
                role="menu"
                className="mo-view-enter absolute top-full right-0 z-30 mt-1.5 w-48 rounded-[10px] border border-[#232D3A] bg-[#11161D] p-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleClearConversation}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs text-[#E6EDF3] hover:bg-[#171E27]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#2EA09E]" />
                  <span>New Conversation</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActionsOpen(false);
                    setSidebarOpen((v) => !v);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                  <span>{sidebarOpen ? "Hide History" : "Show History"}</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {aiUnavailable && (
          <div className="mx-auto mt-3 w-full max-w-3xl px-4 sm:px-6">
            <div className="rounded-[10px] border border-[#232D3A] bg-[#11161D] px-4 py-3 text-xs text-[#E6EDF3]">
              <div className="font-semibold">AI assistant is not configured</div>
              <p className="mt-1 text-[#8B949E]">
                Set <code className="mo-code font-semibold">GEMINI_API_KEY</code> or{" "}
                <code className="mo-code font-semibold">OPENAI_API_KEY</code> in{" "}
                <code className="mo-code font-semibold">.env</code> and restart the backend.
              </p>
            </div>
          </div>
        )}

        {/* Main Message Feed */}
        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          className="flex-1 overflow-y-auto px-4 py-6 sm:px-6"
        >
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.length === 0 && !loading && (
              <div className="flex flex-col items-center justify-center py-10 text-center sm:py-16">
                <NovaAvatar state={novaState} size={52} className="mb-4" />
                <h2 className="text-xl font-bold tracking-tight text-[#E6EDF3] sm:text-2xl">
                  Your codebase. Understood.
                </h2>
                <p className="mt-2 max-w-lg text-[13.5px] leading-relaxed text-[#8B949E]">
                  Explore architecture, trace dependencies, understand execution flows and ask anything about{" "}
                  {repoName ? (
                    <span className="font-medium text-[#E6EDF3]">{repoName}</span>
                  ) : (
                    "your repository"
                  )}
                  .
                </p>

                <div className="mt-7 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
                  {SUGGESTED_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="group flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[#232D3A] bg-[#11161D]/80 px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#C9D1D9] transition-all hover:border-[#2EA09E]/60 hover:bg-[#171E27] hover:text-[#E6EDF3]"
                    >
                      <span className="truncate">{q}</span>
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#6E7681] transition-colors group-hover:text-[#2EA09E]" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => {
              if (msg.role === "user") {
                return (
                  <div key={i} className="mo-view-enter flex justify-end">
                    <div className="max-w-[80%] rounded-[14px] rounded-br-[4px] border border-[#232D3A] bg-[#171E27] px-4 py-2.5 text-[13.5px] leading-relaxed text-[#E6EDF3]">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              if (msg.role === "error") {
                return (
                  <div key={i} className="mo-view-enter flex items-start gap-3">
                    <NovaAvatar state="error" size={28} className="mt-0.5" />
                    <div className="flex-1 rounded-[10px] border border-[#C98B83]/35 bg-[#11161D] px-4 py-3 text-xs text-[#E6EDF3]">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E09B6B]" />
                        <span className="leading-relaxed text-[#C9D1D9]">{msg.content}</span>
                      </div>
                      {msg.retryQuestion && (
                        <button
                          type="button"
                          onClick={() => {
                            setMessages((prev) => prev.filter((_, idx) => idx !== i));
                            sendMessage(msg.retryQuestion, { skipUserAppend: true });
                          }}
                          className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] border border-[#232D3A] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#E6EDF3] hover:border-[#2EA09E]/60 hover:text-[#2EA09E]"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div key={i} className="mo-view-enter group flex items-start gap-3.5">
                  <NovaAvatar state="idle" size={28} className="mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[11.5px] font-semibold text-[#E6EDF3]">NOVA</span>
                      {msg.model && <Badge tone="neutral">{msg.model}</Badge>}
                    </div>

                    <AIMarkdown
                      content={msg.content}
                      resolver={referenceResolver}
                      onRefClick={handleReferenceClick}
                    />

                    <AIEvidencePanel
                      executionPaths={msg.execution_paths}
                      workflowEvidence={msg.workflow_evidence}
                      dataflowEvidence={msg.dataflow_evidence}
                      relationshipEvidence={msg.relationship_evidence}
                      onOpenFile={onOpenFile}
                      onNavigateToView={onNavigateToView}
                      onInvalidRef={(label) =>
                        toast.info(`\`${label}\` is an unresolved or external target.`)
                      }
                    />

                    {msg.references?.length > 0 && (
                      <div className="pt-1.5">
                        <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#6E7681] uppercase">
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
                              className="mo-code inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#232D3A] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#8B949E] transition-colors hover:border-[#2EA09E]/60 hover:bg-[#171E27] hover:text-[#E6EDF3]"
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

                    <div className="flex items-center gap-1 pt-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => copyAnswer(msg.content, i)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[7px] px-2 py-1 text-[11px] text-[#6E7681] transition-colors hover:bg-[#11161D] hover:text-[#E6EDF3]"
                        title="Copy response"
                        aria-label="Copy response"
                      >
                        {copiedIdx === i ? (
                          <>
                            <Check className="h-3 w-3 text-[#2EA09E]" />
                            <span className="text-[#2EA09E]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => handleRegenerate(i)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[7px] px-2 py-1 text-[11px] text-[#6E7681] transition-colors hover:bg-[#11161D] hover:text-[#E6EDF3] disabled:cursor-not-allowed disabled:opacity-40"
                        title="Regenerate response"
                        aria-label="Regenerate response"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Regenerate</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex items-start gap-3.5" aria-live="polite">
                <NovaAvatar state="thinking" size={28} className="mt-0.5" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="flex items-center gap-2 text-[11.5px] font-semibold text-[#8B949E]">
                    <span>NOVA is analyzing</span>
                    <span className="text-[#6EA8C7]">···</span>
                  </div>
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Ambiguous Symbol Disambiguation Bar */}
        {ambiguousMatch && (
          <div className="border-t border-[#232D3A] bg-[#11161D] px-4 py-2.5 sm:px-6">
            <div className="mx-auto max-w-3xl">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#E6EDF3]">
                <span>
                  Multiple matches for{" "}
                  <code className="mo-code text-[#2EA09E]">{ambiguousMatch.label}</code> — select target:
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
          </div>
        )}

        {/* Message Composer */}
        <MessageComposer
          value={input}
          onChange={setInput}
          onSubmit={() => sendMessage(input)}
          loading={loading}
          repoName={repoName}
          activeContext={activeContext}
          onClearContext={onClearPreloadedContext}
        />
      </div>
    </div>
  );
}
