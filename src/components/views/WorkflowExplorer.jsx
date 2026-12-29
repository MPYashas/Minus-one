import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  Route,
  Search,
  Filter,
  Layers,
  AlertTriangle,
  FileCode2,
  ArrowRight,
  ArrowLeft,
  GitBranch,
  Activity,
  ExternalLink,
  Code2,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Info,
  Sparkles,
  Workflow,
  GitFork,
} from "lucide-react";
import { getSourceFile, getWorkflowDetail, getWorkflowNode, getWorkflows } from "../../api";
import WorkflowCanvas from "../WorkflowCanvas";
import { Badge, Button, Card, EmptyState, Skeleton } from "../ui/Primitives";
import AskAIButton from "../ui/AskAIButton";
import { InfoButton } from "../ui/ContextualHelp";
import { CrossfadeIcon, MaskReveal, SegmentedPillControl, ToggleSwitch } from "../ui/MotionPrimitives";
import SmartDropdown from "../ui/SmartDropdown";
import { useMotion } from "../../utils/motionSystem";
import { highlightCode } from "../../utils/highlight";
import { filterWorkflowGraph } from "../../utils/workflowLayout";

const ABSTRACTION_LEVELS = [
  { id: "high", label: "High-Level", hint: "Major operations & module calls" },
  { id: "function", label: "Function-Level", hint: "Functions, calls, errors & returns" },
  { id: "detail", label: "Detailed", hint: "Branches, loops & execution steps" },
];

const NODE_FILTERS = [
  { id: "all", label: "All Nodes" },
  { id: "calls", label: "Calls" },
  { id: "conditions", label: "Conditions" },
  { id: "loops", label: "Loops" },
  { id: "errors", label: "Errors" },
  { id: "transforms", label: "Data Flow" },
];

const ENTRY_KIND_META = {
  api_endpoint: { label: "API Endpoint", tone: "sky" },
  main_entry: { label: "Entry Point", tone: "amber" },
  orchestrator: { label: "Orchestrator", tone: "emerald" },
  business_operation: { label: "Operation", tone: "ui" },
  public_operation: { label: "Public Func", tone: "neutral" },
};

function findMatchingNode(nodes, target) {
  if (!nodes?.length || !target) return null;
  const { file, line, functionFqn, functionName } = target;

  if (functionFqn) {
    const byFqn =
      nodes.find((n) => n.metadata?.callee_fqn === functionFqn) ||
      nodes.find((n) => n.function === functionFqn && n.type !== "start" && n.type !== "end");
    if (byFqn) return byFqn;
  }

  if (file && line != null) {
    const lineMatch = nodes
      .filter(
        (n) =>
          n.file === file &&
          n.line_start != null &&
          line >= n.line_start &&
          line <= (n.line_end || n.line_start) &&
          n.type !== "start" &&
          n.type !== "end"
      )
      .sort(
        (a, b) =>
          (a.line_end - a.line_start) - (b.line_end - b.line_start)
      )[0];
    if (lineMatch) return lineMatch;

    // Nearest node in that file
    const fileNodes = nodes
      .filter((n) => n.file === file && n.line_start != null && n.type !== "start" && n.type !== "end")
      .sort((a, b) => Math.abs(a.line_start - line) - Math.abs(b.line_start - line));
    if (fileNodes[0]) return fileNodes[0];
  }

  if (functionName) {
    const byName = nodes.find(
      (n) =>
        n.type !== "start" &&
        n.type !== "end" &&
        (n.label.startsWith(`${functionName}(`) ||
          (n.function || "").endsWith(`.${functionName}`))
    );
    if (byName) return byName;
  }

  if (file) {
    return nodes.find((n) => n.file === file && n.type !== "start" && n.type !== "end") || null;
  }

  return null;
}

