import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Files,
  Box,
  Code2,
  Bookmark,
  Link2,
  Layers,
  GitFork,
  Workflow,
  Route,
  FolderTree,
  SlidersHorizontal,
  ArrowRightLeft,
  Sparkles,
  Zap,
  HeartPulse,
  ArrowRight,
  Folder,
  AlertTriangle,
  FileCode2,
} from "lucide-react";
import DirectoryTree from "../DirectoryTree";
import DirTreemap from "../DirTreemap";
import ExportMenu from "../ExportMenu";
import { InfoButton } from "../ui/ContextualHelp";
import { Badge, Button, Card, PageHeader } from "../ui/Primitives";

// Tracks which analyzed repository sessions have already played their entrance counter animation
const animatedOverviewSessions = new Set();

function useAnimatedCounters(targets, sessionId, enabled) {
  const shouldAnimate =
    enabled &&
    !!sessionId &&
    !animatedOverviewSessions.has(sessionId) &&
    typeof window !== "undefined" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const [counts, setCounts] = useState(() =>
    shouldAnimate ? targets.map(() => 0) : targets
  );
  const [countingFlags, setCountingFlags] = useState(() =>
    shouldAnimate ? targets.map((t) => t > 0) : targets.map(() => false)
  );

  useEffect(() => {
    if (!enabled) return;

    if (!shouldAnimate) {
      if (sessionId) animatedOverviewSessions.add(sessionId);
      setCounts(targets);
      setCountingFlags(targets.map(() => false));
      return;
    }

    let rafId = null;
    const startTime = performance.now();

    const durations = targets.map((val) => {
      const magnitude = Math.log10(Math.max(1, val) + 1);
      return Math.round(1250 + Math.min(650, magnitude * 190));
    });
    const staggers = targets.map((_, idx) => idx * 75);

    const tick = (now) => {
      let anyActive = false;
      const nextCounts = new Array(targets.length);
      const nextFlags = new Array(targets.length);

      for (let i = 0; i < targets.length; i++) {
        const target = Math.max(0, Number(targets[i]) || 0);
        const elapsed = now - startTime - staggers[i];

        if (elapsed <= 0) {
          nextCounts[i] = 0;
          nextFlags[i] = target > 0;
          anyActive = true;
        } else if (elapsed >= durations[i] || target === 0) {
          nextCounts[i] = target;
          nextFlags[i] = false;
        } else {
          const t = elapsed / durations[i];
          const eased = 1 - Math.pow(1 - t, 3.5);
          nextCounts[i] = Math.round(target * eased);
          nextFlags[i] = true;
          anyActive = true;
        }
      }

      setCounts(nextCounts);
      setCountingFlags(nextFlags);

      if (anyActive) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        animatedOverviewSessions.add(sessionId);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
    // Re-run only when sessionId or validity changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, enabled]);

  return { counts, countingFlags };
}

export default function Overview({
  data,
  sessionId,
  repoName,
  repoFullLabel,
  fileIndex,
  selectedDir,
  onSelectDir,
  onNavigate,
  onOpenFile,
}) {
  const valid = !!(
    data &&
    data.summary &&
    data.architecture_map &&
    data.dependency_graph &&
    data.knowledge_graph
  );
  const treemapWrapRef = useRef(null);
  const summary = data?.summary || {};
  const architecture_map = data?.architecture_map || { nodes: [], edges: [] };
  const dependency_graph = data?.dependency_graph || { nodes: [], edges: [] };

  const statDefinitions = useMemo(
    () => [
      {
        label: "Files",
        value: Number(summary.file_count ?? 0),
        icon: Files,
        type: "files",
        hint: "Browse files",
      },
      {
        label: "Classes",
        value: Number(summary.class_count ?? 0),
        icon: Box,
        type: "classes",
        hint: "Inspect classes",
      },
      {
        label: "Functions",
        value: Number(summary.function_count ?? 0),
        icon: Code2,
        type: "functions",
        hint: "Inspect functions",
      },
      {
        label: "Variables",
        value: Number(summary.variable_count ?? 0),
        icon: Bookmark,
        type: "variables",
        hint: "Inspect variables",
      },
      {
        label: "Imports",
        value: Number(summary.import_count ?? 0),
        icon: Link2,
        type: "imports",
        hint: "Trace imports",
      },
      {
        label: "Arch Nodes",
        value: Number(architecture_map.nodes?.length ?? 0),
        icon: Layers,
        type: "archnodes",
        hint: "Directories",
      },
      {
        label: "Dep Edges",
        value: Number(dependency_graph.edges?.length ?? 0),
        icon: GitFork,
        type: "depedges",
        hint: "Dependencies",
      },
    ],
    [summary, architecture_map, dependency_graph]
  );

  const targets = useMemo(() => statDefinitions.map((s) => s.value), [statDefinitions]);
  const { counts, countingFlags } = useAnimatedCounters(targets, sessionId, valid);

  const files = useMemo(() => fileIndex || [], [fileIndex]);

  const dirFiles = useMemo(() => {
    const dir = selectedDir || "";
    return files.filter((f) => (f.dir || "") === dir);
  }, [files, selectedDir]);

  const dirFileCount = dirFiles.length;
  const subtreeCount = useMemo(() => {
    const dir = selectedDir || "";
    if (!dir) return files.length;
    return files.filter((f) => f.dir === dir || f.dir.startsWith(dir + "/")).length;
  }, [files, selectedDir]);

  const entryPoints = useMemo(() => {
    const fromIndex = files.filter((f) => f.is_entry_point).slice(0, 12);
    if (fromIndex.length > 0) {
      return fromIndex.map((f) => ({ id: f.path, label: f.path, language: f.language }));
    }
    return dependency_graph.nodes
      .filter((n) => n.metadata?.is_entry_point)
      .slice(0, 12)
      .map((n) => ({ id: n.id, label: n.label, language: null }));
  }, [files, dependency_graph]);

  if (!valid) {
    return (
      <div className="p-8 text-sm text-[#E6EDF3]">
        Error: Analysis data is missing or malformed.
      </div>
    );
  }

  const externalPkgs = dependency_graph.nodes
    .filter((n) => n.type === "package")
    .slice(0, 10);

  const breadcrumb = (selectedDir || "").split("/").filter(Boolean);

  return (
    <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-7xl space-y-8">
        <PageHeader
          icon={Layers}
          title="Repository Overview"
          helpId="overview-feature"
          subtitle={
            repoFullLabel
              ? `Structural telemetry for ${repoFullLabel} across files, symbols, call relationships, and module dependencies.`
              : "Structural telemetry across files, symbols, call relationships, and module dependencies."
          }
          actions={
            <div className="flex w-full max-w-[320px] shrink-0 flex-col items-end gap-1.5 text-right min-[900px]:w-[320px]">
              {summary.analysis_status && (
                <div className="flex items-center gap-2 text-xs font-medium text-[#E6EDF3]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#2EA09E]" />
                  <span>
                    {summary.analysis_status === "complete"
                      ? "Analysis Complete"
                      : summary.analysis_status === "partial"
                      ? "Partial Analysis"
                      : "Unsupported Only"}
                  </span>
                  <InfoButton helpId="metric-analysis-status" />
                </div>
              )}
              {(() => {
                const LANGUAGE_RAMP = [
                  "#2EA09E",
                  "#3B82F6",
                  "#D97706",
                  "#8B949E",
                  "#64748B",
                  "#475569",
                ];
                const rawLangs =
                  summary.language_breakdown?.length > 0
                    ? summary.language_breakdown
                    : (summary.languages || []).map((lang) => ({
                        id: lang,
                        name: lang,
                        files: null,
                        supported: true,
                        status: "supported",
                        parse_errors: 0,
                      }));
                const totalLangFiles = rawLangs.reduce(
                  (acc, l) => acc + (Number(l.files) || 0),
                  0
                );
                const segments = rawLangs.map((lang, idx) => {
                  const files = Number(lang.files) || 0;
                  const pct =
                    totalLangFiles > 0 ? (files / totalLangFiles) * 100 : 0;
                  return {
                    ...lang,
                    pct,
                    color: LANGUAGE_RAMP[idx % LANGUAGE_RAMP.length],
                  };
                });

                return (
                  <div className="flex w-full flex-col items-end gap-1.5 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
                      {segments.map((seg) => (
                        <div
                          key={seg.id || seg.name}
                          className="flex items-center gap-1.5"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span className="font-medium text-[#E6EDF3]">
                            {seg.name}
                          </span>
                          {seg.files != null && (
                            <span className="font-semibold text-[#E6EDF3] tabular-nums">
                              {seg.files.toLocaleString()}
                            </span>
                          )}
                          {!seg.supported && (
                            <span className="text-[11px] text-[#8B949E]">
                              ({seg.status})
                            </span>
                          )}
                          {totalLangFiles > 0 && seg.files > 0 && (
                            <span className="text-[11px] text-[#8B949E] tabular-nums">
                              ({seg.pct.toFixed(1)}%)
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                    {totalLangFiles > 0 && (
                      <div className="flex h-[6px] w-[280px] min-w-[280px] max-w-[280px] overflow-hidden rounded-full bg-[#171E27]">
                        {segments
                          .filter((s) => Number(s.files) > 0)
                          .map((seg) => (
                            <div
                              key={seg.id || seg.name}
                              style={{
                                width: `${seg.pct}%`,
                                backgroundColor: seg.color,
                              }}
                              className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
                              title={`${seg.name}: ${seg.pct.toFixed(1)}%`}
                            />
                          ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          }
        />

        {summary.truncated && (
          <div className="mo-glass-l2 flex items-center gap-3 px-4 py-3 text-xs font-medium text-[#E6EDF3]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#8B949E]" />
            <span>
              Large repository detected — analysis was capped at the first{" "}
              <strong>{summary.file_count.toLocaleString()}</strong> files.
            </span>
          </div>
        )}

        {summary.parse_errors?.length > 0 && (
          <div className="mo-glass-l2 flex items-start gap-3 px-4 py-3 text-xs text-[#E6EDF3]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8B949E]" />
            <div className="space-y-1">
              <div className="font-semibold">
                {summary.parse_errors.length} file(s) had syntax or parsing errors (remaining valid files were analyzed):
              </div>
              <div className="mo-code flex flex-wrap gap-2 text-[11px] text-[#8B949E]">
                {summary.parse_errors.slice(0, 5).map((pe, idx) => (
                  <span key={idx}>
                    {pe.file}: {pe.error}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Seven Animated Clickable KPI Cards */}
        <section className="mo-stagger grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
          {statDefinitions.map(({ label, icon: Icon, type, hint }, idx) => {
            const isCounting = countingFlags[idx];
            const displayValue = counts[idx] ?? 0;
            return (
              <Card
                key={type}
                className="glass-island interactive-card cursor-pointer flex flex-col justify-between p-4"
                onClick={() => onNavigate("detail", { type })}
                title={`Open ${label} details`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onNavigate("detail", { type });
                  }
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
                    {label}
                  </span>
                  <Icon
                    className={`h-4 w-4 transition-colors duration-200 ${
                      isCounting ? "text-[#E6EDF3]" : "text-[#8B949E]"
                    }`}
                    strokeWidth={1.8}
                  />
                </div>
                <div
                  className="mt-3 text-2xl font-bold tracking-tight text-[#E6EDF3] tabular-nums transition-colors duration-200"
                >
                  {displayValue.toLocaleString()}
                </div>
                <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-[#8B949E]">
                  <span>{hint}</span>
                  <ArrowRight className="h-3 w-3" />
                </div>
              </Card>
            );
          })}
        </section>

        {/* Quick Workspace Navigation */}
        <section>
          <div className="mb-3 text-xs font-semibold tracking-wider text-[#6E7681] uppercase">
            Quick Workspaces
          </div>
          <div className="flex flex-wrap gap-2.5">
            {[
              { label: "Simplified Map", view: "simplified", icon: SlidersHorizontal, primary: true },
              { label: "Function Map", view: "functions", icon: Workflow, primary: true },
              { label: "Workflow Explorer", view: "workflows", icon: Route, primary: true },
              { label: "Data Flow", view: "dataflow", icon: ArrowRightLeft, primary: true },
              { label: "Dependency Graph", view: "dependencies", icon: GitFork, primary: true },
              { label: "Project Explorer", view: "explorer", icon: FolderTree },
              { label: "AI Assistant", view: "ai", icon: Sparkles },
              { label: "Change Impact", view: "impact", icon: Zap },
              { label: "Code Health", view: "health", icon: HeartPulse },
            ].map(({ label, view, icon: Icon, primary }) => (
              <Button
                key={view}
                size="md"
                variant={primary ? "primary" : "secondary"}
                className="interactive-card border-0"
                onClick={() => onNavigate(view)}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {label}
              </Button>
            ))}
          </div>
        </section>

        {/* Embedded Explorer Split */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-[330px_1fr]">
          <Card className="flex h-[440px] flex-col overflow-hidden">
            <DirectoryTree
              files={files}
              selectedDir={selectedDir}
              onSelectDir={onSelectDir}
              onOpenFile={onOpenFile}
            />
          </Card>

          <Card className="flex h-[440px] flex-col overflow-hidden p-5">
            <div className="mb-3 flex flex-wrap items-center gap-1.5 border-b border-[#1C242E] pb-3 text-xs">
              <button
                type="button"
                onClick={() => onSelectDir("")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 py-1 font-medium transition-colors ${
                  breadcrumb.length === 0
                    ? "bg-[#171E27] text-[#E6EDF3]"
                    : "text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                }`}
              >
                <Folder className="h-3.5 w-3.5" />
                root
              </button>
              {breadcrumb.map((seg, i) => {
                const isLast = i === breadcrumb.length - 1;
                return (
                  <React.Fragment key={i}>
                    <span className="text-[#6E7681]">/</span>
                    <button
                      type="button"
                      onClick={() => onSelectDir(breadcrumb.slice(0, i + 1).join("/"))}
                      className={`cursor-pointer rounded-[8px] px-2.5 py-1 font-medium transition-colors ${
                        isLast
                          ? "bg-[#171E27] text-[#E6EDF3]"
                          : "text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                      }`}
                    >
                      {seg}
                    </button>
                  </React.Fragment>
                );
              })}
              <span className="ml-auto text-[11.5px] font-medium text-[#6E7681]">
                {dirFileCount} file{dirFileCount !== 1 ? "s" : ""} here · {subtreeCount} in subtree
              </span>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto pr-1">
              {dirFiles.length === 0 && (
                <div className="py-8 text-center text-xs text-[#6E7681]">
                  No files directly in this directory. Select a subdirectory in the tree or open Project Explorer.
                </div>
              )}
              {dirFiles.map((f) => (
                <div
                  key={f.path}
                  className="mo-tree-row flex cursor-pointer items-center gap-3 px-3 py-2 text-xs text-[#E6EDF3]"
                  onClick={() => onOpenFile(f.path)}
                  title={`Open ${f.path}`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenFile(f.path);
                    }
                  }}
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />
                  <span className="mo-code min-w-0 flex-1 truncate font-medium">
                    {f.name}
                  </span>
                  {f.is_entry_point && <Badge tone="amber">entry</Badge>}
                  {f.is_code && <Badge tone="neutral">{f.language}</Badge>}
                  <span className="w-14 text-right text-[11px] text-[#6E7681]">
                    {f.size ? `${(f.size / 1024).toFixed(1)} KB` : ""}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </section>

        {/* Directory Treemap */}
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                Directory Distribution
              </h3>
              <p className="mt-0.5 text-xs text-[#6E7681]">
                Click any module block to filter the directory explorer above.
              </p>
            </div>
            <ExportMenu
              getSvg={() => treemapWrapRef.current?.querySelector("svg")}
              getGraphData={() => ({
                nodes: (architecture_map.nodes || []).map((n) => ({
                  id: n.id,
                  label: n.label,
                  type: "directory",
                  metadata: n.metadata,
                })),
                edges: [],
              })}
              visualizationName="Directory Treemap"
              vizSlug="directory-treemap"
              title="Directory Distribution Treemap"
              subtitle={`${files.length} files across analyzed directories`}
              disabled={!treemapWrapRef.current?.querySelector("svg") && files.length === 0}
            />
          </div>
          <div ref={treemapWrapRef}>
            <DirTreemap files={files} onSelectDir={onSelectDir} />
          </div>
        </Card>

        {/* Entry Points & Summary */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
              <h3 className="text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                Entry Points
              </h3>
              <span className="text-[11px] text-[#6E7681]">Click to view source</span>
            </div>
            {entryPoints.length === 0 ? (
              <div className="py-4 text-xs text-[#6E7681]">No entry points detected.</div>
            ) : (
              <div>
                <div className="flex items-center justify-between pb-2 text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
                  <span>File</span>
                  <span>Language</span>
                </div>
                <div className="divide-y divide-[#1C242E]">
                  {entryPoints.map((f) => (
                    <div
                      key={f.id}
                      className="mo-row-hover flex cursor-pointer items-center justify-between gap-3 py-2.5 text-xs"
                      onClick={() => onOpenFile(f.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenFile(f.id);
                        }
                      }}
                    >
                      <span className="mo-code min-w-0 truncate font-medium text-[#E6EDF3]">
                        {f.label}
                      </span>
                      <div className="flex shrink-0 items-center gap-3">
                        {f.language && <span className="text-[#8B949E]">{f.language}</span>}
                        <span className="text-[#2EA09E]">entry</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card className="flex flex-col justify-between p-5">
            <div>
              <div className="mb-3 border-b border-[#1C242E] pb-2.5">
                <h3 className="text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                  Analysis Summary
                </h3>
              </div>
              <div className="flex items-center justify-between pb-2 text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
                <span>Metric</span>
                <span>Total</span>
              </div>
              <div className="divide-y divide-[#1C242E]">
                {[
                  ["Analyzed source files", summary.file_count],
                  ["Architecture nodes", architecture_map.nodes.length],
                  ["Dependency edges", dependency_graph.edges.length],
                  ["Knowledge nodes", data.knowledge_graph.nodes.length],
                  ["Source bytes scanned", summary.source_bytes],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <span className="font-medium text-[#8B949E]">{label}</span>
                    <span className="font-semibold text-[#E6EDF3] tabular-nums">
                      {typeof value === "number" ? value.toLocaleString() : "–"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 pt-2">
              <Button variant="primary" size="md" magnetic onClick={() => onNavigate("health")}>
                <HeartPulse className="h-4 w-4" />
                Open Code Health
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Card>
        </section>

        {/* External Packages */}
        {externalPkgs.length > 0 && (
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[#1C242E] pb-2.5">
              <h3 className="text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                External Dependencies
              </h3>
              {dependency_graph.nodes.filter((n) => n.type === "package").length > 10 && (
                <button
                  type="button"
                  onClick={() => onNavigate("detail", { type: "imports" })}
                  className="cursor-pointer text-xs font-semibold text-[#E6EDF3] hover:underline"
                >
                  View all imports →
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {externalPkgs.map((pkg) => (
                <Badge key={pkg.id} tone="neutral">
                  {pkg.label}
                </Badge>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
