import React, { useMemo, useState } from "react";
import {
  Folder,
  FolderOpen,
  FolderTree,
  FileCode2,
  FileCog,
  FileText,
  File,
  ChevronRight,
  ChevronDown,
  Search,
  X,
  Box,
  Code2,
  Variable,
  ExternalLink,
  FolderInput,
  AlertTriangle,
  Gauge,
  Flame,
  Ghost,
  Link2,
} from "lucide-react";
import { Card, Badge } from "./ui/Primitives";
import { buildCodeStructureTree, filterCodeStructureTree } from "../utils/codeStructure";
import { splitHighlightSegments } from "../utils/visualSearch";

const SEVERITY_DOT = {
  critical: "#DC5555",
  high: "#E87979",
  medium: "#F59E0B",
  low: "#65B891",
};

const FILE_CATEGORY_META = {
  source: { icon: FileCode2, color: "#2EA09E", label: "Source" },
  config: { icon: FileCog, color: "#3B82F6", label: "Config" },
  docs: { icon: FileText, color: "#7895B8", label: "Docs" },
  other: { icon: File, color: "#8B949E", label: "File" },
};

function Highlighted({ text, query }) {
  const segs = useMemo(() => splitHighlightSegments(text, query), [text, query]);
  return (
    <>
      {segs.map((s, idx) =>
        s.match ? (
          <mark key={idx} className="rounded-[2px] bg-[#2EA09E]/25 px-0.5 text-[#E6EDF3]">
            {s.text}
          </mark>
        ) : (
          <span key={idx}>{s.text}</span>
        )
      )}
    </>
  );
}

function severityBadgeTone(sev) {
  if (sev === "critical" || sev === "high") return "rose";
  if (sev === "medium") return "amber";
  return "neutral";
}

function complexityColor(cc) {
  if (cc >= 21) return "#DC5555";
  if (cc >= 11) return "#E87979";
  if (cc >= 6) return "#F59E0B";
  return "#65B891";
}

