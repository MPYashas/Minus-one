import React, { useMemo, useState } from "react";

const TYPE_META = {
  files:      { title: "Repository Files",    icon: "🗂", accent: "#38bdf8", desc: "Every file retained from the analyzed repository." },
  classes:    { title: "Detected Classes",    icon: "🔷", accent: "#818cf8", desc: "Classes extracted from the repository sources." },
  functions:  { title: "Detected Functions",  icon: "⚡", accent: "#34d399", desc: "Functions and methods extracted from the repository sources." },
  variables:  { title: "Detected Variables",  icon: "🔖", accent: "#fbbf24", desc: "Module-level variables extracted from the repository sources." },
  imports:    { title: "Repository Imports",  icon: "🔗", accent: "#f472b6", desc: "File-to-file and file-to-package import relationships." },
  archnodes:  { title: "Architecture Nodes",  icon: "◎", accent: "#f87171", desc: "Directory-level architecture nodes with layer classification." },
  depedges:   { title: "Dependency Edges",    icon: "🔀", accent: "#fb923c", desc: "File dependency connections discovered during analysis." },
};

const css = {
  page: {
    flex: 1,
    overflowY: "auto",
    background: "#080d16",
    padding: "28px 36px",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    marginBottom: "6px",
    flexWrap: "wrap",
  },
  icon: { fontSize: "22px" },
  title: {
    fontSize: "22px",
    fontWeight: "700",
    color: "#f1f5f9",
  },
  desc: {
    fontSize: "13px",
    color: "#64748b",
    marginBottom: "22px",
  },
  breadcrumb: {
    fontSize: "12px",
    color: "#475569",
    marginBottom: "14px",
    display: "flex",
    gap: "6px",
    alignItems: "center",
  },
  crumbBtn: {
    background: "none",
    border: "none",
    color: "#38bdf8",
    cursor: "pointer",
    fontSize: "12px",
    padding: 0,
  },
  toolbar: {
    display: "flex",
    gap: "10px",
    marginBottom: "18px",
    flexWrap: "wrap",
  },
  input: {
    flex: 1,
    minWidth: "200px",
    padding: "8px 14px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#f1f5f9",
    fontSize: "13px",
    outline: "none",
  },
  select: {
    padding: "8px 12px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#94a3b8",
    fontSize: "13px",
    outline: "none",
  },
  count: {
    fontSize: "12px",
    color: "#475569",
    marginBottom: "10px",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    background: "#0d1526",
    borderRadius: "12px",
    overflow: "hidden",
    border: "1px solid #1e2d45",
  },
  th: {
    textAlign: "left",
    padding: "10px 14px",
    fontSize: "11px",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    borderBottom: "1px solid #1e2d45",
    background: "#101a2e",
    cursor: "pointer",
    userSelect: "none",
    whiteSpace: "nowrap",
  },
  td: {
    padding: "9px 14px",
    fontSize: "13px",
    borderBottom: "1px solid #1e2d4530",
    color: "#94a3b8",
    wordBreak: "break-all",
  },
  mono: { fontFamily: "Consolas, monospace" },
  link: {
    color: "#38bdf8",
    cursor: "pointer",
    textDecoration: "none",
  },
  linkHover: { color: "#7dd3fc" },
  badge: (color) => ({
    padding: "1px 8px",
    background: (color || "#64748b") + "22",
    color: color || "#64748b",
    borderRadius: "10px",
    fontSize: "10.5px",
    fontWeight: "600",
    whiteSpace: "nowrap",
  }),
  empty: {
    padding: "48px",
    textAlign: "center",
    color: "#475569",
    fontSize: "14px",
    border: "1px dashed #1e2d45",
    borderRadius: "12px",
  },
  skeletonRow: {
    height: "38px",
    borderRadius: "8px",
    marginBottom: "8px",
  },
  methodList: {
    marginTop: "6px",
    padding: "10px 14px",
    background: "#0a1220",
    borderRadius: "8px",
    border: "1px solid #1e2d45",
  },
  methodRow: {
    display: "flex",
    gap: "10px",
    padding: "3px 0",
    fontSize: "12.5px",
    color: "#94a3b8",
    flexWrap: "wrap",
  },
  openBtn: {
    padding: "4px 12px",
    background: "rgba(56,189,248,0.1)",
    border: "1px solid rgba(56,189,248,0.3)",
    borderRadius: "6px",
    color: "#38bdf8",
    cursor: "pointer",
    fontSize: "11.5px",
    whiteSpace: "nowrap",
  },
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
    else { setKey(k); setDir(1); }
  };
  const sorted = useMemo(() => {
    if (!key) return items;
    return [...items].sort((a, b) => {
      const av = a[key], bv = b[key];
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av ?? "").localeCompare(String(bv ?? "")) * dir;
    });
  }, [items, key, dir]);
  return { sorted, key, dir, sort };
}

