import React, { useMemo } from "react";
import { Folder, FolderTree, FileCode2, ExternalLink, Route, Workflow } from "lucide-react";
import DirectoryTree from "../DirectoryTree";
import { Badge, Button, Card, Skeleton } from "../ui/Primitives";
import { InfoButton } from "../ui/ContextualHelp";
import { MaskReveal } from "../ui/MotionPrimitives";

export default function RepoExplorer({
  data,
  fileIndex,
  fileIndexLoading,
  selectedDir,
  onSelectDir,
  onOpenFile,
  onViewWorkflow,
  onNavigateToView,
  selectedFile,
  setSelectedFile,
}) {
  const fileKnowledge = useMemo(() => {
    const map = {};
    const nodeById = new Map(data.knowledge_graph.nodes.map((n) => [n.id, n]));
    for (const node of data.knowledge_graph.nodes) {
      if (node.type === "file") {
        map[node.id.replace(/^file:/, "")] = { classes: [], functions: [], variables: [] };
      }
    }
    for (const edge of data.knowledge_graph.edges) {
      if (edge.type === "defines") {
        const fileId = edge.source.replace(/^file:/, "");
        const target = nodeById.get(edge.target);
        if (target && map[fileId]) {
          map[fileId][target.type + "s"]?.push(target);
        }
      }
    }
    return map;
  }, [data]);

  const fileImports = useMemo(() => {
    const map = {};
    for (const edge of data.dependency_graph.edges) {
      if (edge.type === "imports") {
        if (!map[edge.source]) map[edge.source] = [];
        map[edge.source].push(edge.target);
      }
    }
    return map;
  }, [data]);

  const files = useMemo(() => {
    if (fileIndex?.length) return fileIndex;
    return data.dependency_graph.nodes
      .filter((n) => n.type === "file")
      .map((n) => ({
        path: n.id,
        name: n.label,
        dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
        ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "",
        language: "text",
        is_code: true,
        is_entry_point: !!n.metadata?.is_entry_point,
        layer: n.metadata?.layer,
        size: 0,
      }));
  }, [fileIndex, data]);

  const dirFiles = useMemo(() => {
    const dir = selectedDir || "";
    return files.filter((f) => (f.dir || "") === dir);
  }, [files, selectedDir]);

  const sel = useMemo(() => {
    if (selectedFile) {
      const meta = files.find((f) => f.path === selectedFile);
      if (meta) return { id: meta.path, metadata: meta, ...(fileKnowledge[meta.path] || {}) };
    }
    return null;
  }, [selectedFile, files, fileKnowledge]);

  const breadcrumb = (selectedDir || "").split("/").filter(Boolean);

  return (
    <div className="mo-view-enter flex h-full flex-col overflow-hidden bg-transparent p-4 sm:p-5">
      {/* Breadcrumb bar */}
      <div className="mo-glass-l1 mb-3.5 flex flex-wrap items-center gap-2 rounded-[12px] px-4 py-2.5 text-xs">
        <InfoButton helpId="explorer-feature" />
        <span className="text-[11px] font-semibold tracking-wider text-[#6E7681] uppercase">
          Directory
        </span>
        <button
          type="button"
          onClick={() => onSelectDir("")}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 py-1 font-medium transition-colors ${
            breadcrumb.length === 0
              ? "bg-[#232D3A] text-[#E6EDF3]"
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
                    ? "bg-[#232D3A] text-[#E6EDF3]"
                    : "text-[#8B949E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                }`}
              >
                {seg}
              </button>
            </React.Fragment>
          );
        })}
        <span className="ml-auto text-xs font-medium text-[#6E7681]">
          {dirFiles.length} file{dirFiles.length !== 1 ? "s" : ""} in directory
        </span>
      </div>

      {/* Three-column Explorer */}
      <Card className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[290px_280px_1fr] lg:grid-cols-[320px_310px_1fr]">
        {/* Column 1: Tree */}
        <div className="flex min-h-0 flex-col border-b border-[#232D3A]/70 md:border-r md:border-b-0">
          <DirectoryTree
            files={files}
            selectedDir={selectedDir}
            onSelectDir={onSelectDir}
            onOpenFile={onOpenFile}
          />
        </div>

        {/* Column 2: Files */}
        <div className="flex min-h-0 flex-col overflow-y-auto border-b border-[#232D3A]/70 bg-[#0B0F14]/40 py-2 md:border-r md:border-b-0">
          {fileIndexLoading && !files.length ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 7 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : (
            dirFiles.map((f) => {
              const active = selectedFile === f.path;
              return (
                <div
                  key={f.path}
                  onClick={() => setSelectedFile(f.path)}
                  onDoubleClick={() => onOpenFile(f.path)}
                  title={`${f.path} — click to inspect, double-click for source`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedFile(f.path);
                    }
                  }}
                  className={`cursor-pointer border-l-2 px-4 py-2.5 transition-colors ${
                    active
                      ? "border-[#E6EDF3] bg-[#171E27]"
                      : "border-transparent hover:bg-[#171E27]/55"
                  }`}
                >
                  <div className="mo-code truncate text-xs font-semibold text-[#E6EDF3]">
                    {f.name}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-[#6E7681]">
                    <span>{f.layer || f.language || "file"}</span>
                    {f.is_entry_point && (
                      <span className="font-semibold text-amber-200">· entry</span>
                    )}
                    {!!f.size && (
                      <span className="ml-auto">{(f.size / 1024).toFixed(1)} KB</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {!fileIndexLoading && dirFiles.length === 0 && (
            <div className="p-6 text-xs text-[#6E7681]">
              No files directly in this directory. Select a subdirectory from the tree.
            </div>
          )}
        </div>

        {/* Column 3: Inspector */}
        <div className="min-h-0 overflow-y-auto p-6">
          {!sel ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-[12px] border border-[#232D3A] bg-[#0B0F14] text-[#E6EDF3]">
                <FolderTree className="h-5 w-5" />
              </div>
              <div className="text-sm font-semibold text-[#E6EDF3]">
                Select a file to inspect symbols
              </div>
              <p className="text-xs text-[#8B949E]">
                Click once to inspect classes, functions, and imports · double-click to view source
              </p>
            </div>
          ) : (
            <MaskReveal key={sel.id} className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#232D3A]/70 pb-4">
                <div className="min-w-0">
                  <div className="mo-code flex items-center gap-2 text-base font-bold break-all text-[#E6EDF3]">
                    <FileCode2 className="h-4 w-4 shrink-0" />
                    {sel.id}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone="ui">
                      {sel.metadata?.layer || sel.metadata?.language || "Core"}
                    </Badge>
                    {sel.metadata?.is_entry_point && <Badge tone="amber">Entry Point</Badge>}
                    {!!sel.metadata?.size && (
                      <Badge tone="neutral">{(sel.metadata.size / 1024).toFixed(1)} KB</Badge>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onViewWorkflow && sel.metadata?.is_code && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onViewWorkflow({ file: sel.id })}
                    >
                      <Route className="h-3.5 w-3.5" />
                      View Workflow
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => onOpenFile(sel.id)}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    View Source
                  </Button>
                </div>
              </div>

              {sel.classes?.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="text-xs font-bold tracking-wider text-[#6E7681] uppercase">
                    Classes ({sel.classes.length})
                  </h4>
                  <div className="space-y-2.5">
                    {sel.classes.map((cls) => (
                      <div
                        key={cls.id}
                        className="rounded-[10px] border border-[#232D3A] bg-[#0B0F14]/65 p-3.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="mo-code text-xs font-bold text-[#E6EDF3]">
                            {cls.label}
                          </span>
                          {cls.metadata?.kind && cls.metadata.kind !== "class" && (
                            <Badge tone="neutral">{cls.metadata.kind}</Badge>
                          )}
                          {cls.metadata?.is_template && <Badge tone="ui">template</Badge>}
                          {cls.metadata?.is_abstract && <Badge tone="amber">abstract</Badge>}
                          {cls.metadata?.line != null && (
                            <button
                              type="button"
                              onClick={() => onOpenFile(sel.id, cls.metadata.line)}
                              className="mo-code cursor-pointer text-[11px] font-semibold text-[#8B949E] underline hover:text-[#E6EDF3]"
                            >
                              line {cls.metadata.line}
                            </button>
                          )}
                          {cls.metadata?.namespace && (
                            <span className="mo-code text-[11px] text-[#6E7681]">
                              ns: {cls.metadata.namespace}
                            </span>
                          )}
                          {cls.metadata?.bases?.length > 0 && (
                            <span className="text-xs text-[#6E7681]">
                              extends {cls.metadata.bases.join(", ")}
                            </span>
                          )}
                        </div>
                        {cls.metadata?.methods?.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {cls.metadata.methods.map((m, idx) => (
                              <span
                                key={`${m.name || m}-${idx}`}
                                className="mo-code rounded-[8px] border border-[#232D3A] bg-[#11161D] px-2 py-0.5 text-[11px] text-[#8B949E]"
                              >
                                {m.is_async ? "async " : ""}
                                {m.name}({(m.params || []).slice(0, 4).join(", ")})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {sel.functions?.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="text-xs font-bold tracking-wider text-[#6E7681] uppercase">
                    Functions ({sel.functions.length})
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {sel.functions.map((fn) => (
                      <div
                        key={fn.id}
                        className="inline-flex items-center overflow-hidden rounded-[8px] border border-[#232D3A] bg-[#0B0F14]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onOpenFile(
                              sel.id,
                              fn.metadata?.line,
                              fn.metadata?.end_line,
                              fn.id
                            )
                          }
                          title="Open source at function definition"
                          className="mo-code cursor-pointer px-2.5 py-1 text-xs font-medium text-[#E6EDF3] transition-colors hover:bg-[#232D3A]"
                        >
                          {fn.metadata?.is_async ? "async " : ""}
                          {fn.metadata?.is_template ? "template " : ""}
                          {fn.metadata?.is_declaration ? "decl " : ""}
                          {fn.label}
                          {fn.metadata?.params?.length
                            ? `(${fn.metadata.params.slice(0, 4).join(", ")}${fn.metadata.params.length > 4 ? "…" : ""})`
                            : "()"}
                          {fn.metadata?.returns ? ` → ${fn.metadata.returns}` : ""}
                        </button>
                        {onNavigateToView && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateToView("functions", {
                                symbol: {
                                  id: fn.id,
                                  file: sel.id,
                                  line_start: fn.metadata?.line,
                                },
                              })
                            }
                            title={`Locate ${fn.label} in Function Map`}
                            className="cursor-pointer border-l border-[#232D3A] px-2 py-1 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                          >
                            <Workflow className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {onViewWorkflow && (
                          <button
                            type="button"
                            onClick={() =>
                              onViewWorkflow({
                                file: sel.id,
                                line: fn.metadata?.line,
                                functionFqn: fn.id,
                                functionName: fn.label,
                              })
                            }
                            title={`Locate ${fn.label} in Workflow Explorer`}
                            className="cursor-pointer border-l border-[#232D3A] px-2 py-1 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
                          >
                            <Route className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {sel.variables?.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="text-xs font-bold tracking-wider text-[#6E7681] uppercase">
                    Variables ({sel.variables.length})
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {sel.variables.map((v) => (
                      <Badge key={v.id} tone="neutral">
                        <span className="mo-code">
                          {v.label}
                          {v.metadata?.type ? `: ${v.metadata.type}` : ""}
                        </span>
                      </Badge>
                    ))}
                  </div>
                </section>
              )}

              {fileImports[sel.id]?.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="text-xs font-bold tracking-wider text-[#6E7681] uppercase">
                    Imports ({fileImports[sel.id].length})
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {fileImports[sel.id].map((imp, i) => (
                      <Badge key={i} tone={imp.startsWith("pkg:") ? "amber" : "neutral"}>
                        <span className="mo-code">
                          {imp.startsWith("pkg:") ? `pkg: ${imp.slice(4)}` : imp}
                        </span>
                      </Badge>
                    ))}
                  </div>
                </section>
              )}

              {sel.metadata?.is_entry_point && (
                <section className="rounded-[10px] border border-amber-700/60 bg-amber-950/35 p-4">
                  <h4 className="text-xs font-bold tracking-wider text-amber-200 uppercase">
                    Entry Point
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-amber-100/90">
                    This file is detected as an application entry point (main module or{" "}
                    <code className="mo-code font-semibold">if __name__ == &quot;__main__&quot;</code>{" "}
                    guard).
                  </p>
                </section>
              )}
            </MaskReveal>
          )}
        </div>
      </Card>
    </div>
  );
}
