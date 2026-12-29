import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  LayoutDashboard,
  FolderTree,
  Network,
  Sparkles,
  Zap,
  HeartPulse,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  RotateCcw,
  Search,
  FileCode2,
  Box,
  Code2,
  ArrowLeft,
  ArrowRight,
  FolderGit2,
} from "lucide-react";
import Overview from "./views/Overview";
import QuickWorkspaceShortcuts from "./QuickWorkspaceShortcuts";
import StaticDotBackground from "./StaticDotBackground";
import minusOneLogo from "../animation-lab/minusone-logo.png";
import { Badge, Skeleton } from "./ui/Primitives";
import { CrossfadeIcon } from "./ui/MotionPrimitives";
import { InfoButton } from "./ui/ContextualHelp";
import { useMotion } from "../utils/motionSystem";
import { getFileIndex, resolveSymbolNavigation } from "../api";
import {
  buildLocalSymbolFallback,
  pushNavigationHistory,
} from "../utils/symbolNavigation";

const RepoExplorer = lazy(() => import("./views/RepoExplorer"));
const ArchView = lazy(() => import("./views/ArchView"));
const AIAssistant = lazy(() => import("./views/AIAssistant"));
const ChangeImpact = lazy(() => import("./views/ChangeImpact"));
const CodeHealth = lazy(() => import("./views/CodeHealth"));
const DetailView = lazy(() => import("./views/DetailView"));
const SourceViewer = lazy(() => import("./SourceViewer"));

function WorkspaceFallback() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
      <Skeleton className="h-72 w-full" />
      {/* Leave Repository Confirmation Modal */}
      {showLeaveConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(11, 15, 20, 0.72)" }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-repo-title"
          onClick={() => setShowLeaveConfirm(false)}
        >
          <div
            className="glass-island-elevated w-full max-w-sm rounded-[12px] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="leave-repo-title"
              className="text-sm font-semibold text-[#E6EDF3]"
            >
              Leave current repository?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#8B949E]">
              Switching to a new repository will close the current analysis session and reset your active view.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLeaveConfirm(false)}
                className="cursor-pointer rounded-[8px] px-3 py-1.5 text-xs font-medium text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLeaveConfirm(false);
                  onReset?.();
                }}
                className="cursor-pointer rounded-[8px] bg-[#2EA09E] px-3.5 py-1.5 text-xs font-bold text-[#0B0F14] transition-colors duration-150 hover:bg-[#38B5B3]"
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const NAV_ITEMS = [
  { id: "overview", icon: LayoutDashboard, label: "Repository Overview" },
  { id: "explorer", icon: FolderTree, label: "Project Explorer" },
  { id: "visuals", icon: Network, label: "Visual Intelligence" },
  { id: "ai", icon: Sparkles, label: "AI Assistant" },
  { id: "impact", icon: Zap, label: "Change Impact" },
  { id: "health", icon: HeartPulse, label: "Code Health" },
];

const VISUAL_TAB_BY_VIEW = {
  visuals: null,
  simplified: "simplified",
  functions: "knowledge",
  knowledge: "knowledge",
  dependencies: "dependencies",
  graph: "architecture",
  architecture: "architecture",
  workflows: "workflows",
  dataflow: "dataflow",
};

const VIEW_TITLES = {
  overview: "Repository Overview",
  explorer: "Project Explorer",
  visuals: "Visual Intelligence",
  simplified: "Visual Intelligence",
  functions: "Visual Intelligence",
  workflows: "Visual Intelligence",
  dataflow: "Visual Intelligence",
  dependencies: "Visual Intelligence",
  graph: "Visual Intelligence",
  ai: "AI Assistant",
  impact: "Change Impact",
  health: "Code Health",
  detail: "Analysis Breakdown",
};

const GRAPH_VIEWS = new Set(["visuals", "simplified", "functions", "workflows", "dataflow", "dependencies", "graph"]);