export default function WorkflowExplorer({
  data,
  sessionId,
  preloadedWorkflows = null,
  onOpenFile,
  initialTarget,
  activeSymbolContext,
  onSelectSymbolId,
  onNavigateToView,
  onAskAI,
  externalSearchCommand = null,
  onSearchStateChange = null,
}) {
  const [listState, setListState] = useState(() =>
    preloadedWorkflows
      ? { status: "ok", payload: preloadedWorkflows, error: null }
      : { status: "loading", payload: null, error: null }
  );
  const [selectedWfId, setSelectedWfId] = useState(() =>
    preloadedWorkflows?.workflows?.length > 0 ? preloadedWorkflows.workflows[0].id : null
  );
  const [wfCache, setWfCache] = useState({});
  const [wfLoading, setWfLoading] = useState(false);
  const [wfError, setWfError] = useState(null);

  const [wfSearch, setWfSearch] = useState("");
  const [entryFilter, setEntryFilter] = useState("all");
  const [showListPanel, setShowListPanel] = useState(true);
  const wfPanelRef = useRef(null);
  const wfPanelFirstRenderRef = useRef(true);
  const { prefersReducedMotion, intensity, getDuration } = useMotion("workflow_panel");

  useLayoutEffect(() => {
    const panel = wfPanelRef.current;
    if (!panel) return;
    if (wfPanelFirstRenderRef.current || prefersReducedMotion || intensity === "minimal") {
      wfPanelFirstRenderRef.current = false;
      gsap.set(panel, {
        width: showListPanel ? 304 : 0,
        opacity: showListPanel ? 1 : 0,
      });
      return;
    }
    const dur = Math.max(0.2, Math.min(0.28, getDuration(250) / 1000));
    const tween = gsap.to(panel, {
      width: showListPanel ? 304 : 0,
      opacity: showListPanel ? 1 : 0,
      duration: dur,
      ease: "power2.out",
    });
    return () => tween.kill();
  }, [showListPanel, prefersReducedMotion, intensity, getDuration]);

  const [abstractionLevel, setAbstractionLevel] = useState("detail");
  const [nodeFilter, setNodeFilter] = useState("all");
  const [nodeSearch, setNodeSearch] = useState("");
  const [showDataFlow, setShowDataFlow] = useState(false);

  const [selectedNode, setSelectedNode] = useState(null);
  const [nodeDetail, setNodeDetail] = useState(null);
  const [nodeDetailLoading, setNodeDetailLoading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState("details"); // "details" | "source"
  const [focusRequest, setFocusRequest] = useState(null);

  // Embedded source viewer state (for Source -> Diagram bidirectional click)
  const [sourceFileState, setSourceFileState] = useState({ path: null, status: "idle", file: null, lines: [] });
  const sourceCacheRef = useRef({});
  const pendingTargetRef = useRef(null);

  // Load workflow list once per session (use preloaded payload immediately when available)
  useEffect(() => {
    if (preloadedWorkflows) {
      setListState({ status: "ok", payload: preloadedWorkflows, error: null });
      if (preloadedWorkflows.workflows?.length > 0 && !pendingTargetRef.current) {
        setSelectedWfId((prev) => prev || preloadedWorkflows.workflows[0].id);
      }
      return;
    }
    let cancelled = false;
    setListState({ status: "loading", payload: null, error: null });
    setSelectedWfId(null);
    setWfCache({});
    setSelectedNode(null);
    setNodeDetail(null);

    getWorkflows(sessionId)
      .then((payload) => {
        if (cancelled) return;
        setListState({ status: "ok", payload, error: null });
        if (payload.workflows?.length > 0 && !pendingTargetRef.current) {
          setSelectedWfId(payload.workflows[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setListState({ status: "error", payload: null, error: err.message || "Failed to analyze workflows." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Load selected workflow detail lazily (and cache locally)
  const wfCacheRef = useRef(wfCache);
  wfCacheRef.current = wfCache;
  const activeWorkflow = selectedWfId ? wfCache[selectedWfId] : null;

  useEffect(() => {
    if (!selectedWfId) {
      setWfLoading(false);
      return;
    }
    if (wfCacheRef.current[selectedWfId]) {
      setWfLoading(false);
      setWfError(null);
      return;
    }
    let cancelled = false;
    setWfLoading(true);
    setWfError(null);

    getWorkflowDetail(sessionId, selectedWfId)
      .then((detail) => {
        if (cancelled) return;
        setWfCache((prev) => ({ ...prev, [selectedWfId]: detail }));
        setWfLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setWfError(err.message || "Failed to load workflow.");
          setWfLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, selectedWfId]);

  // Handle external Source -> Diagram navigation (initialTarget or activeSymbolContext)
  const effectiveTarget = useMemo(() => {
    if (initialTarget) return initialTarget;
    const wfRep = activeSymbolContext?.representations?.workflow_explorer;
    if (wfRep?.available) {
      return {
        workflowId: wfRep.workflow_id,
        nodeId: wfRep.node_id,
        file: activeSymbolContext.symbol?.file,
        line: activeSymbolContext.symbol?.line_start,
        functionFqn: activeSymbolContext.symbol?.id,
        functionName: activeSymbolContext.symbol?.name?.split(".").pop(),
      };
    }
    return null;
  }, [initialTarget, activeSymbolContext]);

  useEffect(() => {
    if (!effectiveTarget || listState.status !== "ok") return;
    const workflows = listState.payload?.workflows || [];
    if (!workflows.length) return;

    pendingTargetRef.current = effectiveTarget;

    // Preserve current workflow context if the current workflow already contains the target
    if (activeWorkflow) {
      const hitById =
        effectiveTarget.nodeId &&
        activeWorkflow.nodes.find((n) => n.id === effectiveTarget.nodeId);
      const hitInCurrent = hitById || findMatchingNode(activeWorkflow.nodes, effectiveTarget);
      if (hitInCurrent) {
        setAbstractionLevel("detail");
        setNodeFilter("all");
        setSelectedNode(hitInCurrent);
        setFocusRequest({ nodeId: hitInCurrent.id, ts: Date.now() });
        pendingTargetRef.current = null;
        return;
      }
    }

    // Otherwise pick best matching workflow from summary list
    const matchSummary =
      (effectiveTarget.workflowId &&
        workflows.find((w) => w.id === effectiveTarget.workflowId)) ||
      workflows.find(
        (w) =>
          effectiveTarget.functionName &&
          w.entry_point === effectiveTarget.functionName &&
          (!effectiveTarget.file || w.file === effectiveTarget.file)
      ) ||
      workflows.find(
        (w) =>
          w.file === effectiveTarget.file &&
          effectiveTarget.line != null &&
          effectiveTarget.line >= w.line_start &&
          effectiveTarget.line <= w.line_end
      ) ||
      workflows.find((w) => w.file === effectiveTarget.file) ||
      workflows[0];

    if (matchSummary) {
      setSelectedWfId(matchSummary.id);
    }
  }, [effectiveTarget, listState.status, listState.payload, activeWorkflow]);

  // Resolve pending target once activeWorkflow loads
  useEffect(() => {
    if (!activeWorkflow || !pendingTargetRef.current) return;
    const target = pendingTargetRef.current;
    pendingTargetRef.current = null;
    const matched =
      (target.nodeId && activeWorkflow.nodes.find((n) => n.id === target.nodeId)) ||
      findMatchingNode(activeWorkflow.nodes, target);
    if (matched) {
      setAbstractionLevel("detail");
      setNodeFilter("all");
      setSelectedNode(matched);
      setFocusRequest({ nodeId: matched.id, ts: Date.now() });
    }
  }, [activeWorkflow]);

  useEffect(() => {
    onSearchStateChange?.({
      workflows: listState.payload?.workflows || [],
      activeWorkflow: activeWorkflow || null,
    });
  }, [listState.payload, activeWorkflow, onSearchStateChange]);

  useEffect(() => {
    if (!externalSearchCommand?.item) return;
    const item = externalSearchCommand.item;
    if (item.node && item.workflowId === activeWorkflow?.id) {
      setAbstractionLevel("detail");
      setNodeFilter("all");
      setSelectedNode(item.node);
      setFocusRequest({ nodeId: item.node.id, ts: externalSearchCommand.ts });
      return;
    }
    if (item.workflowId) {
      const target = { workflowId: item.workflowId, nodeId: item.node?.id, ts: externalSearchCommand.ts };
      if (item.workflowId === selectedWfId && activeWorkflow) {
        const entryNode =
          (target.nodeId && activeWorkflow.nodes.find((n) => n.id === target.nodeId)) ||
          activeWorkflow.nodes.find((n) => n.type === "start") ||
          activeWorkflow.nodes[0];
        if (entryNode) {
          setAbstractionLevel("detail");
          setNodeFilter("all");
          setSelectedNode(entryNode);
          setFocusRequest({ nodeId: entryNode.id, ts: externalSearchCommand.ts });
        }
      } else {
        pendingTargetRef.current = target;
        setSelectedWfId(item.workflowId);
      }
      return;
    }
    if (item.functionFqn) {
      const workflows = listState.payload?.workflows || [];
      const target = {
        functionFqn: item.functionFqn,
        functionName: item.label,
        file: item.file,
        line: item.line,
      };
      if (activeWorkflow) {
        const hit = findMatchingNode(activeWorkflow.nodes, target);
        if (hit) {
          setAbstractionLevel("detail");
          setNodeFilter("all");
          setSelectedNode(hit);
          setFocusRequest({ nodeId: hit.id, ts: externalSearchCommand.ts });
          return;
        }
      }
      const wfMatch =
        workflows.find((w) => w.entry_point === item.label && (!item.file || w.file === item.file)) ||
        workflows.find((w) => w.file === item.file) ||
        workflows[0];
      if (wfMatch) {
        pendingTargetRef.current = target;
        setSelectedWfId(wfMatch.id);
      }
    }
  }, [externalSearchCommand, activeWorkflow, selectedWfId, listState.payload]);

  // Fetch detailed node info when selectedNode changes
  useEffect(() => {
    if (!selectedNode?.id) {
      setNodeDetail(null);
      return;
    }
    let cancelled = false;
    setNodeDetailLoading(true);
    getWorkflowNode(sessionId, selectedNode.id)
      .then((res) => {
        if (!cancelled) setNodeDetail(res);
      })
      .catch(() => {
        if (!cancelled) setNodeDetail(null);
      })
      .finally(() => {
        if (!cancelled) setNodeDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, selectedNode]);

  // Load embedded source file when source tab is active or node file changes
  const activeSourcePath = selectedNode?.file || activeWorkflow?.file || null;

  useEffect(() => {
    if (inspectorTab !== "source" || !activeSourcePath) return;
    const cached = sourceCacheRef.current[activeSourcePath];
    if (cached) {
      setSourceFileState({ path: activeSourcePath, status: "ok", ...cached });
      return;
    }
    let cancelled = false;
    setSourceFileState({ path: activeSourcePath, status: "loading", file: null, lines: [] });
    getSourceFile(sessionId, activeSourcePath)
      .then((file) => {
        if (cancelled) return;
        const entry = { file, lines: highlightCode(file.content, file.language) };
        sourceCacheRef.current[activeSourcePath] = entry;
        setSourceFileState({ path: activeSourcePath, status: "ok", ...entry });
      })
      .catch((err) => {
        if (!cancelled) {
          setSourceFileState({
            path: activeSourcePath,
            status: "error",
            error: err.message,
            file: null,
            lines: [],
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [inspectorTab, activeSourcePath, sessionId]);

  const filteredWorkflows = useMemo(() => {
    const list = listState.payload?.workflows || [];
    const q = wfSearch.trim().toLowerCase();
    return list.filter((w) => {
      if (entryFilter !== "all") {
        if (entryFilter === "api" && w.entry_kind !== "api_endpoint") return false;
        if (entryFilter === "entry" && w.entry_kind !== "main_entry") return false;
        if (
          entryFilter === "ops" &&
          w.entry_kind !== "orchestrator" &&
          w.entry_kind !== "business_operation" &&
          w.entry_kind !== "public_operation"
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.file.toLowerCase().includes(q) ||
        w.entry_point.toLowerCase().includes(q)
      );
    });
  }, [listState.payload, wfSearch, entryFilter]);

  const filteredGraph = useMemo(() => {
    if (!activeWorkflow) return { nodes: [], edges: [] };
    return filterWorkflowGraph(activeWorkflow.nodes, activeWorkflow.edges, {
      level: abstractionLevel,
      nodeFilter,
    });
  }, [activeWorkflow, abstractionLevel, nodeFilter]);

  const selectAndFocusNode = useCallback(
    (nodeOrId) => {
      if (!activeWorkflow) return;
      const node =
        typeof nodeOrId === "string"
          ? activeWorkflow.nodes.find((n) => n.id === nodeOrId)
          : nodeOrId;
      if (!node) return;
      // Ensure node is visible under current filter/level
      if (!filteredGraph.nodes.some((n) => n.id === node.id)) {
        setAbstractionLevel("detail");
        setNodeFilter("all");
      }
      setSelectedNode(node);
      setFocusRequest({ nodeId: node.id, ts: Date.now() });
    },
    [activeWorkflow, filteredGraph.nodes]
  );

  const handleSourceLineClick = useCallback(
    (lineNo) => {
      if (!activeWorkflow || !activeSourcePath) return;
      const matched = findMatchingNode(activeWorkflow.nodes, {
        file: activeSourcePath,
        line: lineNo,
      });
      if (matched) {
        selectAndFocusNode(matched);
      }
    },
    [activeWorkflow, activeSourcePath, selectAndFocusNode]
  );

  const handleOpenExternalSource = useCallback(
    (node) => {
      if (!node?.file) return;
      const symId = node.metadata?.callee_fqn || node.function || node.file;
      onOpenFile?.(node.file, node.line_start, node.line_end, symId);
    },
    [onOpenFile]
  );

  const syncGlobalSymbolForNode = useCallback(
    (node) => {
      if (!node || !onSelectSymbolId) return;
      const symId = node.metadata?.callee_fqn || node.function || node.file;
      if (symId) onSelectSymbolId(symId, node);
    },
    [onSelectSymbolId]
  );

  const payload = listState.payload;
  const repoName = payload?.repo_name || data?.summary?.repo_name || "Repository";
  const languages = payload?.languages?.length
    ? payload.languages
    : data?.summary?.languages || [];

  return (
    <div className="mo-view-enter flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent">
      {/* Section A: Header */}
      <div className="border-b border-[#8B949E]/18 bg-[#11161D]/62 px-4 py-3.5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#232D3A] bg-[#0B0F14] text-[#E6EDF3]">
              <Route className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-[#E6EDF3]">
                  Workflow Explorer
                </h1>
                <span className="text-[11px] font-medium text-[#6E7681]">
                  · Statically Inferred Paths
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#8B949E]">
                Explore how your application executes, from function calls to conditional branches and data transformations.
              </p>
            </div>
          </div>

          {/* Repo Metadata Inline */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#8B949E]">
            <span className="font-medium text-[#E6EDF3]">{repoName}</span>
            {languages.map((lang) => (
              <React.Fragment key={lang}>
                <span className="text-[#6E7681]">·</span>
                <span className="text-[#2EA09E]">{lang}</span>
              </React.Fragment>
            ))}
            {payload && (
              <>
                <span className="text-[#6E7681]">·</span>
                <span className="text-[#2EA09E]">
                  {(payload.total_workflows ?? 0).toLocaleString()} workflows
                </span>
                <span className="text-[#6E7681]">·</span>
                <span>
                  {(payload.total_functions_involved ?? 0).toLocaleString()} functions involved
                </span>
              </>
            )}
          </div>
        </div>

        {/* Section 6: Filtering & Abstraction Controls */}
        {listState.status === "ok" && (payload?.workflows?.length || 0) > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#1C242E] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showListPanel}
                onClick={() => setShowListPanel((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  showListPanel
                    ? "border-[#2EA09E] bg-[#232D3A] text-[#E6EDF3]"
                    : "border-[#232D3A] bg-[#0B0F14]/70 text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                }`}
              >
                <PanelLeft className="h-3.5 w-3.5" />
                Workflows ({filteredWorkflows.length})
              </button>

              {/* Abstraction level selector */}
              <SegmentedPillControl
                options={ABSTRACTION_LEVELS}
                value={abstractionLevel}
                onChange={setAbstractionLevel}
                interactionKey="workflow_abstraction"
              />

              {/* Node type filter dropdown */}
              <SmartDropdown
                label="Filter"
                icon={Filter}
                value={nodeFilter}
                onChange={setNodeFilter}
                options={NODE_FILTERS}
                minWidth={175}
              />
            </div>

            <div className="flex items-center gap-2">
              <InfoButton helpId="workflow-feature" size="sm" />
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
                <input
                  type="text"
                  value={nodeSearch}
                  onChange={(e) => setNodeSearch(e.target.value)}
                  placeholder="Find step or call…"
                  className="w-40 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/75 py-1 pr-7 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/55 focus:outline-none sm:w-48"
                />
                {nodeSearch && (
                  <button
                    type="button"
                    onClick={() => setNodeSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[#6E7681] hover:text-[#E6EDF3]"
                    aria-label="Clear step search"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 px-2.5 py-1">
                <ToggleSwitch
                  checked={showDataFlow}
                  onChange={setShowDataFlow}
                  label="Data Flow"
                  interactionKey="workflow_dataflow_toggle"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Workspace */}
      {listState.status === "loading" && (
        <div className="grid flex-1 grid-cols-1 gap-4 p-6 md:grid-cols-[290px_1fr]">
          <Card className="space-y-2.5 p-4">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </Card>
          <Card className="flex items-center justify-center p-8">
            <div className="space-y-3 text-center">
              <div className="text-sm font-semibold text-[#E6EDF3]">
                Analyzing application execution workflows…
              </div>
              <div className="text-xs text-[#6E7681]">
                Inspecting entry points, control-flow branches, loops, and cross-module calls
              </div>
            </div>
          </Card>
        </div>
      )}

      {listState.status === "error" && (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            icon={AlertTriangle}
            title="Workflow analysis unavailable"
            description={listState.error}
          />
        </div>
      )}

      {listState.status === "ok" && (payload?.workflows?.length || 0) === 0 && (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="max-w-lg space-y-4">
            <EmptyState
              icon={GitBranch}
              title="No execution workflows detected"
              description="No application entry points, API routes, or multi-step functions could be extracted from the parsed source files."
            />
            {payload?.diagnostics?.length > 0 && (
              <Card className="p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Parser Diagnostics ({payload.diagnostics.length})
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto text-xs text-[#8B949E]">
                  {payload.diagnostics.map((d, i) => (
                    <div key={i} className="mo-code rounded bg-[#0B0F14]/75 px-2.5 py-1.5 text-[11px]">
                      {d.file ? `${d.file}: ` : ""}
                      {d.error}
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </div>
      )}

      {listState.status === "ok" && (payload?.workflows?.length || 0) > 0 && (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* Section B: Workflow Selection Panel (kept mounted for smooth GSAP width collapse) */}
          <aside
            ref={wfPanelRef}
            aria-hidden={!showListPanel}
            className={`flex min-h-0 shrink-0 flex-col overflow-hidden bg-[#11161D]/62 ${
              showListPanel ? "border-r border-[#232D3A]" : "pointer-events-none border-r-0"
            }`}
            style={{ width: showListPanel ? 304 : 0 }}
          >
            <div className="flex w-[304px] min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-[#232D3A]/70 px-3 py-2.5">
                <span className="text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Workflows ({filteredWorkflows.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowListPanel(false)}
                  title="Collapse workflow list"
                  aria-label="Collapse workflow list"
                  className="inline-flex cursor-pointer rounded-[8px] p-1 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 border-b border-[#232D3A]/70 p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
                  <input
                    type="text"
                    value={wfSearch}
                    onChange={(e) => setWfSearch(e.target.value)}
                    placeholder="Filter workflows or files…"
                    className="w-full rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/80 py-1.5 pr-3 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/55 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {[
                    { id: "all", label: "All" },
                    { id: "api", label: "API" },
                    { id: "entry", label: "Entry" },
                    { id: "ops", label: "Operations" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setEntryFilter(f.id)}
                      className={`cursor-pointer rounded-[6px] px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        entryFilter === f.id
                          ? "bg-[#232D3A] text-[#E6EDF3]"
                          : "text-[#6E7681] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                {filteredWorkflows.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-[#6E7681]">
                    No workflows match your filter.
                  </div>
                ) : (
                  filteredWorkflows.map((wf) => {
                    const active = wf.id === selectedWfId;
                    const kindMeta = ENTRY_KIND_META[wf.entry_kind] || ENTRY_KIND_META.public_operation;
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={() => {
                          setSelectedWfId(wf.id);
                          setSelectedNode(null);
                          setNodeDetail(null);
                        }}
                        className={`w-full cursor-pointer rounded-[10px] border p-3 text-left transition-all ${
                          active
                            ? "border-[#2EA09E] bg-[#232D3A]/75 shadow-sm"
                            : "border-transparent bg-[#0B0F14]/45 hover:border-[#232D3A] hover:bg-[#171E27]/65"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="mo-code truncate text-xs font-bold text-[#E6EDF3]" title={wf.name}>
                            {wf.name}
                          </span>
                          <Badge tone={kindMeta.tone} className="shrink-0 px-1.5 py-0 text-[10px]">
                            {kindMeta.label}
                          </Badge>
                        </div>
                        <div className="mo-code mt-1 truncate text-[10.5px] text-[#6E7681]" title={wf.file}>
                          {wf.file}:L{wf.line_start}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-[#8B949E]">
                          <span>{wf.node_count} steps</span>
                          <span>· {wf.functions_involved} fn</span>
                          {wf.has_branches && <span className="text-[#C9B28A]">· branch</span>}
                          {wf.has_loops && <span className="text-[#A6A3C9]">· loop</span>}
                          {wf.has_exceptions && <span className="text-[#C98B83]">· err</span>}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {payload?.diagnostics?.length > 0 && (
                <div className="border-t border-[#1C242E] bg-[#0B0F14] px-3 py-2 text-[11px] text-[#8B949E]">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {payload.diagnostics.length} file(s) had parse warnings
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* Center: Interactive Workflow Canvas + Optional Data Transformation Strip */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {!showListPanel && (
              <button
                type="button"
                onClick={() => setShowListPanel(true)}
                title="Expand workflow list"
                aria-label="Expand workflow list"
                className="absolute top-3 left-3 z-20 inline-flex cursor-pointer items-center gap-1.5 rounded-[9px] bg-[#171E27] px-2.5 py-1.5 text-xs font-semibold text-[#E6EDF3] transition-colors hover:bg-[#1E2733]"
              >
                <PanelLeftOpen className="h-3.5 w-3.5 text-[#2EA09E]" />
                <span>Workflows</span>
              </button>
            )}
            {activeWorkflow?.truncated && (
              <div className="flex items-center gap-2 border-b border-[#1C242E] bg-[#11161D] px-4 py-1.5 text-[11.5px] text-[#8B949E]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Large workflow simplified at the depth/node limit for readability. Use abstraction or node filters to inspect specific paths.
                </span>
              </div>
            )}

            {/* Section 7: Data Transformation Pipeline Strip */}
            {showDataFlow && activeWorkflow && (
              <div className="border-b border-[#1C242E] bg-[#0B0F14] px-4 py-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-semibold tracking-wider text-[#6E7681] uppercase">
                    Statically Inferred Data Transformations
                  </span>
                  <span className="text-[#6E7681]">Click a stage to focus node</span>
                </div>
                {activeWorkflow.data_flows?.length ? (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {activeWorkflow.data_flows.map((df, idx) => (
                      <React.Fragment key={df.node_id + idx}>
                        <button
                          type="button"
                          onClick={() => selectAndFocusNode(df.node_id)}
                          className={`shrink-0 cursor-pointer rounded-[8px] border px-2.5 py-1.5 text-left transition-colors ${
                            selectedNode?.id === df.node_id
                              ? "border-[#84B59A] bg-[#171E27] text-[#E6EDF3]"
                              : "border-[#232D3A] bg-[#11161D]/85 text-[#8B949E] hover:border-[#8B949E]/45 hover:text-[#E6EDF3]"
                          }`}
                        >
                          <div className="mo-code max-w-[190px] truncate text-[11px] font-semibold text-[#E6EDF3]">
                            {df.operation}
                          </div>
                          <div className="mo-code mt-0.5 text-[10px] text-[#6E7681]">
                            {df.inputs?.length ? `in: ${df.inputs.slice(0, 3).join(", ")}` : "in: —"}
                            {" → "}
                            {df.outputs?.length ? `out: ${df.outputs.slice(0, 3).join(", ")}` : "out: —"}
                          </div>
                        </button>
                        {idx < activeWorkflow.data_flows.length - 1 && (
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#4F6878]" />
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-[#6E7681]">
                    No explicit variable transformations or parameter flows were statically identified in this workflow.
                  </div>
                )}
              </div>
            )}

            <div className="relative min-h-0 flex-1">
              {wfLoading && !activeWorkflow && (
                <div className="flex h-full items-center justify-center p-6">
                  <div className="mo-glass-l2 px-6 py-4 text-xs text-[#8B949E]">
                    Loading execution flowchart…
                  </div>
                </div>
              )}

              {wfError && !wfLoading && (
                <div className="flex h-full items-center justify-center p-6">
                  <EmptyState
                    icon={AlertTriangle}
                    title="Unable to load workflow"
                    description={wfError}
                  />
                </div>
              )}

              {!wfLoading && !wfError && activeWorkflow && (
                <>
                  {filteredGraph.nodes.length <= 2 && nodeFilter !== "all" ? (
                    <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
                      <div className="mo-glass-l2 max-w-sm px-6 py-6 text-center">
                        <div className="text-sm font-semibold text-[#E6EDF3]">
                          No nodes match the &ldquo;{NODE_FILTERS.find((f) => f.id === nodeFilter)?.label}&rdquo; filter
                        </div>
                        <p className="mt-1 text-xs text-[#8B949E]">
                          Try switching to Detailed view or resetting the node filter.
                        </p>
                        <div className="mt-3 flex justify-center gap-2">
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              setNodeFilter("all");
                              setAbstractionLevel("detail");
                            }}
                          >
                            Reset Filters
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <WorkflowCanvas
                      nodes={filteredGraph.nodes}
                      edges={filteredGraph.edges}
                      selectedNodeId={selectedNode?.id}
                      searchQuery={nodeSearch}
                      focusRequest={focusRequest}
                      exportMeta={{
                        visualizationName: "Dynamic Workflow",
                        vizSlug: "workflow",
                        detailName: activeWorkflow.entry_point,
                        title: `Workflow · ${activeWorkflow.name}`,
                        subtitle: `${activeWorkflow.file} · ${filteredGraph.nodes.length} steps · ${filteredGraph.edges.length} transitions`,
                      }}
                      onNodeSelect={(n) => {
                        setSelectedNode(n);
                        syncGlobalSymbolForNode(n);
                      }}
                      onNodeOpenSource={handleOpenExternalSource}
                    />
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right Inspector Panel: Node Details + Bidirectional Source Viewer */}
          {selectedNode && (
            <aside className="mo-spring-panel absolute inset-x-0 bottom-0 z-20 flex h-[48%] max-h-[380px] flex-col border-t border-[#232D3A] bg-[#11161D]/95 shadow-2xl md:static md:inset-auto md:h-auto md:max-h-none md:w-96 md:shrink-0 md:border-t-0 md:border-l md:bg-[#11161D]/70">
              {/* Inspector Header */}
              <div className="flex items-start justify-between gap-2 border-b border-[#232D3A]/75 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Badge tone="ui">{selectedNode.type.replace(/_/g, " ")}</Badge>
                    {selectedNode.is_cross_module && <Badge tone="emerald">cross-module</Badge>}
                    {selectedNode.is_external && <Badge tone="amber">external</Badge>}
                  </div>
                  <div className="mo-code mt-1.5 truncate text-xs font-bold text-[#E6EDF3]" title={selectedNode.label}>
                    {selectedNode.label}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNode(null)}
                  className="cursor-pointer rounded-[8px] p-1 text-[#6E7681] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  aria-label="Close workflow node inspector"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Tab Switcher: Details vs Source-to-Diagram */}
              <div className="flex gap-1 border-b border-[#232D3A]/75 bg-[#0B0F14]/45 px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => setInspectorTab("details")}
                  className={`flex-1 cursor-pointer rounded-[8px] px-2.5 py-1 text-xs font-semibold transition-colors ${
                    inspectorTab === "details"
                      ? "bg-[#232D3A] text-[#E6EDF3]"
                      : "text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  }`}
                >
                  Step &amp; Connections
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("source")}
                  className={`flex-1 cursor-pointer rounded-[8px] px-2.5 py-1 text-xs font-semibold transition-colors ${
                    inspectorTab === "source"
                      ? "bg-[#232D3A] text-[#E6EDF3]"
                      : "text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                  }`}
                >
                  Source Context
                </button>
              </div>

              {inspectorTab === "details" ? (
                <div className="flex-1 space-y-4 overflow-y-auto p-4">
                  {selectedNode.metadata?.explanation && (
                    <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/65 p-3 text-xs leading-relaxed text-[#8B949E]">
                      {selectedNode.metadata.explanation}
                    </div>
                  )}

                  {/* Source Location */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                      Source Location
                    </div>
                    {selectedNode.file ? (
                      <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/75 p-3">
                        <div className="mo-code break-all text-xs font-semibold text-[#E6EDF3]">
                          {selectedNode.file}
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-[#6E7681]">
                          <span>
                            {selectedNode.line_start != null
                              ? selectedNode.line_end && selectedNode.line_end !== selectedNode.line_start
                                ? `Lines ${selectedNode.line_start}–${selectedNode.line_end}`
                                : `Line ${selectedNode.line_start}`
                              : "Line unknown"}
                          </span>
                          {selectedNode.function && (
                            <span className="mo-code truncate pl-2 text-[#8B949E]">
                              {selectedNode.function.split(".").slice(-2).join(".")}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/60 p-3 text-xs text-[#6E7681]">
                        No direct source file mapping for this node.
                      </div>
                    )}
                  </div>

                  {/* Data Transformations */}
                  {(selectedNode.inputs?.length > 0 || selectedNode.outputs?.length > 0) && (
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                        Data Flow
                      </div>
                      <div className="space-y-2 rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/65 p-3 text-xs">
                        {selectedNode.inputs?.length > 0 && (
                          <div>
                            <span className="text-[10.5px] font-semibold text-[#6E7681]">Inputs: </span>
                            <span className="mo-code text-[#8B949E]">{selectedNode.inputs.join(", ")}</span>
                          </div>
                        )}
                        {selectedNode.outputs?.length > 0 && (
                          <div>
                            <span className="text-[10.5px] font-semibold text-[#6E7681]">Outputs: </span>
                            <span className="mo-code text-[#84B59A]">{selectedNode.outputs.join(", ")}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Code Snippet */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                      Code Snippet
                    </div>
                    {nodeDetailLoading ? (
                      <Skeleton className="h-24 w-full" />
                    ) : nodeDetail?.snippet?.length ? (
                      <div className="overflow-x-auto rounded-[10px] border border-[#232D3A] bg-[#0B0F14] py-2">
                        {nodeDetail.snippet.map((ln) => (
                          <div
                            key={ln.line}
                            className={`mo-code flex px-3 py-0.5 text-[11.5px] leading-5 ${
                              ln.highlighted ? "bg-[#232D3A]/45 text-[#E6EDF3]" : "text-[#8B949E]/80"
                            }`}
                          >
                            <span className="w-8 shrink-0 select-none text-right pr-2.5 text-[#6E7681]/60">
                              {ln.line}
                            </span>
                            <span className="whitespace-pre">{ln.text}</span>
                          </div>
                        ))}
                      </div>
                    ) : selectedNode.metadata?.code_snippet ? (
                      <pre className="mo-code overflow-x-auto rounded-[10px] border border-[#232D3A] bg-[#0B0F14] p-3 text-[11.5px] text-[#E6EDF3]/90">
                        {selectedNode.metadata.code_snippet}
                      </pre>
                    ) : (
                      <div className="text-xs text-[#6E7681]">Snippet unavailable.</div>
                    )}
                  </div>

                  {/* Interactive Connections */}
                  {nodeDetail && (
                    <div className="space-y-2">
                      <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                        Execution Connections
                      </div>
                      {nodeDetail.incoming_edges?.map((edge) => {
                        const srcNode = activeWorkflow?.nodes.find((n) => n.id === edge.source);
                        return (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() => selectAndFocusNode(edge.source)}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#171E27]"
                          >
                            <ArrowLeft className="h-3 w-3 shrink-0 text-[#6E7681]" />
                            <span className="mo-code truncate text-[#E6EDF3]">
                              {srcNode?.label || edge.source}
                            </span>
                            <Badge tone="neutral" className="ml-auto text-[10px]">
                              {edge.label || edge.type}
                            </Badge>
                          </button>
                        );
                      })}
                      {nodeDetail.outgoing_edges?.map((edge) => {
                        const tgtNode = activeWorkflow?.nodes.find((n) => n.id === edge.target);
                        return (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() => selectAndFocusNode(edge.target)}
                            className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#171E27]"
                          >
                            <ArrowRight className="h-3 w-3 shrink-0 text-[#6EA8C7]" />
                            <span className="mo-code truncate text-[#E6EDF3]">
                              {tgtNode?.label || edge.target}
                            </span>
                            <Badge tone="sky" className="ml-auto text-[10px]">
                              {edge.label || edge.type}
                            </Badge>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Related Workflows */}
                  {nodeDetail?.related_workflows?.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                        Also Appears In
                      </div>
                      <div className="space-y-1">
                        {nodeDetail.related_workflows.map((rw) => (
                          <button
                            key={rw.id}
                            type="button"
                            onClick={() => {
                              setSelectedWfId(rw.id);
                              setSelectedNode(null);
                            }}
                            className="flex w-full cursor-pointer items-center justify-between rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/65 px-2.5 py-1.5 text-left text-xs text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                          >
                            <span className="mo-code truncate font-semibold">{rw.name}</span>
                            <Sparkles className="h-3 w-3 shrink-0 text-[#6EA8C7]" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* Source Context Tab: Click any line to locate & highlight its workflow node */
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <div className="border-b border-[#232D3A]/70 bg-[#0B0F14]/60 px-3.5 py-2 text-[11px] text-[#8B949E]">
                    Click any code line in <code className="mo-code text-[#E6EDF3]">{activeSourcePath}</code> to jump to its diagram node.
                  </div>
                  <div className="flex-1 overflow-auto bg-[#0B0F14] py-2">
                    {sourceFileState.status === "loading" && (
                      <div className="space-y-2 p-4">
                        {Array.from({ length: 10 }).map((_, i) => (
                          <Skeleton key={i} className="h-4 w-full" />
                        ))}
                      </div>
                    )}
                    {sourceFileState.status === "error" && (
                      <div className="p-4 text-xs text-[#6E7681]">
                        {sourceFileState.error || "Unable to load source file."}
                      </div>
                    )}
                    {sourceFileState.status === "ok" &&
                      sourceFileState.lines.map((tokens, idx) => {
                        const lineNo = idx + 1;
                        const isHighlighted =
                          selectedNode.file === activeSourcePath &&
                          selectedNode.line_start != null &&
                          lineNo >= selectedNode.line_start &&
                          lineNo <= (selectedNode.line_end || selectedNode.line_start);
                        return (
                          <button
                            key={lineNo}
                            type="button"
                            onClick={() => handleSourceLineClick(lineNo)}
                            className={`mo-code flex w-full cursor-pointer px-3 text-left text-[12px] leading-[21px] transition-colors ${
                              isHighlighted
                                ? "border-l-2 border-[#6EA8C7] bg-[#232D3A]/45 text-[#E6EDF3]"
                                : "border-l-2 border-transparent text-[#E6EDF3]/85 hover:bg-[#171E27]/50"
                            }`}
                          >
                            <span className="w-8 shrink-0 pr-2.5 text-right text-[#6E7681]/55 select-none">
                              {lineNo}
                            </span>
                            <span className="whitespace-pre">
                              {tokens.map((t, ti) =>
                                t.cls ? (
                                  <span key={ti} className={`tok-${t.cls}`}>
                                    {t.text}
                                  </span>
                                ) : (
                                  <span key={ti}>{t.text}</span>
                                )
                              )}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              {(onAskAI || selectedNode.file) && (
                <div className="flex flex-col gap-2 border-t border-[#232D3A]/75 bg-[#0B0F14]/55 p-3.5">
                  {onAskAI && (
                    <AskAIButton
                      elementLabel={selectedNode.label}
                      onClick={() =>
                        onAskAI({
                          viewId: "workflows",
                          node: selectedNode,
                          extra: {
                            workflowName: activeWorkflow?.name,
                            workflowDescription: nodeDetail?.explanation || selectedNode.metadata?.explanation,
                          },
                        })
                      }
                    />
                  )}
                  {selectedNode.file && (
                    <Button
                      size="sm"
                      variant="primary"
                      className="w-full"
                      onClick={() => handleOpenExternalSource(selectedNode)}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open in Source Viewer
                      {selectedNode.line_start != null ? ` (L${selectedNode.line_start})` : ""}
                    </Button>
                  )}
                  {onNavigateToView && (selectedNode.metadata?.callee_fqn || selectedNode.function) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() =>
                        onNavigateToView("functions", {
                          symbol: {
                            id: selectedNode.metadata?.callee_fqn || selectedNode.function,
                            file: selectedNode.file,
                            line_start: selectedNode.line_start,
                          },
                        })
                      }
                    >
                      <Workflow className="h-3.5 w-3.5" />
                      View in Function Map
                    </Button>
                  )}
                  {onNavigateToView && selectedNode.file && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() =>
                        onNavigateToView("dependencies", {
                          symbol: { id: selectedNode.file, file: selectedNode.file },
                        })
                      }
                    >
                      <GitFork className="h-3.5 w-3.5" />
                      View in Dependency Graph
                    </Button>
                  )}
                  {selectedNode.metadata?.callee_file &&
                    selectedNode.metadata.callee_file !== selectedNode.file && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="w-full"
                        onClick={() =>
                          onOpenFile?.(
                            selectedNode.metadata.callee_file,
                            selectedNode.metadata.callee_line,
                            null,
                            selectedNode.metadata.callee_fqn
                          )
                        }
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        View Callee Definition ({selectedNode.metadata.callee_file.split("/").pop()})
                      </Button>
                    )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
