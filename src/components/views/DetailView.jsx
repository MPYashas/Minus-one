import React, { useMemo, useState } from "react";
import {
  Files,
  Box,
  Code2,
  Bookmark,
  Link2,
  Layers,
  GitFork,
  ArrowLeft,
  Search,
  ExternalLink,
} from "lucide-react";
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from "../ui/Primitives";

const TYPE_META = {
  files: { title: "Repository Files", icon: Files, desc: "Every file retained from the analyzed repository." },
  classes: { title: "Detected Classes", icon: Box, desc: "Classes extracted from the repository sources." },
  functions: { title: "Detected Functions", icon: Code2, desc: "Functions and methods extracted from the repository sources." },
  variables: { title: "Detected Variables", icon: Bookmark, desc: "Module-level variables extracted from the repository sources." },
  imports: { title: "Repository Imports", icon: Link2, desc: "File-to-file and file-to-package import relationships." },
  archnodes: { title: "Architecture Nodes", icon: Layers, desc: "Directory-level architecture nodes with layer classification." },
  depedges: { title: "Dependency Edges", icon: GitFork, desc: "File dependency connections discovered during analysis." },
};

const fmt = {
  size: (bytes) => {
    if (!bytes) return "–";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  },
};

function useSort(items, initialKey) {
  const [key, setKey] = useState(initialKey);
  const [dir, setDir] = useState(1);
  const sort = (k) => {
    if (k === key) setDir((d) => -d);
    else {
      setKey(k);
      setDir(1);
    }
  };
  const sorted = useMemo(() => {
    if (!key) return items;
    return [...items].sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av ?? "").localeCompare(String(bv ?? "")) * dir;
    });
  }, [items, key, dir]);
  return { sorted, key, dir, sort };
}

function Th({ label, k, sort, sortKey, dir, width }) {
  return (
    <th
      onClick={() => sort(k)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          sort(k);
        }
      }}
      role="button"
      tabIndex={0}
      style={{ width }}
      className="cursor-pointer border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider whitespace-nowrap text-[#8B949E] uppercase select-none hover:text-[#E6EDF3]"
    >
      {label}
      {sortKey === k && <span className="ml-1 text-[#E6EDF3]">{dir === 1 ? "▲" : "▼"}</span>}
    </th>
  );
}