function Th({ label, k, sort, sortKey, dir, width }) {
  return (
    <th style={{ ...css.th, width }} onClick={() => sort(k)}>
      {label}
      {sortKey === k && <span style={{ color: "#38bdf8" }}> {dir === 1 ? "▲" : "▼"}</span>}
    </th>
  );
}

function SkeletonRows({ n = 6 }) {
  return (
    <div>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="mo-skeleton" style={css.skeletonRow} />
      ))}
    </div>
  );
}

function EmptyState({ label }) {
  return (
    <div style={css.empty}>
      <div style={{ fontSize: "26px", marginBottom: "8px" }}>🔍</div>
      No {label} match your filters.
    </div>
  );
}

/* ── Files ──────────────────────────────────────────────────────── */
function FilesView({ data, fileIndex, fileIndexLoading, onOpenFile, onNavigate }) {
  const [search, setSearch] = useState("");
  const [extFilter, setExtFilter] = useState("all");
  const [dirFilter, setDirFilter] = useState("");

  const files = useMemo(() => {
    const base = fileIndex?.length
      ? fileIndex
      : data.dependency_graph.nodes
          .filter((n) => n.type === "file")
          .map((n) => ({
            path: n.id, name: n.label, dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
            ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "", size: 0,
            language: "text", is_code: true, is_entry_point: !!n.metadata?.is_entry_point,
            layer: n.metadata?.layer,
          }));
    return base;
  }, [fileIndex, data]);

  const exts = useMemo(() => ["all", ...new Set(files.map((f) => f.ext).filter(Boolean).sort())], [files]);

  const dirs = useMemo(() => {
    const out = ["", ...new Set(files.map((f) => f.dir).filter(Boolean))];
    return out.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  }, [files]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return files.filter((f) =>
      (!q || f.path.toLowerCase().includes(q)) &&
      (extFilter === "all" || f.ext === extFilter) &&
      (!dirFilter || f.dir === dirFilter)
    );
  }, [files, search, extFilter, dirFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "path");

  if (fileIndexLoading) return <SkeletonRows n={8} />;

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search files by name or path…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select style={css.select} value={extFilter} onChange={(e) => setExtFilter(e.target.value)}>
          {exts.map((x) => <option key={x} value={x}>{x === "all" ? "All extensions" : x}</option>)}
        </select>
        <select style={css.select} value={dirFilter} onChange={(e) => setDirFilter(e.target.value)}>
          <option value="">All directories</option>
          {dirs.filter((d) => d).slice(0, 200).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} of {files.length.toLocaleString()} files</div>
      {filtered.length === 0 ? <EmptyState label="files" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="File" k="name" sort={sort} sortKey={key} dir={dir} />
              <Th label="Path" k="path" sort={sort} sortKey={key} dir={dir} />
              <Th label="Ext" k="ext" sort={sort} sortKey={key} dir={dir} width="70px" />
              <Th label="Language" k="language" sort={sort} sortKey={key} dir={dir} width="110px" />
              <Th label="Size" k="size" sort={sort} sortKey={key} dir={dir} width="90px" />
              <th style={css.th} width="120px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((f) => (
              <tr key={f.path} className="mo-row-hover">
                <td style={{ ...css.td, ...css.mono, color: "#e2e8f0" }}>
                  {f.name} {f.is_entry_point && <span style={css.badge("#fbbf24")}>entry</span>}
                </td>
                <td style={{ ...css.td, ...css.mono, color: "#64748b" }}>{f.dir || "root"}</td>
                <td style={css.td}>{f.ext}</td>
                <td style={css.td}>{f.language}</td>
                <td style={css.td}>{fmt.size(f.size)}</td>
                <td style={css.td}>
                  <button style={css.openBtn} onClick={() => onOpenFile(f.path)}>View source</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/* ── Symbol views (classes / functions / variables) ──────────────── */
function ClassesView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);

  const classes = useMemo(
    () => data.knowledge_graph.nodes.filter((n) => n.type === "class"),
    [data],
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return classes.filter((c) =>
      !q || c.label.toLowerCase().includes(q) || (c.metadata?.file || "").toLowerCase().includes(q)
    );
  }, [classes, search]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search classes or files…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} of {classes.length.toLocaleString()} classes</div>
      {filtered.length === 0 ? <EmptyState label="classes" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Class" k="label" sort={sort} sortKey={key} dir={dir} />
              <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
              <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="60px" />
              <Th label="Bases" k="bases" sort={sort} sortKey={key} dir={dir} width="160px" />
              <th style={css.th} width="120px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <React.Fragment key={c.id}>
                <tr
                  className="mo-row-hover"
                  style={{ cursor: "pointer" }}
                  onClick={() => setExpanded(expanded === c.id ? null : c.id)}
                >
                  <td style={{ ...css.td, color: "#c7d2fe", fontWeight: 600 }}>
                    🔷 {c.label}
                    {c.metadata?.methods?.length > 0 && (
                      <span style={{ ...css.badge("#818cf8"), marginLeft: "8px" }}>{c.metadata.methods.length} methods</span>
                    )}
                  </td>
                  <td style={{ ...css.td, ...css.mono }}>{c.metadata?.file || "–"}</td>
                  <td style={css.td}>{c.metadata?.line ?? "–"}</td>
                  <td style={css.td}>{(c.metadata?.bases || []).join(", ") || "–"}</td>
                  <td style={css.td}>
                    {c.metadata?.file && (
                      <button style={css.openBtn} onClick={(e) => { e.stopPropagation(); onOpenFile(c.metadata.file, c.metadata.line); }}>
                        View source
                      </button>
                    )}
                  </td>
                </tr>
                {expanded === c.id && (
                  <tr>
                    <td colSpan={5} style={{ padding: "0 14px 14px" }}>
                      <div style={css.methodList}>
                        <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", marginBottom: "6px" }}>
                          Methods & properties
                        </div>
                        {(c.metadata?.methods || []).map((m) => (
                          <div key={m.name} style={css.methodRow}>
                            <span style={{ color: "#34d399" }}>
                              {m.is_async ? "async " : ""}{m.name}
                            </span>
                            <span style={{ color: "#64748b" }}>({(m.params || []).join(", ")})</span>
                            {m.line && <span style={{ color: "#475569" }}>line {m.line}</span>}
                          </div>
                        ))}
                        {(c.metadata?.methods || []).length === 0 && (
                          <div style={{ color: "#475569", fontSize: "12px" }}>No methods detected.</div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function FunctionsView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState("all");

  const functions = useMemo(
    () => data.knowledge_graph.nodes.filter((n) => n.type === "function"),
    [data],
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return functions.filter((f) => {
      const file = f.metadata?.file || "";
      const isPy = file.endsWith(".py");
      const isJs = /\.(js|jsx|ts|tsx|mjs)$/.test(file);
      return (!q || f.label.toLowerCase().includes(q) || file.toLowerCase().includes(q)) &&
        (langFilter === "all" || (langFilter === "python" && isPy) || (langFilter === "js" && isJs));
    });
  }, [functions, search, langFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search functions or files…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select style={css.select} value={langFilter} onChange={(e) => setLangFilter(e.target.value)}>
          <option value="all">All languages</option>
          <option value="python">Python</option>
          <option value="js">JS / TS</option>
        </select>
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} of {functions.length.toLocaleString()} functions</div>
      {filtered.length === 0 ? <EmptyState label="functions" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Function" k="label" sort={sort} sortKey={key} dir={dir} />
              <Th label="Parameters" k="params" sort={sort} sortKey={key} dir={dir} width="220px" />
              <Th label="Returns" k="returns" sort={sort} sortKey={key} dir={dir} width="130px" />
              <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
              <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="60px" />
              <th style={css.th} width="120px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((f) => (
              <tr key={f.id} className="mo-row-hover">
                <td style={{ ...css.td, color: "#a7f3d0", fontWeight: 600, whiteSpace: "nowrap" }}>
                  {f.metadata?.is_async && <span style={css.badge("#fbbf24")}>async </span>}
                  {f.label}()
                </td>
                <td style={{ ...css.td, ...css.mono, fontSize: "12px" }}>
                  {(f.metadata?.params || []).length ? f.metadata.params.join(", ") : "–"}
                </td>
                <td style={{ ...css.td, ...css.mono, fontSize: "12px", color: "#7dd3fc" }}>
                  {f.metadata?.returns || "–"}
                </td>
                <td style={{ ...css.td, ...css.mono }}>{f.metadata?.file || "–"}</td>
                <td style={css.td}>{f.metadata?.line ?? "–"}</td>
                <td style={css.td}>
                  {f.metadata?.file && (
                    <button style={css.openBtn} onClick={() => onOpenFile(f.metadata.file, f.metadata.line)}>
                      View source
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function VariablesView({ data, onOpenFile }) {
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState("all");

  const variables = useMemo(
    () => data.knowledge_graph.nodes.filter((n) => n.type === "variable"),
    [data],
  );
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return variables.filter((v) =>
      (!q || v.label.toLowerCase().includes(q) || (v.metadata?.file || "").toLowerCase().includes(q)) &&
      (scopeFilter === "all" || (v.metadata?.scope || "module") === scopeFilter)
    );
  }, [variables, search, scopeFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "label");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search variables or files…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select style={css.select} value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
          <option value="all">All scopes</option>
          <option value="module">module</option>
        </select>
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} of {variables.length.toLocaleString()} variables</div>
      {filtered.length === 0 ? <EmptyState label="variables" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Variable" k="label" sort={sort} sortKey={key} dir={dir} />
              <Th label="Type" k="type" sort={sort} sortKey={key} dir={dir} width="140px" />
              <Th label="Scope" k="scope" sort={sort} sortKey={key} dir={dir} width="100px" />
              <Th label="Source file" k="file" sort={sort} sortKey={key} dir={dir} />
              <Th label="Line" k="line" sort={sort} sortKey={key} dir={dir} width="60px" />
              <th style={css.th} width="120px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((v) => (
              <tr key={v.id} className="mo-row-hover">
                <td style={{ ...css.td, ...css.mono, color: "#fde68a" }}>{v.label}</td>
                <td style={{ ...css.td, ...css.mono, fontSize: "12px", color: "#7dd3fc" }}>{v.metadata?.type || "–"}</td>
                <td style={css.td}>{v.metadata?.scope || "module"}</td>
                <td style={{ ...css.td, ...css.mono }}>{v.metadata?.file || "–"}</td>
                <td style={css.td}>{v.metadata?.line ?? "–"}</td>
                <td style={css.td}>
                  {v.metadata?.file && (
                    <button style={css.openBtn} onClick={() => onOpenFile(v.metadata.file, v.metadata.line)}>
                      View source
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/* ── Imports ────────────────────────────────────────────────────── */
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
    return rows.filter((r) =>
      (!q ||
        r.source.toLowerCase().includes(q) ||
        (r.isPackage ? r.packageName.toLowerCase().includes(q) : r.target.toLowerCase().includes(q))) &&
      (kindFilter === "all" ||
        (kindFilter === "internal" && !r.isPackage) ||
        (kindFilter === "external" && r.isPackage))
    );
  }, [rows, search, kindFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "source");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search by importing file or module…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select style={css.select} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">All imports</option>
          <option value="internal">Internal (file → file)</option>
          <option value="external">External (file → package)</option>
        </select>
      </div>
      <div style={css.count}>
        {filtered.length.toLocaleString()} of {rows.length.toLocaleString()} import relationships
      </div>
      {filtered.length === 0 ? <EmptyState label="imports" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Source file" k="source" sort={sort} sortKey={key} dir={dir} />
              <th style={css.th} width="80px">Type</th>
              <Th label="Imports" k="target" sort={sort} sortKey={key} dir={dir} />
              <Th label="Weight" k="weight" sort={sort} sortKey={key} dir={dir} width="80px" />
              <th style={css.th} width="140px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.key} className="mo-row-hover">
                <td style={{ ...css.td, ...css.mono }}>
                  <span
                    style={{ ...css.link }}
                    className="mo-clickable"
                    onClick={() => onOpenFile(r.source)}
                    title={`Open ${r.source}`}
                  >
                    {r.sourceLabel}
                  </span>
                </td>
                <td style={css.td}>
                  <span style={css.badge(r.isPackage ? "#f472b6" : "#38bdf8")}>
                    {r.isPackage ? "package" : "internal"}
                  </span>
                </td>
                <td style={{ ...css.td, ...css.mono }}>
                  {r.isPackage ? (
                    <span style={{ color: "#f9a8d4" }}>📦 {r.packageName}</span>
                  ) : (
                    <span
                      style={css.link}
                      className="mo-clickable"
                      onClick={() => onOpenFile(r.target)}
                      title={`Open ${r.target}`}
                    >
                      {r.targetLabel}
                    </span>
                  )}
                </td>
                <td style={css.td}>{r.weight}×</td>
                <td style={css.td}>
                  <button style={css.openBtn} onClick={() => onOpenFile(r.source)}>View source</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ marginTop: "16px", fontSize: "12px", color: "#475569" }}>
        Tip: click a file name to open its source. Explore the full dependency map in the
        <button style={{ ...css.crumbBtn, marginLeft: "4px" }} onClick={() => onNavigate("graph")}>Architecture Graph</button>.
      </div>
    </>
  );
}

/* ── Architecture nodes ─────────────────────────────────────────── */
function ArchNodesView({ data, onNavigate, onSelectDir }) {
  const [search, setSearch] = useState("");

  const nodes = useMemo(() => {
    const inDeg = {}, outDeg = {};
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
    return nodes.filter((n) => !q || n.id.toLowerCase().includes(q) || n.layer.toLowerCase().includes(q));
  }, [nodes, search]);

  const { sorted, sort, key, dir } = useSort(filtered, "fileCount");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search directories or layers…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} architecture nodes (directories)</div>
      {filtered.length === 0 ? <EmptyState label="architecture nodes" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Directory" k="id" sort={sort} sortKey={key} dir={dir} />
              <Th label="Layer" k="layer" sort={sort} sortKey={key} dir={dir} width="140px" />
              <Th label="Files (subtree)" k="fileCount" sort={sort} sortKey={key} dir={dir} width="130px" />
              <Th label="Deps in" k="inDeg" sort={sort} sortKey={key} dir={dir} width="90px" />
              <Th label="Deps out" k="outDeg" sort={sort} sortKey={key} dir={dir} width="90px" />
              <th style={css.th} width="180px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((n) => (
              <tr key={n.id} className="mo-row-hover">
                <td style={{ ...css.td, ...css.mono, color: "#e2e8f0" }}>
                  📁 {n.id}
                  {n.hasEntry && <span style={{ ...css.badge("#fbbf24"), marginLeft: "8px" }}>entry point</span>}
                </td>
                <td style={css.td}><span style={css.badge("#22d3ee")}>{n.layer}</span></td>
                <td style={css.td}>{n.fileCount.toLocaleString()}</td>
                <td style={css.td}>{n.inDeg}</td>
                <td style={css.td}>{n.outDeg}</td>
                <td style={{ ...css.td, display: "flex", gap: "6px" }}>
                  <button style={css.openBtn} onClick={() => onSelectDir(n.id)}>Browse files</button>
                  <button style={css.openBtn} onClick={() => onNavigate("graph")}>View graph</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/* ── Dependency edges ───────────────────────────────────────────── */
function DepEdgesView({ data, onOpenFile, onNavigate }) {
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("all");

  const nodes = useMemo(() => new Map(data.dependency_graph.nodes.map((n) => [n.id, n])), [data]);

  const edges = useMemo(
    () => data.dependency_graph.edges.map((e, i) => {
      const s = nodes.get(e.source), t = nodes.get(e.target);
      return {
        key: i,
        source: e.source, target: e.target,
        sourceLabel: s?.label || e.source,
        targetLabel: t?.label || e.target,
        sourceFile: s?.type === "file" ? e.source : null,
        targetFile: t?.type === "file" ? e.target : null,
        kind: s?.type === "file" && t?.type === "file" ? "file→file" : "file→package",
        weight: e.weight,
        type: e.type,
      };
    }),
    [data, nodes],
  );

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return edges.filter((e) =>
      (!q || e.source.toLowerCase().includes(q) || e.target.toLowerCase().includes(q)) &&
      (kindFilter === "all" || (kindFilter === "ff" && e.kind === "file→file") || (kindFilter === "fp" && e.kind === "file→package"))
    );
  }, [edges, search, kindFilter]);

  const { sorted, sort, key, dir } = useSort(filtered, "source");

  return (
    <>
      <div style={css.toolbar}>
        <input className="mo-input" style={css.input} placeholder="Search by source or target…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select style={css.select} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">All edges</option>
          <option value="ff">File → file</option>
          <option value="fp">File → package</option>
        </select>
      </div>
      <div style={css.count}>{filtered.length.toLocaleString()} of {edges.length.toLocaleString()} dependency edges</div>
      {filtered.length === 0 ? <EmptyState label="dependency edges" /> : (
        <table style={css.table}>
          <thead>
            <tr>
              <Th label="Source" k="source" sort={sort} sortKey={key} dir={dir} />
              <th style={css.th} width="90px">Type</th>
              <Th label="Target" k="target" sort={sort} sortKey={key} dir={dir} />
              <Th label="Weight" k="weight" sort={sort} sortKey={key} dir={dir} width="80px" />
              <th style={css.th} width="140px">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((e) => (
              <tr key={e.key} className="mo-row-hover">
                <td style={{ ...css.td, ...css.mono }}>
                  <span style={css.link} className="mo-clickable" onClick={() => e.sourceFile && onOpenFile(e.sourceFile)}>
                    {e.sourceLabel}
                  </span>
                </td>
                <td style={css.td}>
                  <span style={css.badge(e.kind === "file→file" ? "#38bdf8" : "#f472b6")}>{e.kind}</span>
                </td>
                <td style={{ ...css.td, ...css.mono }}>
                  <span style={css.link} className="mo-clickable" onClick={() => e.targetFile && onOpenFile(e.targetFile)}>
                    {e.targetLabel}
                  </span>
                </td>
                <td style={css.td}>{e.weight}×</td>
                <td style={css.td}>
                  {e.sourceFile
                    ? <button style={css.openBtn} onClick={() => onOpenFile(e.sourceFile)}>View source</button>
                    : <span style={{ color: "#475569", fontSize: "12px" }}>package</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ marginTop: "16px", fontSize: "12px", color: "#475569" }}>
        Click any file to open its source, or explore the full map in the
        <button style={{ ...css.crumbBtn, marginLeft: "4px" }} onClick={() => onNavigate("graph")}>Architecture Graph</button>.
      </div>
    </>
  );
}

/* ── Router ─────────────────────────────────────────────────────── */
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
    <div className="mo-view-enter mo-page-pad" style={css.page}>
      <div style={css.breadcrumb}>
        <button style={css.crumbBtn} onClick={() => onNavigate("overview")}>Overview</button>
        <span>/</span>
        <span style={{ color: meta.accent }}>{meta.title}</span>
      </div>

      <div style={css.header}>
        <span style={css.icon}>{meta.icon}</span>
        <h1 style={css.title}>{meta.title}</h1>
      </div>
      <div style={css.desc}>{meta.desc}</div>

      {type === "files" && (
        <FilesView data={data} fileIndex={fileIndex} fileIndexLoading={fileIndexLoading} onOpenFile={onOpenFile} onNavigate={onNavigate} />
      )}
      {type === "classes" && <ClassesView data={data} onOpenFile={onOpenFile} />}
      {type === "functions" && <FunctionsView data={data} onOpenFile={onOpenFile} />}
      {type === "variables" && <VariablesView data={data} onOpenFile={onOpenFile} />}
      {type === "imports" && <ImportsView data={data} onOpenFile={onOpenFile} onNavigate={onNavigate} />}
      {type === "archnodes" && <ArchNodesView data={data} onNavigate={onNavigate} onSelectDir={onSelectDir} />}
      {type === "depedges" && <DepEdgesView data={data} onOpenFile={onOpenFile} onNavigate={onNavigate} />}
    </div>
  );
}