export default function CodeStructureExplorer({
  repoName = "Repository",
  fileIndex = null,
  data = null,
  health = null,
  onOpenFile,
  onNavigate,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState(() => new Set(["__root__"]));
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedSymbol, setSelectedSymbol] = useState(null);
  const [expandedClasses, setExpandedClasses] = useState(() => new Set());

  const fullTree = useMemo(
    () => buildCodeStructureTree({ repoName, fileIndex, data, health }),
    [repoName, fileIndex, data, health]
  );

  const { filteredRoot, expandedForSearch, matchCount } = useMemo(
    () => filterCodeStructureTree(fullTree, searchQuery),
    [fullTree, searchQuery]
  );

  const fileLookup = useMemo(() => {
    const map = new Map();
    function walk(node) {
      if (!node) return;
      if (node.type === "file") {
        map.set(node.id, node);
        return;
      }
      for (const c of node.children || []) walk(c);
    }
    walk(fullTree);
    return map;
  }, [fullTree]);

  const folderLookup = useMemo(() => {
    const map = new Map();
    function walk(node) {
      if (!node || node.type === "file") return;
      map.set(node.id, node);
      for (const c of node.children || []) walk(c);
    }
    walk(fullTree);
    return map;
  }, [fullTree]);

  const selectedFile = selectedNodeId ? fileLookup.get(selectedNodeId) || null : null;
  const selectedFolder = !selectedFile && selectedNodeId ? folderLookup.get(selectedNodeId) || null : null;

  const isExpanded = (id) =>
    searchQuery.trim() ? expandedForSearch.has(id) || expandedIds.has(id) : expandedIds.has(id);

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleClassExpand = (clsId) => {
    setExpandedClasses((prev) => {
      const next = new Set(prev);
      if (next.has(clsId)) next.delete(clsId);
      else next.add(clsId);
      return next;
    });
  };

  const selectFileNode = (fileNode, sym = null) => {
    setSelectedNodeId(fileNode.id);
    setSelectedSymbol(sym);
  };

  const openInSource = (filePath, lineStart, lineEnd, symbolId) => {
    if (!filePath || typeof onOpenFile !== "function") return;
    const start = Number.isFinite(Number(lineStart)) && Number(lineStart) > 0 ? Number(lineStart) : 1;
    const end = Number.isFinite(Number(lineEnd)) && Number(lineEnd) >= start ? Number(lineEnd) : start;
    onOpenFile(filePath, start, end, symbolId || undefined);
  };

  const renderTreeNode = (node, depth = 0) => {
    if (!node) return null;
    const isFolder = node.type === "root" || node.type === "folder";
    const expanded = isFolder && isExpanded(node.id);
    const isSelected = selectedNodeId === node.id;

    if (isFolder) {
      const FolderIcon = expanded ? FolderOpen : Folder;
      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => {
              toggleExpand(node.id);
              setSelectedNodeId(node.id);
              setSelectedSymbol(null);
            }}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`flex w-full cursor-pointer items-center gap-1.5 rounded-[7px] py-1.5 pr-2 text-left text-xs transition-colors ${
              isSelected
                ? "bg-[#171E27] text-[#E6EDF3]"
                : "text-[#CBD5E1] hover:bg-[#171E27]/60"
            }`}
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />
            )}
            <FolderIcon
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: node.type === "root" ? "#2EA09E" : "#F59E0B" }}
            />
            <span className="mo-code min-w-0 flex-1 truncate font-medium">
              <Highlighted text={node.name} query={searchQuery} />
            </span>
            {node.severity && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: SEVERITY_DOT[node.severity] || "#F59E0B" }}
                title={`${node.issueCount} health finding${node.issueCount === 1 ? "" : "s"} inside`}
              />
            )}
            <span className="shrink-0 text-[10px] text-[#6E7681] tabular-nums">
              {node.fileCount}
            </span>
          </button>
          {expanded && node.children?.length > 0 && (
            <div>{node.children.map((c) => renderTreeNode(c, depth + 1))}</div>
          )}
        </div>
      );
    }

    const cat = FILE_CATEGORY_META[node.category] || FILE_CATEGORY_META.other;
    const FileIcon = cat.icon;
    const symbolCount =
      (node.symbols?.classes?.length || 0) +
      (node.symbols?.functions?.length || 0);

    return (
      <div key={node.id}>
        <button
          type="button"
          onClick={() => selectFileNode(node, null)}
          style={{ paddingLeft: `${depth * 14 + 24}px` }}
          className={`flex w-full cursor-pointer items-center gap-1.5 rounded-[7px] py-1.5 pr-2 text-left text-xs transition-colors ${
            isSelected
              ? "border border-[#2EA09E]/35 bg-[#171E27] text-[#E6EDF3]"
              : "border border-transparent text-[#8B949E] hover:bg-[#171E27]/60 hover:text-[#E6EDF3]"
          }`}
        >
          <FileIcon className="h-3.5 w-3.5 shrink-0" style={{ color: cat.color }} />
          <span className="mo-code min-w-0 flex-1 truncate">
            <Highlighted text={node.name} query={searchQuery} />
          </span>
          {node.severity && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: SEVERITY_DOT[node.severity] || "#F59E0B" }}
              title={`${node.severity} code-health indicator`}
            />
          )}
          {symbolCount > 0 && (
            <span className="shrink-0 text-[10px] text-[#6E7681] tabular-nums">
              {symbolCount}
            </span>
          )}
        </button>

        {/* Inline matched symbols when searching */}
        {searchQuery.trim() && node.matchedSymbols?.length > 0 && (
          <div className="space-y-0.5 py-0.5">
            {node.matchedSymbols.slice(0, 5).map((sym) => (
              <button
                key={sym.id}
                type="button"
                onClick={() => selectFileNode(node, sym)}
                style={{ paddingLeft: `${depth * 14 + 40}px` }}
                className="flex w-full cursor-pointer items-center gap-1.5 rounded-[6px] py-1 pr-2 text-left text-[11px] text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
              >
                <Code2 className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                <span className="mo-code min-w-0 flex-1 truncate">
                  <Highlighted text={sym.name} query={searchQuery} />
                </span>
                <span className="shrink-0 text-[10px] text-[#6E7681]">{sym.matchKind}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <Card className="p-5" data-testid="code-structure-explorer">
      {/* Header + Search */}
      <div className="mb-4 flex flex-col gap-3 border-b border-[#1C242E] pb-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-[#E6EDF3]">
            <FolderTree className="h-4 w-4 text-[#2EA09E]" />
            <span>Code Structure Explorer</span>
          </div>
          <p className="mt-0.5 text-xs text-[#8B949E]">
            Explore your repository hierarchy, inspect code entities, and identify structural complexity.
          </p>
        </div>

        <div className="relative flex items-center sm:w-72">
          <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6E7681]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files, folders, classes, functions…"
            aria-label="Search repository structure"
            data-testid="structure-explorer-search"
            className="w-full rounded-[9px] border border-[#232D3A] bg-[#0B0F14] py-1.5 pr-8 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#2EA09E] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear structure search"
              className="absolute right-2 cursor-pointer rounded p-0.5 text-[#6E7681] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Two-panel Explorer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Repository Tree */}
        <div className="flex h-[460px] flex-col overflow-hidden rounded-[10px] border border-[#1C242E] bg-[#0B0F14] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#1C242E] px-3 py-2 text-[10.5px] font-semibold tracking-wider text-[#6E7681] uppercase">
            <span>Repository Hierarchy</span>
            <span className="tabular-nums">
              {searchQuery.trim()
                ? `${matchCount} match${matchCount === 1 ? "" : "es"}`
                : `${fullTree.fileCount} files`}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {fullTree.fileCount === 0 ? (
              <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[#6E7681]">
                No repository files available to explore.
              </div>
            ) : !filteredRoot || (searchQuery.trim() && matchCount === 0) ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-[#6E7681]">
                <span>No files, folders, classes, or functions match "{searchQuery}".</span>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="mt-2 cursor-pointer text-[#2EA09E] underline"
                >
                  Clear search
                </button>
              </div>
            ) : (
              renderTreeNode(filteredRoot, 0)
            )}
          </div>
        </div>

        {/* Right: Contextual Inspection Panel */}
        <div className="flex h-[460px] flex-col overflow-hidden rounded-[10px] border border-[#1C242E] bg-[#0B0F14] lg:col-span-7">
          {selectedFile ? (
            <div className="flex h-full flex-col overflow-hidden">
              {/* File Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#1C242E] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mo-code truncate text-sm font-bold text-[#E6EDF3]">
                      {selectedFile.name}
                    </span>
                    {selectedFile.fileMeta?.language && (
                      <Badge tone="neutral">{selectedFile.fileMeta.language}</Badge>
                    )}
                    {selectedFile.fileMeta?.is_entry_point && (
                      <Badge tone="emerald">Entry Point</Badge>
                    )}
                    {selectedFile.severity && (
                      <Badge tone={severityBadgeTone(selectedFile.severity)}>
                        {selectedFile.severity} health
                      </Badge>
                    )}
                  </div>
                  <div className="mo-code mt-0.5 truncate text-[11px] text-[#6E7681]">
                    {selectedFile.path}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate("explorer", { dir: selectedFile.dir || "" })}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[7px] border border-[#232D3A] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#8B949E] transition-colors hover:border-[#2EA09E]/50 hover:text-[#E6EDF3]"
                    >
                      <FolderInput className="h-3 w-3" />
                      Explorer
                    </button>
                  )}
                  {onOpenFile && (
                    <button
                      type="button"
                      onClick={() =>
                        openInSource(
                          selectedFile.path,
                          selectedSymbol?.lineStart || 1,
                          selectedSymbol?.lineEnd || selectedSymbol?.lineStart || 1,
                          selectedSymbol?.id
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[7px] border border-[#2EA09E]/40 bg-[#2EA09E]/12 px-2.5 py-1 text-[11px] font-semibold text-[#2EA09E] transition-colors hover:bg-[#2EA09E]/20"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open Source
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable Inspection Body */}
              <div className="flex-1 space-y-4 overflow-y-auto p-4">
                {/* Verified Metrics Strip */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2">
                    <div className="text-[10px] font-semibold tracking-wide text-[#6E7681] uppercase">
                      Classes
                    </div>
                    <div className="mt-1 text-lg font-bold text-[#E6EDF3] tabular-nums">
                      {selectedFile.symbols.classes.length}
                    </div>
                  </div>
                  <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2">
                    <div className="text-[10px] font-semibold tracking-wide text-[#6E7681] uppercase">
                      Functions
                    </div>
                    <div className="mt-1 text-lg font-bold text-[#E6EDF3] tabular-nums">
                      {selectedFile.symbols.functions.length}
                    </div>
                  </div>
                  <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2">
                    <div className="text-[10px] font-semibold tracking-wide text-[#6E7681] uppercase">
                      Imports
                    </div>
                    <div className="mt-1 text-lg font-bold text-[#E6EDF3] tabular-nums">
                      {selectedFile.imports.length}
                    </div>
                  </div>
                  <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2">
                    <div className="text-[10px] font-semibold tracking-wide text-[#6E7681] uppercase">
                      Max CC
                    </div>
                    <div
                      className="mt-1 text-lg font-bold tabular-nums"
                      style={{
                        color:
                          selectedFile.healthInfo.maxComplexity > 0
                            ? complexityColor(selectedFile.healthInfo.maxComplexity)
                            : "#6E7681",
                      }}
                    >
                      {selectedFile.healthInfo.maxComplexity > 0
                        ? selectedFile.healthInfo.maxComplexity
                        : "—"}
                    </div>
                  </div>
                </div>

                {/* Selected Symbol Location Banner */}
                {selectedSymbol && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#2EA09E]/35 bg-[#2EA09E]/10 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#E6EDF3]">{selectedSymbol.name}</span>
                      <span className="ml-2 text-[#8B949E]">
                        {selectedSymbol.lineStart != null
                          ? `L${selectedSymbol.lineStart}${
                              selectedSymbol.lineEnd && selectedSymbol.lineEnd !== selectedSymbol.lineStart
                                ? `–L${selectedSymbol.lineEnd}`
                                : ""
                            }`
                          : "Location recorded"}
                      </span>
                    </div>
                    {onOpenFile && (
                      <button
                        type="button"
                        onClick={() =>
                          openInSource(
                            selectedFile.path,
                            selectedSymbol.lineStart,
                            selectedSymbol.lineEnd,
                            selectedSymbol.id
                          )
                        }
                        className="cursor-pointer text-[11px] font-semibold text-[#2EA09E] hover:underline"
                      >
                        Jump to line →
                      </button>
                    )}
                  </div>
                )}

                {/* Code Health Findings for this file */}
                {(selectedFile.healthInfo.hotspots.length > 0 ||
                  selectedFile.healthInfo.complexFunctions.length > 0 ||
                  selectedFile.healthInfo.deadCode.length > 0) && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                      <AlertTriangle className="h-3.5 w-3.5 text-[#F59E0B]" />
                      <span>Health & Complexity Indicators</span>
                    </div>

                    {selectedFile.healthInfo.hotspots.map((h, i) => (
                      <div
                        key={`hs-${i}`}
                        className="rounded-[8px] border border-[#1C242E] border-l-2 bg-[#11161D] px-3 py-2 text-xs"
                        style={{
                          borderLeftColor: SEVERITY_DOT[h.severity] || "#F59E0B",
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Flame
                              className="h-3 w-3"
                              style={{ color: SEVERITY_DOT[h.severity] || "#F59E0B" }}
                            />
                            <span className="mo-code font-semibold text-[#E6EDF3]">{h.symbol}</span>
                            <Badge tone={severityBadgeTone(h.severity)}>{h.severity}</Badge>
                          </div>
                          {onOpenFile && (
                            <button
                              type="button"
                              onClick={() => openInSource(selectedFile.path, h.line_start, h.line_end, h.symbol)}
                              className="cursor-pointer text-[11px] text-[#2EA09E] hover:underline"
                            >
                              L{h.line_start}
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-[#8B949E]">{h.explanation}</p>
                      </div>
                    ))}

                    {selectedFile.healthInfo.complexFunctions.map((fn) => (
                      <div
                        key={`cc-${fn.fqn}:${fn.line_start}`}
                        className="flex items-center justify-between gap-2 rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Gauge className="h-3.5 w-3.5 shrink-0 text-[#3B82F6]" />
                          <span className="mo-code truncate font-medium text-[#E6EDF3]">{fn.name}</span>
                          <span className="text-[10.5px] text-[#6E7681]">
                            L{fn.line_start}–{fn.line_end} · depth {fn.max_nesting}
                          </span>
                        </div>
                        <span
                          className="shrink-0 rounded-[5px] border px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
                          style={{
                            color: complexityColor(fn.complexity),
                            borderColor: `${complexityColor(fn.complexity)}40`,
                            backgroundColor: `${complexityColor(fn.complexity)}14`,
                          }}
                        >
                          CC {fn.complexity}
                        </span>
                      </div>
                    ))}

                    {selectedFile.healthInfo.deadCode.map((dc, i) => (
                      <div
                        key={`dc-${i}`}
                        className="flex items-center justify-between gap-2 rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Ghost className="h-3.5 w-3.5 shrink-0 text-[#65B891]" />
                          <span className="mo-code truncate font-medium text-[#E6EDF3]">{dc.symbol}</span>
                          <span className="truncate text-[10.5px] text-[#8B949E]">{dc.confidence}</span>
                        </div>
                        {onOpenFile && (
                          <button
                            type="button"
                            onClick={() => openInSource(selectedFile.path, dc.line_start, dc.line_end, dc.symbol)}
                            className="shrink-0 cursor-pointer text-[11px] text-[#2EA09E] hover:underline"
                          >
                            L{dc.line_start}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Structural Symbols (Classes, Functions, Variables) */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                    Structural Symbols
                  </div>

                  {selectedFile.symbols.classes.length === 0 &&
                  selectedFile.symbols.functions.length === 0 &&
                  selectedFile.symbols.variables.length === 0 ? (
                    <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] px-3 py-3 text-xs text-[#6E7681]">
                      No classes, functions, or variables extracted for this file.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedFile.symbols.classes.map((cls) => {
                        const clsOpen = expandedClasses.has(cls.id);
                        const isSymSel = selectedSymbol?.id === cls.id;
                        return (
                          <div
                            key={cls.id}
                            className={`rounded-[8px] border bg-[#11161D] ${
                              isSymSel ? "border-[#2EA09E]/50" : "border-[#1C242E]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  toggleClassExpand(cls.id);
                                  setSelectedSymbol(cls);
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                              >
                                {cls.methods.length > 0 ? (
                                  clsOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />
                                  )
                                ) : (
                                  <Box className="h-3.5 w-3.5 shrink-0 text-[#3B82F6]" />
                                )}
                                <Box className="h-3.5 w-3.5 shrink-0 text-[#3B82F6]" />
                                <span className="mo-code truncate font-semibold text-[#E6EDF3]">
                                  {cls.name}
                                </span>
                                {cls.bases.length > 0 && (
                                  <span className="truncate text-[10.5px] text-[#6E7681]">
                                    ({cls.bases.join(", ")})
                                  </span>
                                )}
                              </button>
                              <div className="flex shrink-0 items-center gap-2">
                                {cls.lineStart != null && (
                                  <span className="text-[10.5px] text-[#6E7681] tabular-nums">
                                    L{cls.lineStart}
                                  </span>
                                )}
                                {onOpenFile && (
                                  <button
                                    type="button"
                                    onClick={() => openInSource(selectedFile.path, cls.lineStart, cls.lineEnd, cls.id)}
                                    className="cursor-pointer rounded p-1 text-[#6E7681] hover:bg-[#171E27] hover:text-[#2EA09E]"
                                    aria-label={`Open ${cls.name} in Source Viewer`}
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {clsOpen && cls.methods.length > 0 && (
                              <div className="space-y-1 border-t border-[#1C242E] px-3 py-2 pl-8">
                                {cls.methods.map((m, i) => {
                                  const mName = typeof m === "string" ? m : m?.name || "";
                                  const mLine = typeof m === "object" ? m?.line : null;
                                  return (
                                    <div
                                      key={`${cls.id}-m-${i}`}
                                      className="flex items-center justify-between text-[11px] text-[#8B949E]"
                                    >
                                      <span className="mo-code truncate">{mName}()</span>
                                      {mLine != null && (
                                        <span className="text-[10px] text-[#6E7681]">L{mLine}</span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {selectedFile.symbols.functions.map((fn) => {
                        const isSymSel = selectedSymbol?.id === fn.id;
                        return (
                          <div
                            key={fn.id}
                            onClick={() => setSelectedSymbol(fn)}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border bg-[#11161D] px-3 py-2 text-xs transition-colors ${
                              isSymSel ? "border-[#2EA09E]/50" : "border-[#1C242E] hover:border-[#232D3A]"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <Code2 className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                              <span className="mo-code truncate font-medium text-[#E6EDF3]">
                                {fn.isAsync ? "async " : ""}
                                {fn.name}({fn.params.slice(0, 4).join(", ")}
                                {fn.params.length > 4 ? ", …" : ""})
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {(fn.callers > 0 || fn.callees > 0) && (
                                <span className="text-[10px] text-[#6E7681]">
                                  {fn.callers} in · {fn.callees} out
                                </span>
                              )}
                              {fn.lineStart != null && (
                                <span className="text-[10.5px] text-[#6E7681] tabular-nums">
                                  L{fn.lineStart}
                                </span>
                              )}
                              {onOpenFile && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openInSource(selectedFile.path, fn.lineStart, fn.lineEnd, fn.id);
                                  }}
                                  className="cursor-pointer rounded p-1 text-[#6E7681] hover:bg-[#171E27] hover:text-[#2EA09E]"
                                  aria-label={`Open ${fn.name} in Source Viewer`}
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {selectedFile.symbols.variables.map((v) => {
                        const isSymSel = selectedSymbol?.id === v.id;
                        return (
                          <div
                            key={v.id}
                            onClick={() => setSelectedSymbol(v)}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border bg-[#11161D] px-3 py-1.5 text-xs ${
                              isSymSel ? "border-[#2EA09E]/50" : "border-[#1C242E]"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <Variable className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                              <span className="mo-code truncate text-[#CBD5E1]">{v.name}</span>
                            </div>
                            {v.lineStart != null && (
                              <span className="text-[10.5px] text-[#6E7681] tabular-nums">
                                L{v.lineStart}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Dependencies */}
                {(selectedFile.imports.length > 0 || selectedFile.importedBy.length > 0) && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                      <Link2 className="h-3.5 w-3.5 text-[#2EA09E]" />
                      <span>Dependencies</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {selectedFile.imports.length > 0 && (
                        <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] p-2.5">
                          <div className="mb-1.5 text-[10px] font-semibold text-[#6E7681] uppercase">
                            Imports ({selectedFile.imports.length})
                          </div>
                          <div className="max-h-24 space-y-1 overflow-y-auto">
                            {selectedFile.imports.map((imp) => (
                              <div key={imp} className="mo-code truncate text-[11px] text-[#CBD5E1]">
                                {imp}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {selectedFile.importedBy.length > 0 && (
                        <div className="rounded-[8px] border border-[#1C242E] bg-[#11161D] p-2.5">
                          <div className="mb-1.5 text-[10px] font-semibold text-[#6E7681] uppercase">
                            Imported By ({selectedFile.importedBy.length})
                          </div>
                          <div className="max-h-24 space-y-1 overflow-y-auto">
                            {selectedFile.importedBy.map((src) => (
                              <div key={src} className="mo-code truncate text-[11px] text-[#CBD5E1]">
                                {src}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : selectedFolder ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <Folder className="h-8 w-8 text-[#F59E0B]" />
              <div className="mo-code mt-2 text-sm font-semibold text-[#E6EDF3]">
                {selectedFolder.name}
              </div>
              <div className="mt-1 text-xs text-[#8B949E]">
                {selectedFolder.fileCount} file{selectedFolder.fileCount === 1 ? "" : "s"}
                {selectedFolder.issueCount > 0
                  ? ` · ${selectedFolder.issueCount} health finding${
                      selectedFolder.issueCount === 1 ? "" : "s"
                    }`
                  : ""}
              </div>
              {selectedFolder.path && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("explorer", { dir: selectedFolder.path })}
                  className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#232D3A] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#E6EDF3] hover:border-[#2EA09E]/50"
                >
                  <FolderInput className="h-3.5 w-3.5 text-[#2EA09E]" />
                  Open Folder in Project Explorer
                </button>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <FolderTree className="h-8 w-8 text-[#2EA09E]/70" />
              <div className="mt-2.5 text-sm font-semibold text-[#E6EDF3]">
                Select a file to inspect
              </div>
              <p className="mt-1 max-w-xs text-xs text-[#6E7681]">
                Choose any file from the repository hierarchy to view its symbols, complexity, maintainability findings, and dependencies.
              </p>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
