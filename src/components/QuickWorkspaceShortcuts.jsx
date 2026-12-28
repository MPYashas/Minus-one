import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  History,
  FolderOpen,
  ArrowLeftRight,
  PlusCircle,
  Check,
  Loader2,
  X,
} from "lucide-react";
import { useMotion } from "../utils/motionSystem";

function MagneticShortcutButton({
  icon: Icon,
  label,
  collapsed = false,
  active = false,
  disabled = false,
  onClick,
  title,
  testId,
}) {
  const btnRef = useRef(null);
  const iconRef = useRef(null);
  const { prefersReducedMotion, isCoarsePointer, intensity } = useMotion("workspace_shortcut");
  const magneticEnabled =
    !disabled && !prefersReducedMotion && !isCoarsePointer && intensity !== "minimal";

  const handleMouseMove = useCallback(
    (e) => {
      if (!magneticEnabled || !btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const rawDx = (e.clientX - cx) * 0.16;
      const rawDy = (e.clientY - cy) * 0.16;
      const dx = Math.max(-4.5, Math.min(4.5, rawDx));
      const dy = Math.max(-4.5, Math.min(4.5, rawDy));

      btnRef.current.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(1.015)`;
      if (iconRef.current) {
        const idx = Math.max(-1.5, Math.min(1.5, dx * 0.35));
        const idy = Math.max(-1.5, Math.min(1.5, dy * 0.35));
        iconRef.current.style.transform = `translate3d(${idx.toFixed(2)}px, ${idy.toFixed(2)}px, 0)`;
      }
    },
    [magneticEnabled]
  );

  const handleMouseLeave = useCallback(() => {
    if (btnRef.current) btnRef.current.style.transform = "";
    if (iconRef.current) iconRef.current.style.transform = "";
  }, []);

  return (
    <button
      ref={btnRef}
      type="button"
      disabled={disabled}
      onClick={onClick}
      onMouseMove={magneticEnabled ? handleMouseMove : undefined}
      onMouseLeave={magneticEnabled ? handleMouseLeave : undefined}
      title={title || label}
      data-testid={testId}
      style={{
        transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms ease, border-color 150ms ease, color 150ms ease",
      }}
      className={`group flex w-full cursor-pointer items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[11.5px] font-medium focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${
        collapsed ? "justify-center px-0" : ""
      } ${
        active
          ? "border-[#2EA09E]/45 bg-[#2EA09E]/12 text-[#E6EDF3]"
          : "border-[#232D3A]/80 bg-[#0B0F14]/55 text-[#8B949E] hover:border-[#2EA09E]/40 hover:bg-[#171E27]/80 hover:text-[#E6EDF3]"
      }`}
    >
      <span
        ref={iconRef}
        style={{ transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        className="inline-flex shrink-0 items-center justify-center"
      >
        <Icon className={`h-3.5 w-3.5 ${active ? "text-[#2EA09E]" : "text-[#2EA09E]/85"}`} />
      </span>
      {!collapsed && <span className="truncate">{label}</span>}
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
  const [panelMode, setPanelMode] = useState(null); // null | "recent" | "open" | "switch"
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!panelMode) return undefined;
    const onDocDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setPanelMode(null);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") setPanelMode(null);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [panelMode]);

  const openPanel = (mode) => {
    onRefreshSessions?.();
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

  return (
    <div ref={wrapRef} className="relative" data-testid="quick-workspace-shortcuts">
      <div className="mo-glass-level-1 space-y-1 p-2">
        {!collapsed && (
          <div className="px-1 pb-1 text-[10px] font-bold tracking-wider text-[#6E7681] uppercase">
            Quick Workspace
          </div>
        )}

        <MagneticShortcutButton
          icon={History}
          label="Recent Workspaces"
          collapsed={collapsed}
          active={panelMode === "recent"}
          onClick={() => openPanel("recent")}
          title="Recent Workspaces"
          testId="shortcut-recent-workspaces"
        />
        <MagneticShortcutButton
          icon={FolderOpen}
          label="Open Workspace"
          collapsed={collapsed}
          active={panelMode === "open"}
          onClick={() => openPanel("open")}
          title="Open Workspace"
          testId="shortcut-open-workspace"
        />
        <MagneticShortcutButton
          icon={ArrowLeftRight}
          label="Switch Workspace"
          collapsed={collapsed}
          active={panelMode === "switch"}
          onClick={handleSwitchWorkspace}
          title={
            otherSessions.length === 1
              ? `Switch to ${otherSessions[0].repo_name || "other workspace"}`
              : "Switch Workspace"
          }
          testId="shortcut-switch-workspace"
        />
        <MagneticShortcutButton
          icon={PlusCircle}
          label="Analyze Repository"
          collapsed={collapsed}
          onClick={() => {
            setPanelMode(null);
            onAnalyzeRepo?.();
          }}
          title="Analyze Repository"
          testId="shortcut-analyze-repository"
        />
      </div>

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
