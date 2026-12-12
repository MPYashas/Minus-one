import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
  FolderTree,
  Workflow,
  Route,
  GitFork,
  ArrowRightLeft,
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
} from "lucide-react";
import Overview from "./views/Overview";
import RepoExplorer from "./views/RepoExplorer";
import ArchView from "./views/ArchView";
import WorkflowExplorer from "./views/WorkflowExplorer";
import DataFlowExplorer from "./views/DataFlowExplorer";
import AIAssistant from "./views/AIAssistant";
import ChangeImpact from "./views/ChangeImpact";
import CodeHealth from "./views/CodeHealth";
import DetailView from "./views/DetailView";
import SourceViewer from "./SourceViewer";
import Logo from "./Logo";
import { Badge, Button } from "./ui/Primitives";
import { getFileIndex, resolveSymbolNavigation } from "../api";
import {
  buildLocalSymbolFallback,
  pushNavigationHistory,
} from "../utils/symbolNavigation";

const NAV_ITEMS = [
  { id: "overview", icon: LayoutDashboard, label: "Repository Overview" },
  { id: "explorer", icon: FolderTree, label: "Project Explorer" },
  { id: "functions", icon: Workflow, label: "Function Map" },
  { id: "workflows", icon: Route, label: "Workflow Explorer" },
  { id: "dataflow", icon: ArrowRightLeft, label: "Data Flow" },
  { id: "dependencies", icon: GitFork, label: "Dependency Graph" },
  { id: "ai", icon: Sparkles, label: "AI Assistant" },
  { id: "impact", icon: Zap, label: "Change Impact" },
  { id: "health", icon: HeartPulse, label: "Code Health" },
];

const VIEW_TITLES = {
  overview: "Repository Overview",
  explorer: "Project Explorer",
  simplified: "Simplified Map",
  functions: "Function Map",
  workflows: "Workflow Explorer",
  dataflow: "Data Flow Visualization",
  dependencies: "Dependency Graph",
  graph: "Dependency Graph",
  ai: "AI Assistant",
  impact: "Change Impact",
  health: "Code Health",
  detail: "Analysis Breakdown",
};

const GRAPH_VIEWS = new Set(["simplified", "functions", "workflows", "dataflow", "dependencies", "graph"]);