export default function MainLayout({
  data,
  sessionId,
  preloadedData = null,
  repoName = "",
  repoFullLabel = "",
  repoSourceType = "repo",
  savedSessions = [],
  restoringSessionId = null,
  onRestoreSession,
  onRefreshSessions,
  onReset,
  onMeshModeChange,
}) {
  const [activeView, setActiveView] = useState("overview");
  const [visualTab, setVisualTab] = useState("knowledge");
  const [viewParams, setViewParams] = useState({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const navRef = useRef(null);
  const navItemRefs = useRef({});
  const activeIndicatorRef = useRef(null);
  const indicatorInitializedRef = useRef(false);
  const pageContainerRef = useRef(null);
  const pageFirstRenderRef = useRef(true);
  const [selectedDir, setSelectedDir] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileIndex, setFileIndex] = useState(() => preloadedData?.fileIndex || null);
  const [fileIndexLoading, setFileIndexLoading] = useState(() => !preloadedData?.fileIndex);
  const [viewer, setViewer] = useState(null);
  const [activeSymbolContext, setActiveSymbolContext] = useState(null);
  const [symbolLoading, setSymbolLoading] = useState(false);
  const [focusRequest, setFocusRequest] = useState(null);
  const [navHistory, setNavHistory] = useState({ entries: [], index: -1 });
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  // Topbar expandable Quick Jump search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickActiveIdx, setQuickActiveIdx] = useState(0);
  const searchWrapRef = useRef(null);
  const searchBarRef = useRef(null);
  const searchTriggerRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchFirstRenderRef = useRef(true);

  const { intensity, tier: searchTier, track: trackSearch, prefersReducedMotion, getDuration } = useMotion("quick_jump");

  const activeSidebarId = GRAPH_VIEWS.has(activeView) ? "visuals" : activeView;

  useLayoutEffect(() => {
    const indicator = activeIndicatorRef.current;
    const navEl = navRef.current;
    const targetBtn = navItemRefs.current[activeSidebarId];
    if (!indicator || !navEl || !targetBtn) {
      if (indicator) gsap.set(indicator, { opacity: 0 });
      return;
    }
    const y = targetBtn.offsetTop;
    const height = targetBtn.offsetHeight;
    if (!indicatorInitializedRef.current || prefersReducedMotion || intensity === "minimal") {
      indicatorInitializedRef.current = true;
      gsap.set(indicator, { y, height, opacity: 1 });
      return;
    }
    const dur = Math.max(0.16, Math.min(0.24, getDuration(210) / 1000));
    const tween = gsap.to(indicator, {
      y,
      height,
      opacity: 1,
      duration: dur,
      ease: "power3.out",
    });
    return () => tween.kill();
  }, [activeSidebarId, collapsed, prefersReducedMotion, intensity, getDuration]);

  useLayoutEffect(() => {
    const el = pageContainerRef.current;
    if (!el) return;
    if (pageFirstRenderRef.current) {
      pageFirstRenderRef.current = false;
      return;
    }
    if (prefersReducedMotion || intensity === "minimal") {
      gsap.set(el, { autoAlpha: 1, x: 0 });
      return;
    }
    const dur = Math.max(0.16, Math.min(0.24, getDuration(210) / 1000));
    const tween = gsap.fromTo(
      el,
      { autoAlpha: 0, x: 8 },
      {
        autoAlpha: 1,
        x: 0,
        duration: dur,
        ease: "power2.out",
        clearProps: "transform,opacity,visibility",
      }
    );
    return () => tween.kill();
  }, [activeView, viewParams.type, prefersReducedMotion, intensity, getDuration]);

  const openSearch = useCallback(() => {
    trackSearch();
    setQuickActiveIdx(0);
    setSearchOpen(true);
  }, [trackSearch]);

  const closeSearch = useCallback((restoreFocus = false) => {
    setSearchOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => searchTriggerRef.current?.focus());
    }
  }, []);

  useLayoutEffect(() => {
    const bar = searchBarRef.current;
    if (!bar) return;
    const targetWidth = searchOpen
      ? typeof window !== "undefined" && window.innerWidth < 640
        ? Math.min(200, Math.max(140, window.innerWidth - 210))
        : 276
      : 34;

    if (searchFirstRenderRef.current || prefersReducedMotion || intensity === "minimal") {
      searchFirstRenderRef.current = false;
      gsap.set(bar, { width: targetWidth });
      if (searchOpen) {
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      }
      return;
    }

    const dur = Math.max(0.16, Math.min(0.24, getDuration(210) / 1000));
    const tween = gsap.to(bar, {
      width: targetWidth,
      duration: dur,
      ease: "power2.out",
      onComplete: () => {
        if (searchOpen) searchInputRef.current?.focus();
      },
    });
    return () => tween.kill();
  }, [searchOpen, prefersReducedMotion, intensity, getDuration]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        closeSearch();
      }
    };
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (searchOpen) {
          searchInputRef.current?.focus();
        } else {
          openSearch();
        }
      } else if (e.key === "Escape") {
        if (searchOpen) closeSearch(true);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [searchOpen, openSearch, closeSearch]);

  useEffect(() => {
    if (preloadedData?.fileIndex) {
      setFileIndex(preloadedData.fileIndex);
      setFileIndexLoading(false);
      return;
    }
    let cancelled = false;
    getFileIndex(sessionId)
      .then((res) => {
        if (!cancelled) setFileIndex(res.files || []);
      })
      .catch(() => {
        if (!cancelled) {
          setFileIndex(
            (data.dependency_graph.nodes || [])
              .filter((n) => n.type === "file")
              .map((n) => ({
                path: n.id,
                name: n.label,
                dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
                ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "",
                size: 0,
                language: "text",
                is_code: true,
                is_entry_point: !!n.metadata?.is_entry_point,
                layer: n.metadata?.layer,
              }))
          );
        }
      })
      .finally(() => !cancelled && setFileIndexLoading(false));
    return () => {
      cancelled = true;
    };
  }, [sessionId, data]);

  const recordHistory = useCallback((entry) => {
    setNavHistory((prev) => pushNavigationHistory(prev, entry));
  }, []);

  const navigate = useCallback(
    (view, params = {}, { skipHistory = false } = {}) => {
      if (!skipHistory) {
        recordHistory({
          view: activeView,
          viewParams: activeView === "visuals" ? { ...viewParams, tab: visualTab } : viewParams,
          symbolId: activeSymbolContext?.symbol?.id || null,
          viewerPath: viewer?.path || null,
          viewerLine: viewer?.line || null,
        });
      }
      if (Object.prototype.hasOwnProperty.call(VISUAL_TAB_BY_VIEW, view)) {
        const mappedTab = params.tab || VISUAL_TAB_BY_VIEW[view];
        if (mappedTab) setVisualTab(mappedTab);
        setActiveView("visuals");
        setViewParams(params);
      } else {
        setActiveView(view);
        setViewParams(params);
      }
      setSidebarOpen(false);
      if (view === "explorer" && params.dir != null) setSelectedDir(params.dir);
    },
    [activeView, visualTab, viewParams, activeSymbolContext, viewer, recordHistory]
  );

  useEffect(() => {
    onMeshModeChange?.(GRAPH_VIEWS.has(activeView) ? "graph" : "normal");
    return () => {
      onMeshModeChange?.("normal");
    };
  }, [activeView, onMeshModeChange]);

  const selectDir = useCallback((dir) => {
    setSelectedDir(dir || "");
  }, []);

  const syncSymbolById = useCallback(
    (symbolId, fallbackNode = null) => {
      if (!symbolId) return Promise.resolve(null);
      if (fallbackNode) {
        const local = buildLocalSymbolFallback(data, fallbackNode);
        if (local) setActiveSymbolContext(local);
      }
      setSymbolLoading(true);
      return resolveSymbolNavigation(sessionId, symbolId)
        .then((res) => {
          setActiveSymbolContext(res);
          return res;
        })
        .catch(() => null)
        .finally(() => setSymbolLoading(false));
    },
    [sessionId, data]
  );

  const handleSelectDiagramNode = useCallback(
    (node) => {
      if (!node) return;
      const local = buildLocalSymbolFallback(data, node);
      if (local) setActiveSymbolContext(local);
      const symId =
        node.type === "file"
          ? node.id
          : node.type === "directory"
          ? `dir:${node.id}`
          : node.id;
      syncSymbolById(symId, node);
    },
    [data, syncSymbolById]
  );

  const openFileAndExplore = useCallback(
    (path, line, lineEnd, symbolId) => {
      if (
        typeof document !== "undefined" &&
        document.fullscreenElement &&
        typeof document.exitFullscreen === "function"
      ) {
        document.exitFullscreen().catch(() => {});
      }
      recordHistory({
        view: activeView,
        viewParams,
        symbolId: activeSymbolContext?.symbol?.id || symbolId || null,
        viewerPath: viewer?.path || null,
        viewerLine: viewer?.line || null,
      });
      const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      setSelectedDir(dir);
      setSelectedFile(path);
      setViewer({
        path,
        line: line || null,
        symbolId: symbolId || null,
        highlightRange: line ? { start: line, end: lineEnd || line } : null,
        emphasizeKey: Date.now(),
      });
    },
    [activeView, viewParams, activeSymbolContext, viewer, recordHistory]
  );

  const navigateToSymbolView = useCallback(
    async (targetView, symbolOrContext) => {
      recordHistory({
        view: activeView,
        viewParams,
        symbolId: activeSymbolContext?.symbol?.id || null,
        viewerPath: viewer?.path || null,
        viewerLine: viewer?.line || null,
      });

      let resolved = symbolOrContext;
      const candidateId = symbolOrContext?.symbol?.id || symbolOrContext?.id;
      if (!resolved?.representations && candidateId) {
        resolved = (await syncSymbolById(candidateId)) || resolved;
      } else if (resolved?.representations) {
        setActiveSymbolContext(resolved);
      }

      const viewMap = {
        simplified: "simplified",
        functions: "functions",
        knowledge: "functions",
        dependencies: "dependencies",
        architecture: "graph",
        graph: "graph",
        workflows: "workflows",
        dataflow: "dataflow",
      };
      const destView = viewMap[targetView] || targetView;
      const ts = Date.now();
      setFocusRequest({ view: destView, ts });

      if (destView === "workflows") {
        const wfRep = resolved?.representations?.workflow_explorer;
        setVisualTab("workflows");
        setActiveView("visuals");
        setViewParams({
          workflowTarget: {
            workflowId: wfRep?.workflow_id || undefined,
            nodeId: wfRep?.node_id || undefined,
            file: resolved?.symbol?.file || undefined,
            line: resolved?.symbol?.line_start || undefined,
            functionFqn: resolved?.symbol?.id || candidateId || undefined,
            functionName: resolved?.symbol?.name?.split(".").pop() || undefined,
            ts,
          },
        });
      } else if (Object.prototype.hasOwnProperty.call(VISUAL_TAB_BY_VIEW, destView)) {
        const mappedTab = VISUAL_TAB_BY_VIEW[destView];
        if (mappedTab) setVisualTab(mappedTab);
        setActiveView("visuals");
        setViewParams({});
      } else {
        setActiveView(destView);
        setViewParams({});
      }
      setSidebarOpen(false);
    },
    [activeView, viewParams, activeSymbolContext, viewer, recordHistory, syncSymbolById]
  );

  const handleSelectRelatedSymbol = useCallback(
    async (brief) => {
      if (!brief?.id) return;
      const res = await syncSymbolById(brief.id);
      if (res) {
        setFocusRequest({ view: activeView, ts: Date.now() });
      }
    },
    [syncSymbolById, activeView]
  );

  const jumpToWorkflow = useCallback(
    (target) => {
      recordHistory({
        view: activeView,
        viewParams,
        symbolId: activeSymbolContext?.symbol?.id || target?.functionFqn || null,
        viewerPath: viewer?.path || null,
        viewerLine: viewer?.line || null,
      });
      setVisualTab("workflows");
      setActiveView("visuals");
      setViewParams({ workflowTarget: { ...target, ts: Date.now() } });
      setSidebarOpen(false);
    },
    [activeView, viewParams, activeSymbolContext, viewer, recordHistory]
  );

  const applyHistoryEntry = useCallback(
    (entry) => {
      if (!entry) return;
      if (Object.prototype.hasOwnProperty.call(VISUAL_TAB_BY_VIEW, entry.view)) {
        const mappedTab = entry.viewParams?.tab || VISUAL_TAB_BY_VIEW[entry.view];
        if (mappedTab) setVisualTab(mappedTab);
        setActiveView("visuals");
      } else {
        setActiveView(entry.view);
      }
      setViewParams(entry.viewParams || {});
      if (entry.viewerPath) {
        setViewer({
          path: entry.viewerPath,
          line: entry.viewerLine || null,
          symbolId: entry.symbolId || null,
          highlightRange: entry.viewerLine
            ? { start: entry.viewerLine, end: entry.viewerLine }
            : null,
          emphasizeKey: Date.now(),
        });
      } else {
        setViewer(null);
      }
      if (entry.symbolId) {
        syncSymbolById(entry.symbolId).then((res) => {
          if (res) setFocusRequest({ view: entry.view, ts: Date.now() });
        });
      }
    },
    [syncSymbolById]
  );

  const canGoBack = navHistory.index >= 0;
  const canGoForward = navHistory.index < navHistory.entries.length - 1;

  const handleGoBack = useCallback(() => {
    if (navHistory.index < 0) return;
    const currentSnapshot = {
      view: activeView,
      viewParams,
      symbolId: activeSymbolContext?.symbol?.id || null,
      viewerPath: viewer?.path || null,
      viewerLine: viewer?.line || null,
    };
    const target = navHistory.entries[navHistory.index];
    setNavHistory((prev) => {
      const nextEntries = [...prev.entries];
      if (prev.index === nextEntries.length - 1) {
        nextEntries.push(currentSnapshot);
      }
      return { entries: nextEntries, index: Math.max(-1, prev.index - 1) };
    });
    applyHistoryEntry(target);
  }, [navHistory, activeView, viewParams, activeSymbolContext, viewer, applyHistoryEntry]);

  const handleGoForward = useCallback(() => {
    if (navHistory.index >= navHistory.entries.length - 1) return;
    const nextIdx = navHistory.index + 1;
    const target = navHistory.entries[nextIdx];
    setNavHistory((prev) => ({ ...prev, index: nextIdx }));
    applyHistoryEntry(target);
  }, [navHistory, applyHistoryEntry]);

  const relatedFor = useMemo(() => {
    if (!viewer || !fileIndex) return null;
    const dir = viewer.path.includes("/")
      ? viewer.path.slice(0, viewer.path.lastIndexOf("/"))
      : "";
    const list = fileIndex.filter((f) => (f.dir || "") === dir);
    const meta = fileIndex.find((f) => f.path === viewer.path);
    return { list: list.length ? list : null, isEntry: !!meta?.is_entry_point };
  }, [viewer, fileIndex]);

  const onSelectFromViewer = useCallback((path) => {
    setViewer({ path, line: null });
  }, []);

  const quickResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const files = (fileIndex || [])
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .slice(0, 5)
      .map((f) => ({ kind: "file", label: f.name, sub: f.path, path: f.path }));

    const symbols = (data?.knowledge_graph?.nodes || [])
      .filter(
        (n) =>
          (n.type === "function" || n.type === "class") &&
          (!q || n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q))
      )
      .slice(0, 5)
      .map((n) => ({
        kind: n.type,
        label: n.label,
        sub: n.metadata?.file || n.id,
        id: n.id,
        path: n.metadata?.file,
        line: n.metadata?.line,
      }));

    return [...files, ...symbols].slice(0, 8);
  }, [quickQuery, fileIndex, data]);

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] text-sm text-[#E6EDF3]">
        No analysis data available.
      </div>
    );
  }

  const summary = data.summary || {};
  const viewProps = {
    data,
    sessionId,
    repoName,
    repoFullLabel,
    repoSourceType,
    fileIndex,
    fileIndexLoading,
    selectedDir,
    onSelectDir: selectDir,
    onNavigate: navigate,
    onOpenFile: openFileAndExplore,
    onViewWorkflow: jumpToWorkflow,
    onNavigateToView: navigateToSymbolView,
  };

  const isVisualView = GRAPH_VIEWS.has(activeView);

  return (
    <div
      className={`relative flex h-screen w-full overflow-hidden text-[#E6EDF3] ${
        isVisualView ? "bg-[#0B0F14]" : "bg-transparent"
      }`}
    >
      {!isVisualView && <StaticDotBackground />}
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#0B0F14]/80 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`mo-glass-l1 fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[#1C242E] transition-[width,transform] duration-300 ease-[cubic-bezier(0.34,1.25,0.64,1)] lg:static ${
          sidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full lg:translate-x-0"
        } ${collapsed ? "w-[74px]" : "w-[250px]"}`}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between border-b border-[#1C242E] px-3">
          <button
            type="button"
            onClick={onReset}
            title="Return to MinusOne home"
            aria-label="Return to MinusOne home"
            className="group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[8px] px-1.5 py-1 text-left transition-colors duration-150 hover:bg-[#171E27] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
          >
            {collapsed ? (
              <img
                src={minusOneLogo}
                alt="MinusOne"
                draggable={false}
                className="mx-auto block h-3.5 w-auto bg-transparent object-contain transition-opacity duration-150 group-hover:opacity-90"
              />
            ) : (
              <div className="min-w-0">
                <img
                  src={minusOneLogo}
                  alt="MinusOne"
                  draggable={false}
                  className="block h-5 w-auto bg-transparent object-contain transition-opacity duration-150 group-hover:opacity-90"
                />
                <div className="mt-0.5 truncate text-[10.5px] text-[#6E7681] transition-colors duration-150 group-hover:text-[#8B949E]">
                  Code Intelligence
                </div>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            className="hidden cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] transition-all duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3] lg:inline-flex"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <CrossfadeIcon stateKey={collapsed ? "collapsed" : "expanded"}>
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </CrossfadeIcon>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="inline-flex cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3] lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav ref={navRef} className="relative flex-1 space-y-1.5 overflow-y-auto px-2.5 py-3.5">
          <div
            ref={activeIndicatorRef}
            aria-hidden="true"
            style={{ opacity: 0 }}
            className="pointer-events-none absolute top-0 right-2.5 left-2.5 z-0 rounded-[10px] bg-[rgba(46,160,158,0.12)]"
          >
            <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-[#2EA09E]" />
          </div>

          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSidebarId === item.id;
            return (
              <div
                key={item.id}
                ref={(el) => {
                  if (el) navItemRefs.current[item.id] = el;
                }}
                className="group relative z-10"
              >
                <button
                  type="button"
                  onClick={() => navigate(item.id)}
                  title={collapsed ? item.label : undefined}
                  className={`relative flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 text-left text-[13px] transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${
                    collapsed ? "justify-center px-0" : ""
                  } ${
                    active
                      ? "font-semibold text-[#E6EDF3]"
                      : "font-medium text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? "text-[#2EA09E]" : ""}`}
                    strokeWidth={active ? 2.1 : 1.75}
                  />
                  {!collapsed && (
                    <span className="truncate transition-opacity duration-200">
                      {item.label}
                    </span>
                  )}
                </button>

                {collapsed && (
                  <div className="mo-glass-l3 pointer-events-none absolute top-1/2 left-full z-[80] ml-2.5 -translate-y-1/2 translate-x-1 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-[#E6EDF3] opacity-0 transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100">
                    {item.label}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Quick Workspace Shortcuts */}
        <div className="px-2.5 pb-2.5">
          <QuickWorkspaceShortcuts
            collapsed={collapsed}
            currentSessionId={sessionId}
            savedSessions={savedSessions}
            restoringSessionId={restoringSessionId}
            onRestoreSession={onRestoreSession}
            onRefreshSessions={onRefreshSessions}
            onAnalyzeRepo={() => setShowLeaveConfirm(true)}
          />
        </div>

        {/* Sidebar Footer */}
        <div className="border-t border-[#1C242E] p-3">
          <button
            type="button"
            onClick={() => setShowLeaveConfirm(true)}
            title={collapsed ? "Analyze Another Repo" : undefined}
            className={`flex w-full cursor-pointer items-center gap-2 rounded-[10px] bg-[#171E27] px-3 py-2 text-xs font-semibold text-[#8B949E] transition-colors duration-200 hover:bg-[#1F2936] hover:text-[#E6EDF3] ${
              collapsed ? "justify-center px-0" : ""
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Analyze Another Repo</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Navigation Bar */}
        <header className="glass-island relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#1C242E] px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex cursor-pointer rounded-[8px] bg-[#171E27] p-1.5 text-[#8B949E] hover:text-[#E6EDF3] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="truncate text-sm font-semibold text-[#E6EDF3]">
              {VIEW_TITLES[activeView] || "Minus One"}
            </div>
            {repoName && (
              <div
                className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]"
                title={repoFullLabel && repoFullLabel !== repoName ? `${repoName} (${repoFullLabel})` : repoName}
                data-testid="topbar-repo-identity"
              >
                <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" strokeWidth={1.9} />
                <span className="mo-code max-w-[120px] truncate sm:max-w-[180px] lg:max-w-[220px] xl:max-w-[260px]">
                  {repoName}
                </span>
              </div>
            )}
            {(canGoBack || canGoForward) && (
              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  onClick={handleGoBack}
                  disabled={!canGoBack}
                  title="Navigate back"
                  aria-label="Navigate back"
                  className="cursor-pointer rounded-[8px] bg-[#171E27] p-1 text-[#8B949E] transition-colors hover:text-[#E6EDF3] disabled:pointer-events-none disabled:opacity-35"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleGoForward}
                  disabled={!canGoForward}
                  title="Navigate forward"
                  aria-label="Navigate forward"
                  className="cursor-pointer rounded-[8px] bg-[#171E27] p-1 text-[#8B949E] transition-colors hover:text-[#E6EDF3] disabled:pointer-events-none disabled:opacity-35"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {activeSymbolContext?.symbol && (
              <button
                type="button"
                onClick={() => {
                  const s = activeSymbolContext.symbol;
                  if (s.file) {
                    openFileAndExplore(s.file, s.line_start, s.line_end, s.id);
                  }
                }}
                title="Synchronized active component — click to open source"
                className="hidden cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#171E27] px-2 py-0.5 text-[11px] font-medium text-[#E6EDF3] transition-colors hover:bg-[#1F2936] 2xl:inline-flex"
              >
                <Code2 className="h-3 w-3 text-[#2EA09E]" />
                <span className="mo-code max-w-[140px] truncate">
                  {activeSymbolContext.symbol.name}
                </span>
              </button>
            )}
            <div className="hidden items-center gap-4 text-xs xl:flex">
              <div className="flex items-baseline gap-1.5">
                <span className="font-semibold text-[#E6EDF3] tabular-nums">
                  {(summary.file_count ?? 0).toLocaleString()}
                </span>
                <span className="text-[#6E7681]">files</span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-semibold text-[#E6EDF3] tabular-nums">
                  {(summary.function_count ?? 0).toLocaleString()}
                </span>
                <span className="text-[#6E7681]">functions</span>
              </div>
              {(summary.languages || []).slice(0, 2).map((lang) => (
                <span key={lang} className="text-[#8B949E]">
                  {lang}
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Expandable Quick Jump Search Bar */}
            <div ref={searchWrapRef} className="relative">
              <div
                ref={searchBarRef}
                style={{ width: 34 }}
                className={`flex h-8 items-center overflow-hidden rounded-[10px] transition-colors duration-150 ${
                  searchOpen
                    ? "bg-[#0B0F14]"
                    : "bg-[#171E27] hover:bg-[#1F2936]"
                }`}
              >
                <button
                  ref={searchTriggerRef}
                  type="button"
                  aria-expanded={searchOpen}
                  aria-label={searchOpen ? "Focus Quick Jump search" : "Open Quick Jump search"}
                  title="Quick Jump (Ctrl+K)"
                  onClick={() => {
                    if (!searchOpen) {
                      openSearch();
                    } else {
                      searchInputRef.current?.focus();
                    }
                  }}
                  className="flex h-8 w-[32px] shrink-0 cursor-pointer items-center justify-center text-[#8B949E] transition-colors hover:text-[#E6EDF3] focus-visible:outline-none"
                >
                  <Search className={`h-3.5 w-3.5 ${searchOpen ? "text-[#2EA09E]" : ""}`} />
                </button>

                <input
                  ref={searchInputRef}
                  type="text"
                  tabIndex={searchOpen ? 0 : -1}
                  value={quickQuery}
                  onChange={(e) => {
                    setQuickQuery(e.target.value);
                    setQuickActiveIdx(0);
                  }}
                  onBlur={(e) => {
                    if (!quickQuery.trim() && !searchWrapRef.current?.contains(e.relatedTarget)) {
                      closeSearch();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setQuickActiveIdx((i) => Math.min(quickResults.length - 1, i + 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setQuickActiveIdx((i) => Math.max(0, i - 1));
                    } else if (e.key === "Enter" && quickResults[quickActiveIdx]) {
                      e.preventDefault();
                      const item = quickResults[quickActiveIdx];
                      closeSearch();
                      setQuickQuery("");
                      if (item.path) openFileAndExplore(item.path, item.line);
                      else if (item.id) navigate("impact", { nodeId: item.id });
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      closeSearch(true);
                    }
                  }}
                  placeholder="Jump to file or symbol…"
                  aria-label="Jump to file or symbol"
                  className={`min-w-0 flex-1 bg-transparent pr-1.5 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:outline-none ${
                    searchOpen ? "opacity-100" : "pointer-events-none opacity-0"
                  }`}
                />

                {searchOpen && (
                  <button
                    type="button"
                    aria-label={quickQuery ? "Clear search" : "Close Quick Jump search"}
                    onClick={() => {
                      if (quickQuery) {
                        setQuickQuery("");
                        searchInputRef.current?.focus();
                      } else {
                        closeSearch(true);
                      }
                    }}
                    className="mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {searchOpen && (
                <div
                  role="listbox"
                  aria-label="Quick Jump Results"
                  className="mo-glass-l4 fixed inset-x-3 top-14 z-50 overflow-hidden p-2 shadow-2xl sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-1.5 sm:w-[360px]"
                >
                  <div className="max-h-72 space-y-1 overflow-y-auto">
                    {quickResults.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-[#6E7681]">
                        No matching files or symbols.
                      </div>
                    ) : (
                      quickResults.map((item, idx) => {
                        const Icon =
                          item.kind === "file"
                            ? FileCode2
                            : item.kind === "class"
                            ? Box
                            : Code2;
                        const isSelected = idx === quickActiveIdx;
                        const handlePick = () => {
                          closeSearch();
                          setQuickQuery("");
                          if (item.path) {
                            openFileAndExplore(item.path, item.line);
                          } else if (item.id) {
                            navigate("impact", { nodeId: item.id });
                          }
                        };
                        return (
                          <button
                            key={`${item.kind}-${item.sub}-${item.label}-${idx}`}
                            type="button"
                            onMouseEnter={() => setQuickActiveIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handlePick();
                            }}
                            onClick={(e) => {
                              if (e.detail === 0) handlePick();
                            }}
                            className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors ${
                              isSelected ? "bg-[#11161D]" : "hover:bg-[#11161D]"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0 text-[#8B949E]" />
                            <div className="min-w-0 flex-1">
                              <div className="mo-code truncate text-xs font-semibold text-[#E6EDF3]">
                                {item.label}
                              </div>
                              <div className="mo-code truncate text-[10.5px] text-[#6E7681]">
                                {item.sub}
                              </div>
                            </div>
                            <Badge tone="neutral">{item.kind}</Badge>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between border-t border-[#1C242E] px-1 pt-1.5 text-[10px] text-[#6E7681]">
                    <span>↑↓ navigate · Enter open · Esc close</span>
                    <span className="capitalize">Motion: {searchTier}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active View (GSAP smooth transition) */}
        <main
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
            isVisualView ? "bg-[#0B0F14]" : "bg-transparent"
          }`}
        >
          <div
            ref={pageContainerRef}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <Suspense fallback={<WorkspaceFallback />}>
              {activeView === "overview" && <Overview {...viewProps} />}
              {activeView === "explorer" && (
                <RepoExplorer
                  {...viewProps}
                  selectedFile={selectedFile}
                  setSelectedFile={setSelectedFile}
                />
              )}
              {activeView === "visuals" && (
                <ArchView
                  {...viewProps}
                  preloadedData={preloadedData}
                  defaultTab={visualTab}
                  activeTab={visualTab}
                  onTabChange={setVisualTab}
                  activeSymbolContext={activeSymbolContext}
                  symbolLoading={symbolLoading}
                  focusRequest={focusRequest}
                  simplificationScope={viewParams.simplificationScope}
                  workflowTarget={viewParams.workflowTarget}
                  onSelectDiagramNode={handleSelectDiagramNode}
                  onSelectSymbolId={(symId, node) => syncSymbolById(symId, node)}
                  onClearSelection={() => setActiveSymbolContext(null)}
                  onSelectRelatedSymbol={handleSelectRelatedSymbol}
                />
              )}
              {activeView === "ai" && <AIAssistant {...viewProps} />}
              {activeView === "impact" && (
                <ChangeImpact {...viewProps} initialNodeId={viewParams.nodeId} />
              )}
              {activeView === "health" && (
                <CodeHealth {...viewProps} preloadedHealth={preloadedData?.healthReport} />
              )}
              {activeView === "detail" && (
                <DetailView
                  {...viewProps}
                  type={viewParams.type || "files"}
                  onSelectDir={(dir) => navigate("explorer", { dir })}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Source Viewer Modal */}
      {viewer && (
        <Suspense fallback={null}>
          <SourceViewer
            sessionId={sessionId}
            path={viewer.path}
            initialLine={viewer.line}
            initialSymbolId={viewer.symbolId}
            highlightRange={viewer.highlightRange}
            emphasizeKey={viewer.emphasizeKey}
            related={relatedFor}
            onOpenRelated={onSelectFromViewer}
            onNavigateToView={navigateToSymbolView}
            onSymbolLocated={(ctx) => ctx && setActiveSymbolContext(ctx)}
            canGoBack={canGoBack}
            onBack={handleGoBack}
            onClose={() => setViewer(null)}
          />
        </Suspense>
      )}
      {/* Leave Repository Confirmation Modal */}
      {showLeaveConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(11, 15, 20, 0.72)" }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-repo-title"
          onClick={() => setShowLeaveConfirm(false)}
        >
          <div
            className="glass-island-elevated w-full max-w-sm rounded-[12px] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="leave-repo-title"
              className="text-sm font-semibold text-[#E6EDF3]"
            >
              Leave current repository?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#8B949E]">
              Switching to a new repository will close the current analysis session and reset your active view.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLeaveConfirm(false)}
                className="cursor-pointer rounded-[8px] px-3 py-1.5 text-xs font-medium text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLeaveConfirm(false);
                  onReset?.();
                }}
                className="cursor-pointer rounded-[8px] bg-[#2EA09E] px-3.5 py-1.5 text-xs font-bold text-[#0B0F14] transition-colors duration-150 hover:bg-[#38B5B3]"
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
