import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  History,
  FolderOpen,
  ArrowLeftRight,
  PlusCircle,
  Check,
  Loader2,
  X,
  ChevronUp,
  Layers,
} from "lucide-react";
import { useMotion } from "../utils/motionSystem";

function DropupMenuItem({
  icon: Icon,
  label,
  active = false,
  disabled = false,
  onClick,
  title,
  testId,
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      title={title || label}
      data-testid={testId}
      className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] border px-2.5 py-2 text-left text-[12px] font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${
        active
          ? "border-[#2EA09E]/45 bg-[#2EA09E]/15 text-[#E6EDF3]"
          : "border-transparent bg-transparent text-[#C9D1D9] hover:border-white/[0.06] hover:bg-white/[0.05] hover:text-[#E6EDF3]"
      }`}
    >
      <Icon
        className={`h-3.5 w-3.5 shrink-0 transition-colors ${
          active ? "text-[#2EA09E]" : "text-[#2EA09E]/80 group-hover:text-[#38B5B3]"
        }`}
      />
      <span className="truncate">{label}</span>
    </button>
  );
}

export default function QuickWorkspaceShortcuts({
  collapsed = false,
  currentSessionId = null,
  savedSessions = [],
  restoringSessionId = null,
  onRestoreSession,
  onRefreshSessions,
  onAnalyzeRepo,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [panelMode, setPanelMode] = useState(null); // null | "recent" | "open" | "switch"
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const openedAtRef = useRef(0);
  const { isCoarsePointer, prefersReducedMotion } = useMotion("workspace_shortcut");

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  // Reset menu/popover cleanly when workspace changes
  useEffect(() => {
    clearCloseTimer();
    setMenuOpen(false);
    setPanelMode(null);
  }, [currentSessionId, clearCloseTimer]);

  useEffect(() => {
    if (!menuOpen && !panelMode) return undefined;
    const onDocDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        clearCloseTimer();
        setPanelMode(null);
        setMenuOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        clearCloseTimer();
        setPanelMode(null);
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, panelMode, clearCloseTimer]);

  const handleMouseEnter = useCallback(() => {
    if (isCoarsePointer) return;
    clearCloseTimer();
    if (!menuOpen) {
      openedAtRef.current = Date.now();
      setMenuOpen(true);
    }
  }, [isCoarsePointer, clearCloseTimer, menuOpen]);

  const handleMouseLeave = useCallback(() => {
    if (isCoarsePointer || panelMode) return;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setMenuOpen(false);
    }, 160);
  }, [isCoarsePointer, panelMode, clearCloseTimer]);

  const handleTriggerClick = useCallback(() => {
    clearCloseTimer();
    // Avoid immediate toggle-close if desktop hover just opened the menu
    if (!isCoarsePointer && menuOpen && Date.now() - openedAtRef.current < 260) {
      return;
    }
    setMenuOpen((prev) => {
      if (prev) setPanelMode(null);
      else openedAtRef.current = Date.now();
      return !prev;
    });
  }, [clearCloseTimer, isCoarsePointer, menuOpen]);

  const handleTriggerKeyDown = useCallback(
    (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        clearCloseTimer();
        setMenuOpen((prev) => {
          if (prev) setPanelMode(null);
          return !prev;
        });
      }
    },
    [clearCloseTimer]
  );

  const openPanel = (mode) => {
    clearCloseTimer();
    onRefreshSessions?.();
    setMenuOpen(true);
    setPanelMode((prev) => (prev === mode ? null : mode));
  };

  const otherSessions = useMemo(
    () => (savedSessions || []).filter((s) => s.session_id !== currentSessionId),
    [savedSessions, currentSessionId]
  );

  const handleSwitchWorkspace = () => {
    if (otherSessions.length === 1 && onRestoreSession) {
      onRestoreSession(otherSessions[0].session_id);
      setPanelMode(null);
      setMenuOpen(false);
      return;
    }
    openPanel("switch");
  };

  const visibleSessions = panelMode === "switch" ? otherSessions : savedSessions || [];
  const panelTitle =
    panelMode === "recent"
      ? "Recent Workspaces"
      : panelMode === "open"
      ? "Open Workspace"
      : "Switch Workspace";

  const isExpanded = menuOpen || Boolean(panelMode);

  return (
    <div
      ref={wrapRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative"
      data-testid="quick-workspace-shortcuts"
    >
      {/* Drop-up Menu anchored directly above trigger (pb-1.5 bridges hover gap) */}
      <div
        role="menu"
        aria-label="Quick Workspace menu"
        aria-hidden={!isExpanded}
        data-testid="quick-workspace-dropup"
        className={`absolute bottom-full left-0 z-[85] pb-1.5 ${
          collapsed ? "w-56" : "w-full"
        } ${
          prefersReducedMotion
            ? ""
            : "transition-[opacity,transform] duration-200 ease-out"
        } ${
          isExpanded
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "pointer-events-none translate-y-2 opacity-0"
        }`}
      >
        <div className="mo-foggy-glass-panel space-y-1 rounded-[12px] p-1.5">
          <DropupMenuItem
            icon={History}
            label="Recent Workspaces"
            active={panelMode === "recent"}
            onClick={() => openPanel("recent")}
            title="View recently analyzed workspaces"
            testId="shortcut-recent-workspaces"
          />
          <DropupMenuItem
            icon={FolderOpen}
            label="Open Workspace"
            active={panelMode === "open"}
            onClick={() => openPanel("open")}
            title="Open a saved repository workspace"
            testId="shortcut-open-workspace"
          />
          <DropupMenuItem
            icon={ArrowLeftRight}
            label="Switch Workspace"
            active={panelMode === "switch"}
            onClick={handleSwitchWorkspace}
            title={
              otherSessions.length === 1
                ? `Switch to ${otherSessions[0].repo_name || "other workspace"}`
                : "Switch between saved workspaces"
            }
            testId="shortcut-switch-workspace"
          />
          <div className="my-1 border-t border-[#1C242E]" />
          <DropupMenuItem
            icon={PlusCircle}
            label="Analyze Repository"
            onClick={() => {
              clearCloseTimer();
              setPanelMode(null);
              setMenuOpen(false);
              onAnalyzeRepo?.();
            }}
            title="Upload or link a new repository"
            testId="shortcut-analyze-repository"
          />
        </div>
      </div>

      {/* Compact Horizontal Trigger Bar (collapsed by default) */}
      <button
        ref={triggerRef}
        type="button"
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isExpanded}
        title="Quick Workspace"
        data-testid="quick-workspace-trigger"
        className={`mo-foggy-glass-trigger flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-xs font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${
          collapsed ? "justify-center px-0" : ""
        } ${
          isExpanded
            ? "!border-[#2EA09E]/45 text-[#E6EDF3]"
            : "text-[#9BA5B0] hover:!border-white/[0.1] hover:text-[#E6EDF3]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Layers className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
          {!collapsed && <span className="truncate">Quick Workspace</span>}
        </span>
        {!collapsed && (
          <ChevronUp
            className={`h-3.5 w-3.5 shrink-0 text-[#6E7681] transition-transform duration-150 ${
              isExpanded ? "rotate-180 text-[#2EA09E]" : ""
            }`}
          />
        )}
      </button>

      {/* Level 2 Medium Glass Workspace Picker Popover */}
      {panelMode && (
        <div
          role="dialog"
          aria-label={panelTitle}
          data-testid="workspace-picker-popover"
          className="mo-glass-level-2 absolute bottom-0 left-full z-[90] ml-2.5 w-72 p-3"
        >
          <div className="flex items-center justify-between border-b border-[#232D3A]/80 pb-2">
            <span className="text-xs font-bold text-[#E6EDF3]">{panelTitle}</span>
            <button
              type="button"
              onClick={() => setPanelMode(null)}
              aria-label="Close workspace list"
              className="cursor-pointer rounded p-0.5 text-[#6E7681] hover:bg-[#171E27] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-0.5">
            {visibleSessions.length === 0 ? (
              <div className="px-2 py-4 text-center text-[11px] text-[#6E7681]">
                {panelMode === "switch"
                  ? "No other saved workspaces available yet."
                  : "No saved workspaces found."}
              </div>
            ) : (
              visibleSessions.map((s) => {
                const isCurrent = s.session_id === currentSessionId;
                const isRestoring = restoringSessionId === s.session_id;
                return (
                  <button
                    key={s.session_id}
                    type="button"
                    disabled={isCurrent || Boolean(restoringSessionId)}
                    onClick={() => {
                      if (!isCurrent) {
                        onRestoreSession?.(s.session_id);
                        setPanelMode(null);
                        setMenuOpen(false);
                      }
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-left text-xs transition-colors ${
                      isCurrent
                        ? "border-[#2EA09E]/45 bg-[#2EA09E]/12 text-[#E6EDF3]"
                        : "border-transparent bg-[#0B0F14]/55 text-[#CBD5E1] hover:border-[#232D3A] hover:bg-[#171E27]"
                    } disabled:cursor-default`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="mo-code truncate font-semibold">
                        {s.repo_name || "Repository"}
                      </div>
                      <div className="truncate text-[10px] text-[#6E7681]">
                        {(s.file_count ?? 0).toLocaleString()} files
                        {s.source_type ? ` · ${s.source_type}` : ""}
                      </div>
                    </div>
                    {isRestoring ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2EA09E]" />
                    ) : isCurrent ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