export default function MainLayout({ data, sessionId, onReset, onMeshModeChange }) {
  const [activeView, setActiveView] = useState("overview");
  const [viewParams, setViewParams] = useState({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [selectedDir, setSelectedDir] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileIndex, setFileIndex] = useState(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(true);
  const [viewer, setViewer] = useState(null);
  const [activeSymbolContext, setActiveSymbolContext] = useState(null);
  const [symbolLoading, setSymbolLoading] = useState(false);
  const [focusRequest, setFocusRequest] = useState(null);
  const [navHistory, setNavHistory] = useState({ entries: [], index: -1 });

  // Topbar search popover state with smooth enter/exit
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchClosing, setSearchClosing] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const searchWrapRef = useRef(null);

  const closeSearch = useCallback(() => {
    if (!searchOpen || searchClosing) return;
    setSearchClosing(true);
    window.setTimeout(() => {
      setSearchOpen(false);
      setSearchClosing(false);
    }, 160);
  }, [searchOpen, searchClosing]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        closeSearch();
      }
    };
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchClosing(false);
        setSearchOpen(true);
      } else if (e.key === "Escape" && searchOpen) {
        closeSearch();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [searchOpen, closeSearch]);

  useEffect(() => {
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
          viewParams,
          symbolId: activeSymbolContext?.symbol?.id || null,
          viewerPath: viewer?.path || null,
          viewerLine: viewer?.line || null,
        });
      }
      setActiveView(view);
      setViewParams(params);
      setSidebarOpen(false);
      if (view === "explorer" && params.dir != null) setSelectedDir(params.dir);
    },
    [activeView, viewParams, activeSymbolContext, viewer, recordHistory]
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
        setActiveView("workflows");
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
      setActiveView("workflows");
      setViewParams({ workflowTarget: { ...target, ts: Date.now() } });
      setSidebarOpen(false);
    },
    [activeView, viewParams, activeSymbolContext, viewer, recordHistory]
  );

  const applyHistoryEntry = useCallback(
    (entry) => {
      if (!entry) return;
      setActiveView(entry.view);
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
      <div className="flex min-h-screen items-center justify-center bg-transparent text-sm text-rose-300">
        No analysis data available.
      </div>
    );
  }

  const summary = data.summary || {};
  const viewProps = {
    data,
    sessionId,
    fileIndex,
    fileIndexLoading,
    selectedDir,
    onSelectDir: selectDir,
    onNavigate: navigate,
    onOpenFile: openFileAndExplore,
    onViewWorkflow: jumpToWorkflow,
    onNavigateToView: navigateToSymbolView,
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-transparent text-[#FFF3E5]">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#040D13]/70 backdrop-blur-xs lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Glassmorphic Collapsible Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[#A9B8C2]/20 bg-[#0C1E2A]/62 backdrop-blur-2xl transition-[width,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:static ${
          sidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full lg:translate-x-0"
        } ${collapsed ? "w-[74px]" : "w-[250px]"}`}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between border-b border-[#344956]/60 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo size={26} />
            <div
              className={`min-w-0 transition-all duration-200 ${
                collapsed ? "w-0 overflow-hidden opacity-0" : "opacity-100"
              }`}
            >
              <div className="truncate text-sm font-bold tracking-tight text-[#FFF3E5]">
                Minus One
              </div>
              <div className="truncate text-[10.5px] text-[#8295A2]">
                Code Intelligence
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="hidden cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-all duration-150 hover:bg-[#263744] hover:text-[#FFF3E5] lg:inline-flex"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="inline-flex cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5] lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-1.5 overflow-y-auto px-2.5 py-3.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              activeView === item.id ||
              (item.id === "dependencies" && activeView === "graph");
            return (
              <div key={item.id} className="group relative">
                <button
                  type="button"
                  onClick={() => navigate(item.id)}
                  title={collapsed ? item.label : undefined}
                  className={`relative flex w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 text-left text-[13px] transition-all duration-200 ${
                    collapsed ? "justify-center px-0" : ""
                  } ${
                    active
                      ? "bg-[#344956] font-semibold text-[#FFF3E5] shadow-[0_6px_20px_rgba(2,8,14,0.38),0_0_14px_rgba(52,73,86,0.4)]"
                      : "font-medium text-[#A9B8C2] hover:bg-[#263744]/85 hover:text-[#FFF3E5]"
                  }`}
                >
                  <span
                    className={`absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-[#FFF3E5] transition-all duration-200 ${
                      active ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0"
                    }`}
                  />
                  <Icon
                    className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:scale-105"
                    strokeWidth={active ? 2.1 : 1.75}
                  />
                  {!collapsed && (
                    <span className="truncate transition-opacity duration-200">
                      {item.label}
                    </span>
                  )}
                </button>

                {collapsed && (
                  <div className="mo-glass-hud pointer-events-none absolute top-1/2 left-full z-[80] ml-2.5 -translate-y-1/2 translate-x-1 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-[#FFF3E5] opacity-0 transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100">
                    {item.label}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="border-t border-[#344956]/60 p-3">
          <button
            type="button"
            onClick={onReset}
            title={collapsed ? "Analyze Another Repo" : undefined}
            className={`flex w-full cursor-pointer items-center gap-2 rounded-[10px] border border-[#344956]/80 bg-[#071721]/60 px-3 py-2 text-xs font-semibold text-[#A9B8C2] transition-all duration-200 hover:border-[#A9B8C2]/45 hover:bg-[#263744] hover:text-[#FFF3E5] ${
              collapsed ? "justify-center px-0" : ""
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Analyze Another Repo</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Consistent Glassmorphic Top Navigation Bar */}
        <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#A9B8C2]/20 bg-[#0C1E2A]/58 px-4 backdrop-blur-2xl sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/70 p-1.5 text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="truncate text-sm font-semibold text-[#FFF3E5]">
              {VIEW_TITLES[activeView] || "Minus One"}
            </div>
            {(canGoBack || canGoForward) && (
              <div className="hidden items-center gap-1 sm:flex">
                <button
                  type="button"
                  onClick={handleGoBack}
                  disabled={!canGoBack}
                  title="Navigate back"
                  aria-label="Navigate back"
                  className="cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/65 p-1 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5] disabled:pointer-events-none disabled:opacity-35"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleGoForward}
                  disabled={!canGoForward}
                  title="Navigate forward"
                  aria-label="Navigate forward"
                  className="cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/65 p-1 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5] disabled:pointer-events-none disabled:opacity-35"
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
                className="hidden cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#496373]/75 bg-[#344956]/45 px-2 py-0.5 text-[11px] font-medium text-[#FFF3E5] transition-colors hover:bg-[#344956] 2xl:inline-flex"
              >
                <Code2 className="h-3 w-3 text-[#6EA8C7]" />
                <span className="mo-code max-w-[140px] truncate">
                  {activeSymbolContext.symbol.name}
                </span>
              </button>
            )}
            <div className="hidden items-center gap-1.5 xl:flex">
              <Badge tone="neutral">{(summary.file_count ?? 0).toLocaleString()} files</Badge>
              <Badge tone="neutral">{(summary.function_count ?? 0).toLocaleString()} functions</Badge>
              {(summary.languages || []).slice(0, 2).map((lang) => (
                <Badge key={lang} tone="ui">
                  {lang}
                </Badge>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Search Popover */}
            <div ref={searchWrapRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  if (searchOpen) closeSearch();
                  else {
                    setSearchClosing(false);
                    setSearchOpen(true);
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-[#344956] bg-[#071721]/65 px-3 py-1.5 text-xs text-[#A9B8C2] transition-all duration-150 hover:border-[#A9B8C2]/45 hover:bg-[#263744] hover:text-[#FFF3E5]"
                title="Quick jump to file or symbol (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Quick Jump…</span>
                <kbd className="hidden rounded border border-[#344956] bg-[#0C1E2A] px-1.5 py-0.5 text-[10px] text-[#8295A2] md:inline">
                  Ctrl K
                </kbd>
              </button>

              {searchOpen && (
                <div
                  className={`${
                    searchClosing ? "mo-popover-exit" : "mo-popover-enter"
                  } mo-glass-hud absolute right-0 mt-2 w-80 overflow-hidden p-2 sm:w-96`}
                >
                  <div className="relative flex items-center border-b border-[#344956]/70 pb-2">
                    <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#8295A2]" />
                    <input
                      autoFocus
                      value={quickQuery}
                      onChange={(e) => setQuickQuery(e.target.value)}
                      placeholder="Jump to file, class, or function…"
                      className="w-full rounded-[8px] bg-[#071721]/80 py-1.5 pr-3 pl-8 text-xs text-[#FFF3E5] placeholder:text-[#8295A2] focus:outline-none"
                    />
                  </div>
                  <div className="mt-1.5 max-h-72 space-y-1 overflow-y-auto">
                    {quickResults.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-[#8295A2]">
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
                        return (
                          <button
                            key={`${item.kind}-${item.sub}-${item.label}-${idx}`}
                            type="button"
                            onClick={() => {
                              closeSearch();
                              setQuickQuery("");
                              if (item.path) {
                                openFileAndExplore(item.path, item.line);
                              } else if (item.id) {
                                navigate("impact", { nodeId: item.id });
                              }
                            }}
                            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#263744]"
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0 text-[#A9B8C2]" />
                            <div className="min-w-0 flex-1">
                              <div className="mo-code truncate text-xs font-semibold text-[#FFF3E5]">
                                {item.label}
                              </div>
                              <div className="mo-code truncate text-[10.5px] text-[#8295A2]">
                                {item.sub}
                              </div>
                            </div>
                            <Badge tone="neutral">{item.kind}</Badge>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {activeView !== "ai" && (
              <Button size="sm" variant="ghost" onClick={() => navigate("ai")}>
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ask AI</span>
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Repo</span>
            </Button>
          </div>
        </header>

        {/* Active View (keyed for smooth page transition) */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
          <div
            key={`${activeView}-${viewParams.type || ""}`}
            className="mo-view-enter flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {activeView === "overview" && <Overview {...viewProps} />}
            {activeView === "explorer" && (
              <RepoExplorer
                {...viewProps}
                selectedFile={selectedFile}
                setSelectedFile={setSelectedFile}
              />
            )}
            {activeView === "simplified" && (
              <ArchView
                {...viewProps}
                defaultTab="simplified"
                activeSymbolContext={activeSymbolContext}
                symbolLoading={symbolLoading}
                focusRequest={focusRequest}
                simplificationScope={viewParams.simplificationScope}
                onSelectDiagramNode={handleSelectDiagramNode}
                onSelectSymbolId={(symId, node) => syncSymbolById(symId, node)}
                onClearSelection={() => setActiveSymbolContext(null)}
                onSelectRelatedSymbol={handleSelectRelatedSymbol}
              />
            )}
            {activeView === "functions" && (
              <ArchView
                {...viewProps}
                defaultTab="knowledge"
                activeSymbolContext={activeSymbolContext}
                symbolLoading={symbolLoading}
                focusRequest={focusRequest}
                onSelectDiagramNode={handleSelectDiagramNode}
                onSelectSymbolId={(symId, node) => syncSymbolById(symId, node)}
                onClearSelection={() => setActiveSymbolContext(null)}
                onSelectRelatedSymbol={handleSelectRelatedSymbol}
              />
            )}
            {activeView === "workflows" && (
              <WorkflowExplorer
                {...viewProps}
                initialTarget={viewParams.workflowTarget}
                activeSymbolContext={activeSymbolContext}
                onSelectSymbolId={(symId, node) => syncSymbolById(symId, node)}
              />
            )}
            {activeView === "dataflow" && (
              <DataFlowExplorer
                {...viewProps}
                activeSymbolContext={activeSymbolContext}
              />
            )}
            {activeView === "dependencies" && (
              <ArchView
                {...viewProps}
                defaultTab="dependencies"
                activeSymbolContext={activeSymbolContext}
                symbolLoading={symbolLoading}
                focusRequest={focusRequest}
                onSelectDiagramNode={handleSelectDiagramNode}
                onSelectSymbolId={(symId, node) => syncSymbolById(symId, node)}
                onClearSelection={() => setActiveSymbolContext(null)}
                onSelectRelatedSymbol={handleSelectRelatedSymbol}
              />
            )}
            {activeView === "graph" && (
              <ArchView
                {...viewProps}
                defaultTab="architecture"
                activeSymbolContext={activeSymbolContext}
                symbolLoading={symbolLoading}
                focusRequest={focusRequest}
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
            {activeView === "health" && <CodeHealth {...viewProps} />}
            {activeView === "detail" && (
              <DetailView
                {...viewProps}
                type={viewParams.type || "files"}
                onSelectDir={(dir) => navigate("explorer", { dir })}
              />
            )}
          </div>
        </main>
      </div>

      {/* Source Viewer Modal */}
      {viewer && (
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
      )}
    </div>
  );
}
