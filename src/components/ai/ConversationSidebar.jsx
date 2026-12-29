import React, { useMemo, useState } from "react";
import {
  Check,
  MessageSquarePlus,
  Pencil,
  Search,
  Trash2,
  X,
  PanelLeftClose,
} from "lucide-react";

function formatRelativeTime(isoOrNum) {
  if (!isoOrNum) return "Active";
  const ts = typeof isoOrNum === "number" ? isoOrNum * 1000 : Date.parse(isoOrNum);
  if (!Number.isFinite(ts)) return "Saved";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * Collapsible conversation history sidebar backed by the active session and
 * saved workspace sessions.
 */
export default function ConversationSidebar({
  open = true,
  sessionId,
  repoName = "",
  savedSessions = [],
  activeTitle = "",
  customTitles = {},
  messageCount = 0,
  onNewConversation,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onClose,
}) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const items = useMemo(() => {
    const map = new Map();
    if (sessionId) {
      map.set(sessionId, {
        session_id: sessionId,
        title:
          customTitles[sessionId] ||
          activeTitle ||
          (repoName ? `${repoName} · Current` : "Current Conversation"),
        subtitle: repoName || "Active workspace",
        updated_at: Date.now() / 1000,
        isCurrent: true,
        messageCount,
      });
    }
    for (const s of savedSessions || []) {
      if (!s?.session_id) continue;
      const isCurr = s.session_id === sessionId;
      const existing = map.get(s.session_id);
      map.set(s.session_id, {
        session_id: s.session_id,
        title:
          customTitles[s.session_id] ||
          (isCurr && activeTitle) ||
          s.repo_name ||
          existing?.title ||
          "Saved Workspace",
        subtitle: s.repo_name || existing?.subtitle || "Saved session",
        updated_at: s.created_at || existing?.updated_at,
        isCurrent: isCurr,
        messageCount: isCurr ? messageCount : null,
      });
    }
    const q = query.trim().toLowerCase();
    return Array.from(map.values()).filter(
      (item) =>
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
    );
  }, [sessionId, repoName, savedSessions, activeTitle, customTitles, messageCount, query]);

  if (!open) return null;

  return (
    <aside
      aria-label="Conversation history"
      className="flex h-full w-68 shrink-0 flex-col border-r border-[#232D3A]/85 bg-[#0B0F14]/95"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#1C242E] px-3.5 py-3">
        <button
          type="button"
          onClick={onNewConversation}
          className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-[9px] border border-[#2EA09E]/45 bg-[#2EA09E]/12 px-3 py-1.5 text-xs font-semibold text-[#E6EDF3] transition-colors hover:border-[#2EA09E]/80 hover:bg-[#2EA09E]/20"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 text-[#2EA09E]" />
          <span>New Conversation</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-[8px] p-1.5 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
          title="Collapse history sidebar"
          aria-label="Collapse history sidebar"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>

      <div className="px-3 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            className="w-full rounded-[8px] border border-[#232D3A] bg-[#11161D] py-1.5 pr-7 pl-8 text-[11.5px] text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#2EA09E]/65 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-[#6E7681] hover:text-[#E6EDF3]"
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-3">
        {items.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11.5px] text-[#6E7681]">
            No matching conversations
          </div>
        ) : (
          items.map((item) => {
            const isEditing = editingId === item.session_id;
            const isConfirmingDelete = confirmDeleteId === item.session_id;

            return (
              <div
                key={item.session_id}
                className={`group rounded-[9px] border px-2.5 py-2 transition-colors ${
                  item.isCurrent
                    ? "border-[#2EA09E]/45 bg-[#11161D]"
                    : "border-transparent hover:border-[#232D3A] hover:bg-[#11161D]/70"
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = draftTitle.trim();
                      if (clean) onRenameSession?.(item.session_id, clean);
                      setEditingId(null);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      autoFocus
                      className="min-w-0 flex-1 rounded border border-[#2EA09E]/60 bg-[#0B0F14] px-2 py-1 text-[11.5px] text-[#E6EDF3] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="cursor-pointer rounded p-1 text-[#2EA09E] hover:bg-[#171E27]"
                      aria-label="Save title"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="cursor-pointer rounded p-1 text-[#6E7681] hover:bg-[#171E27]"
                      aria-label="Cancel rename"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!item.isCurrent) onSelectSession?.(item.session_id);
                      }}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div className="truncate text-[12px] font-medium text-[#E6EDF3]">
                        {item.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[#6E7681]">
                        <span className="truncate">{item.subtitle}</span>
                        <span>·</span>
                        <span className="shrink-0">{formatRelativeTime(item.updated_at)}</span>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.session_id);
                          setDraftTitle(item.title);
                          setConfirmDeleteId(null);
                        }}
                        className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                        title="Rename conversation"
                        aria-label={`Rename ${item.title}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>

                      {isConfirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteSession?.(item.session_id, item.isCurrent);
                          }}
                          className="cursor-pointer rounded bg-[#C98B83]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#E09B6B] hover:bg-[#C98B83]/30"
                          title="Confirm clear/delete"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.session_id)}
                          className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E09B6B]"
                          title={item.isCurrent ? "Clear conversation" : "Delete conversation"}
                          aria-label={`Delete ${item.title}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