function SkeletonRows({ n = 7 }) {
  return (
    <Card className="space-y-2 p-4">
      {Array.from({ length: n }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </Card>
  );
}

function Toolbar({ search, setSearch, placeholder, children }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2.5">
      <div className="relative min-w-[220px] flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
        <input
          className="w-full rounded-[10px] border border-[#232D3A] bg-[#11161D] py-2 pr-3 pl-9 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/65 focus:outline-none"
          placeholder={placeholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {children}
    </div>
  );
}

const selectCls =
  "rounded-[10px] border border-[#232D3A] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#E6EDF3] focus:border-[#8B949E]/65 focus:outline-none";

function FilesView({ data, fileIndex, fileIndexLoading, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [extFilter, setExtFilter] = useState("all");
  const [dirFilter, setDirFilter] = useState("");

  const files = useMemo(() => {
    return fileIndex?.length
      ? fileIndex
      : data.dependency_graph.nodes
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
          }));
  }, [fileIndex, data]);

  const exts = useMemo(() => ["all", ...new Set(files.map((f) => f.ext).filter(Boolean).sort())], [files]);
  const dirs = useMemo(() => {
    const out = ["", ...new Set(files.map((f) => f.dir).filter(Boolean))];
    return out.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  }, [files]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return files.filter(
      (f) =>
        (!q || f.path.toLowerCase().includes(q)) &&
        (extFilter === "all" || f.ext === extFilter) &&
        (!dirFilter || f.dir === dirFilter)
    );
  }, [files, search, extFilter, dirFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "path");

  if (fileIndexLoading) return <SkeletonRows n={8} />;

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search files by name or path…">
        <select className={selectCls} value={extFilter} onChange={(e) => setExtFilter(e.target.value)}>
          {exts.map((x) => (
            <option key={x} value={x}>
              {x === "all" ? "All extensions" : x}
            </option>
          ))}
        </select>
        <select className={selectCls} value={dirFilter} onChange={(e) => setDirFilter(e.target.value)}>
          <option value="">All directories</option>
          {dirs.filter(Boolean).slice(0, 200).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </Toolbar>
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} of {files.length.toLocaleString()} files
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No files match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="File" k="name" sort={sort} sortKey={key} dir={dir} />
                <Th label="Path" k="path" sort={sort} sortKey={key} dir={dir} />
                <Th label="Ext" k="ext" sort={sort} sortKey={key} dir={dir} width="80px" />
                <Th label="Language" k="language" sort={sort} sortKey={key} dir={dir} width="120px" />
                <Th label="Size" k="size" sort={sort} sortKey={key} dir={dir} width="90px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((f) => (
                <tr key={f.path} className="mo-row-hover">
                  <td className="mo-code px-3.5 py-2.5 font-semibold">
                    {f.name} {f.is_entry_point && <Badge tone="amber">entry</Badge>}
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">{f.dir || "root"}</td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{f.ext || "–"}</td>
                  <td className="px-3.5 py-2.5 text-[#8B949E]">{f.language}</td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{fmt.size(f.size)}</td>
                  <td className="px-3.5 py-2.5">
                    <Button size="sm" variant="primary" onClick={() => onOpenFile(f.path)}>
                      <ExternalLink className="h-3 w-3" />
                      View
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function ClassesView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);

  const classes = useMemo(() => data.knowledge_graph.nodes.filter((n) => n.type === "class"), [data]);
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return classes.filter(
      (c) =>
        !q ||
        c.label.toLowerCase().includes(q) ||
        (c.metadata?.file || "").toLowerCase().includes(q)
    );
  }, [classes, search]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search classes or files…" />
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} of {classes.length.toLocaleString()} classes
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No classes match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Class" k="label" sort={sort} sortKey={key} dir={dir} />
                <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
                <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="70px" />
                <Th label="Bases" k="bases" sort={sort} sortKey={key} dir={dir} width="180px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((c) => (
                <React.Fragment key={c.id}>
                  <tr
                    className="mo-row-hover cursor-pointer"
                    onClick={() => setExpanded(expanded === c.id ? null : c.id)}
                  >
                    <td className="px-3.5 py-2.5 font-semibold">
                      <span className="mo-code">{c.label}</span>
                      {c.metadata?.methods?.length > 0 && (
                        <Badge tone="neutral" className="ml-2">
                          {c.metadata.methods.length} methods
                        </Badge>
                      )}
                    </td>
                    <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">{c.metadata?.file || "–"}</td>
                    <td className="px-3.5 py-2.5 text-[#6E7681]">{c.metadata?.line ?? "–"}</td>
                    <td className="px-3.5 py-2.5 text-[#8B949E]">
                      {(c.metadata?.bases || []).join(", ") || "–"}
                    </td>
                    <td className="px-3.5 py-2.5">
                      {c.metadata?.file && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenFile(c.metadata.file, c.metadata.line);
                          }}
                        >
                          View
                        </Button>
                      )}
                    </td>
                  </tr>
                  {expanded === c.id && (
                    <tr>
                      <td colSpan={5} className="bg-[#0B0F14]/65 px-4 py-3">
                        <div className="mb-2 text-[11px] font-bold tracking-wider text-[#6E7681] uppercase">
                          Methods &amp; properties
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(c.metadata?.methods || []).map((m, idx) => (
                            <span
                              key={`${m.name || m}-${idx}`}
                              className="mo-code rounded-[8px] border border-[#232D3A] bg-[#11161D] px-2.5 py-1 text-[11.5px] text-[#8B949E]"
                            >
                              {m.is_async ? "async " : ""}
                              {typeof m === "string" ? m : m.name}({(m.params || []).join(", ")})
                              {m.line ? ` :${m.line}` : ""}
                            </span>
                          ))}
                          {(c.metadata?.methods || []).length === 0 && (
                            <span className="text-xs text-[#6E7681]">No methods detected.</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function FunctionsView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState("all");

  const functions = useMemo(
    () => data.knowledge_graph.nodes.filter((n) => n.type === "function"),
    [data]
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return functions.filter((f) => {
      const file = f.metadata?.file || "";
      const lang = (f.metadata?.language || "").toLowerCase();
      const isPy = file.endsWith(".py") || lang === "python";
      const isJs = /\.(js|jsx|ts|tsx|mjs|cjs)$/.test(file);
      const isJava = file.endsWith(".java") || lang === "java";
      const isC = (file.endsWith(".c") || file.endsWith(".h")) && lang !== "c++";
      const isCpp = /\.(cpp|cc|cxx|hpp|hh|hxx)$/.test(file) || lang === "c++";
      return (
        (!q || f.label.toLowerCase().includes(q) || file.toLowerCase().includes(q)) &&
        (langFilter === "all" ||
          (langFilter === "python" && isPy) ||
          (langFilter === "js" && isJs) ||
          (langFilter === "java" && isJava) ||
          (langFilter === "c" && isC) ||
          (langFilter === "cpp" && isCpp))
      );
    });
  }, [functions, search, langFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search functions or files…">
        <select className={selectCls} value={langFilter} onChange={(e) => setLangFilter(e.target.value)}>
          <option value="all">All languages</option>
          <option value="python">Python</option>
          <option value="js">JS / TS</option>
          <option value="java">Java</option>
          <option value="c">C</option>
          <option value="cpp">C++</option>
        </select>
      </Toolbar>
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} of {functions.length.toLocaleString()} functions
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No functions match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Function" k="label" sort={sort} sortKey={key} dir={dir} />
                <Th label="Parameters" k="params" sort={sort} sortKey={key} dir={dir} width="220px" />
                <Th label="Returns" k="returns" sort={sort} sortKey={key} dir={dir} width="120px" />
                <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
                <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="70px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((f) => (
                <tr key={f.id}>
                  <td className="mo-code px-3.5 py-2.5 font-semibold whitespace-nowrap">
                    {f.metadata?.is_async && <Badge tone="amber" className="mr-1.5">async</Badge>}
                    {f.label}()
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">
                    {(f.metadata?.params || []).length ? f.metadata.params.join(", ") : "–"}
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">
                    {f.metadata?.returns || "–"}
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">{f.metadata?.file || "–"}</td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{f.metadata?.line ?? "–"}</td>
                  <td className="px-3.5 py-2.5">
                    {f.metadata?.file && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => onOpenFile(f.metadata.file, f.metadata.line)}
                      >
                        View
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function VariablesView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState("all");

  const variables = useMemo(
    () => data.knowledge_graph.nodes.filter((n) => n.type === "variable"),
    [data]
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return variables.filter(
      (v) =>
        (!q ||
          v.label.toLowerCase().includes(q) ||
          (v.metadata?.file || "").toLowerCase().includes(q)) &&
        (scopeFilter === "all" || (v.metadata?.scope || "module") === scopeFilter)
    );
  }, [variables, search, scopeFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search variables or files…">
        <select className={selectCls} value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
          <option value="all">All scopes</option>
          <option value="module">module</option>
        </select>
      </Toolbar>
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} of {variables.length.toLocaleString()} variables
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No variables match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Variable" k="label" sort={sort} sortKey={key} dir={dir} />
                <Th label="Type" k="type" sort={sort} sortKey={key} dir={dir} width="140px" />
                <Th label="Scope" k="scope" sort={sort} sortKey={key} dir={dir} width="100px" />
                <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
                <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="70px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((v) => (
                <tr key={v.id}>
                  <td className="mo-code px-3.5 py-2.5 font-semibold">{v.label}</td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">{v.metadata?.type || "–"}</td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{v.metadata?.scope || "module"}</td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">{v.metadata?.file || "–"}</td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{v.metadata?.line ?? "–"}</td>
                  <td className="px-3.5 py-2.5">
                    {v.metadata?.file && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => onOpenFile(v.metadata.file, v.metadata.line)}
                      >
                        View
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function ImportsView({ data, onOpenFile, onNavigate }) {
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("all");

  const rows = useMemo(() => {
    const nodes = new Map(data.dependency_graph.nodes.map((n) => [n.id, n]));
    return data.dependency_graph.edges
      .filter((e) => e.type === "imports")
      .map((e) => {
        const target = nodes.get(e.target);
        const source = nodes.get(e.source);
        return {
          key: `${e.source}->${e.target}`,
          source: e.source,
          sourceLabel: source?.label || e.source,
          target: e.target,
          targetLabel: target?.label || e.target,
          isPackage: e.target.startsWith("pkg:"),
          packageName: e.target.startsWith("pkg:") ? e.target.slice(4) : null,
          weight: e.weight,
        };
      });
  }, [data]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return rows.filter(
      (r) =>
        (!q ||
          r.source.toLowerCase().includes(q) ||
          (r.isPackage
            ? r.packageName.toLowerCase().includes(q)
            : r.target.toLowerCase().includes(q))) &&
        (kindFilter === "all" ||
          (kindFilter === "internal" && !r.isPackage) ||
          (kindFilter === "external" && r.isPackage))
    );
  }, [rows, search, kindFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "source");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search by importing file or module…">
        <select className={selectCls} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">All imports</option>
          <option value="internal">Internal (file → file)</option>
          <option value="external">External (file → package)</option>
        </select>
      </Toolbar>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E7681]">
        <span>
          {filtered.length.toLocaleString()} of {rows.length.toLocaleString()} import relationships
        </span>
        <button
          type="button"
          onClick={() => onNavigate("dependencies")}
          className="cursor-pointer font-semibold text-[#E6EDF3] hover:underline"
        >
          Open Dependency Graph →
        </button>
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No imports match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Source file" k="source" sort={sort} sortKey={key} dir={dir} />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Type
                </th>
                <Th label="Imports" k="target" sort={sort} sortKey={key} dir={dir} />
                <Th label="Weight" k="weight" sort={sort} sortKey={key} dir={dir} width="80px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((r) => (
                <tr key={r.key}>
                  <td className="mo-code px-3.5 py-2.5 font-semibold">
                    <button
                      type="button"
                      onClick={() => onOpenFile(r.source)}
                      className="cursor-pointer text-left hover:underline"
                    >
                      {r.sourceLabel}
                    </button>
                  </td>
                  <td className="px-3.5 py-2.5">
                    <Badge tone={r.isPackage ? "amber" : "ui"}>
                      {r.isPackage ? "package" : "internal"}
                    </Badge>
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">
                    {r.isPackage ? (
                      r.packageName
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenFile(r.target)}
                        className="cursor-pointer font-medium text-[#E6EDF3] hover:underline"
                      >
                        {r.targetLabel}
                      </button>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{r.weight}×</td>
                  <td className="px-3.5 py-2.5">
                    <Button size="sm" variant="primary" onClick={() => onOpenFile(r.source)}>
                      View
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function ArchNodesView({ data, onNavigate, onSelectDir }) {
  const [search, setSearch] = useState("");

  const nodes = useMemo(() => {
    const inDeg = {};
    const outDeg = {};
    for (const e of data.architecture_map.edges) {
      outDeg[e.source] = (outDeg[e.source] || 0) + 1;
      inDeg[e.target] = (inDeg[e.target] || 0) + 1;
    }
    return data.architecture_map.nodes
      .filter((n) => n.type === "directory")
      .map((n) => ({
        id: n.id,
        label: n.label,
        layer: n.metadata?.layer || "Core",
        fileCount: n.metadata?.file_count ?? 0,
        hasEntry: !!n.metadata?.has_entry_point,
        inDeg: inDeg[n.id] || 0,
        outDeg: outDeg[n.id] || 0,
      }));
  }, [data]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return nodes.filter(
      (n) => !q || n.id.toLowerCase().includes(q) || n.layer.toLowerCase().includes(q)
    );
  }, [nodes, search]);

  const { sorted, sort, key, dir } = useSort(filtered, "fileCount");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search directories or layers…" />
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} architecture nodes (directories)
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No architecture nodes match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Directory" k="id" sort={sort} sortKey={key} dir={dir} />
                <Th label="Layer" k="layer" sort={sort} sortKey={key} dir={dir} width="140px" />
                <Th label="Files (subtree)" k="fileCount" sort={sort} sortKey={key} dir={dir} width="130px" />
                <Th label="Deps in" k="inDeg" sort={sort} sortKey={key} dir={dir} width="90px" />
                <Th label="Deps out" k="outDeg" sort={sort} sortKey={key} dir={dir} width="90px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((n) => (
                <tr key={n.id}>
                  <td className="mo-code px-3.5 py-2.5 font-semibold">
                    {n.id}
                    {n.hasEntry && <Badge tone="amber" className="ml-2">entry point</Badge>}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <Badge tone="ui">{n.layer}</Badge>
                  </td>
                  <td className="px-3.5 py-2.5 text-[#8B949E]">{n.fileCount.toLocaleString()}</td>
                  <td className="px-3.5 py-2.5 text-[#8B949E]">{n.inDeg}</td>
                  <td className="px-3.5 py-2.5 text-[#8B949E]">{n.outDeg}</td>
                  <td className="flex gap-2 px-3.5 py-2.5">
                    <Button size="sm" variant="primary" onClick={() => onSelectDir(n.id)}>
                      Browse
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => onNavigate("dependencies")}>
                      Graph
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function DepEdgesView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("all");

  const nodes = useMemo(() => new Map(data.dependency_graph.nodes.map((n) => [n.id, n])), [data]);

  const edges = useMemo(
    () =>
      data.dependency_graph.edges.map((e, i) => {
        const s = nodes.get(e.source);
        const t = nodes.get(e.target);
        return {
          key: i,
          source: e.source,
          target: e.target,
          sourceLabel: s?.label || e.source,
          targetLabel: t?.label || e.target,
          sourceFile: s?.type === "file" ? e.source : null,
          targetFile: t?.type === "file" ? e.target : null,
          kind: s?.type === "file" && t?.type === "file" ? "file→file" : "file→package",
          weight: e.weight,
          type: e.type,
        };
      }),
    [data, nodes]
  );

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return edges.filter(
      (e) =>
        (!q || e.source.toLowerCase().includes(q) || e.target.toLowerCase().includes(q)) &&
        (kindFilter === "all" ||
          (kindFilter === "ff" && e.kind === "file→file") ||
          (kindFilter === "fp" && e.kind === "file→package"))
    );
  }, [edges, search, kindFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "source");

  return (
    <>
      <Toolbar search={search} setSearch={setSearch} placeholder="Search by source or target…">
        <select className={selectCls} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">All edges</option>
          <option value="ff">File → file</option>
          <option value="fp">File → package</option>
        </select>
      </Toolbar>
      <div className="mb-2.5 text-xs text-[#6E7681]">
        {filtered.length.toLocaleString()} of {edges.length.toLocaleString()} dependency edges
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={Search} title="No dependency edges match your filters" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <Th label="Source" k="source" sort={sort} sortKey={key} dir={dir} />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Type
                </th>
                <Th label="Target" k="target" sort={sort} sortKey={key} dir={dir} />
                <Th label="Weight" k="weight" sort={sort} sortKey={key} dir={dir} width="80px" />
                <th className="border-b border-[#232D3A] bg-[#0B0F14]/80 px-3.5 py-2.5 text-left text-[11px] font-bold tracking-wider text-[#8B949E] uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D3A]/55 text-xs text-[#E6EDF3]">
              {sorted.map((e) => (
                <tr key={e.key}>
                  <td className="mo-code px-3.5 py-2.5 font-semibold">
                    <button
                      type="button"
                      onClick={() => e.sourceFile && onOpenFile(e.sourceFile)}
                      className="cursor-pointer hover:underline"
                    >
                      {e.sourceLabel}
                    </button>
                  </td>
                  <td className="px-3.5 py-2.5">
                    <Badge tone={e.kind === "file→file" ? "ui" : "amber"}>{e.kind}</Badge>
                  </td>
                  <td className="mo-code px-3.5 py-2.5 text-[#8B949E]">
                    <button
                      type="button"
                      onClick={() => e.targetFile && onOpenFile(e.targetFile)}
                      className={e.targetFile ? "cursor-pointer text-[#E6EDF3] hover:underline" : "cursor-default"}
                    >
                      {e.targetLabel}
                    </button>
                  </td>
                  <td className="px-3.5 py-2.5 text-[#6E7681]">{e.weight}×</td>
                  <td className="px-3.5 py-2.5">
                    {e.sourceFile && (
                      <Button size="sm" variant="primary" onClick={() => onOpenFile(e.sourceFile)}>
                        View
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

export default function DetailView({
  type,
  data,
  fileIndex,
  fileIndexLoading,
  onNavigate,
  onOpenFile,
  onSelectDir,
}) {
  const meta = TYPE_META[type] || TYPE_META.files;

  return (
    <div className="mo-view-enter flex-1 overflow-y-auto bg-transparent px-5 py-6 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4">
          <Button size="sm" variant="ghost" onClick={() => onNavigate("overview")}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Repository Overview
          </Button>
        </div>

        <PageHeader icon={meta.icon} title={meta.title} subtitle={meta.desc} />

        {type === "files" && (
          <FilesView
            data={data}
            fileIndex={fileIndex}
            fileIndexLoading={fileIndexLoading}
            onOpenFile={onOpenFile}
            onNavigate={onNavigate}
          />
        )}
        {type === "classes" && <ClassesView data={data} onOpenFile={onOpenFile} />}
        {type === "functions" && <FunctionsView data={data} onOpenFile={onOpenFile} />}
        {type === "variables" && <VariablesView data={data} onOpenFile={onOpenFile} />}
        {type === "imports" && (
          <ImportsView data={data} onOpenFile={onOpenFile} onNavigate={onNavigate} />
        )}
        {type === "archnodes" && (
          <ArchNodesView data={data} onNavigate={onNavigate} onSelectDir={onSelectDir} />
        )}
        {type === "depedges" && (
          <DepEdgesView data={data} onOpenFile={onOpenFile} onNavigate={onNavigate} />
        )}
      </div>
    </div>
  );
}
