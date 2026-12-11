import React, { useMemo, useState } from "react";

// Builds a nested {name, path, dirs, files, count} tree from a flat file index
export function buildTree(files) {
  const root = { name: "", path: "", dirs: new Map(), files: [], count: 0 };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!node.dirs.has(seg)) {
        node.dirs.set(seg, { name: seg, path: parts.slice(0, i + 1).join("/"), dirs: new Map(), files: [], count: 0 });
      }
      node = node.dirs.get(seg);
    }
    node.files.push(f);
  }
  const finalize = (n) => {
    n.count = n.files.length;
    for (const child of n.dirs.values()) finalize(child), (n.count += child.count);
    return n;
  };
  return finalize(root);
}

const FILE_ICONS = {
  ".py": "🐍", ".js": "📜", ".jsx": "📜", ".ts": "📜", ".tsx": "📜", ".mjs": "📜",
  ".json": "🔧", ".yml": "⚙", ".yaml": "⚙", ".toml": "⚙", ".ini": "⚙", ".md": "📖",
  ".css": "🎨", ".scss": "🎨", ".less": "🎨", ".html": "🌐", ".htm": "🌐",
  ".svg": "🖼", ".sh": "⌨", ".bat": "⌨", ".ps1": "⌨", ".sql": "🗄", ".txt": "📄",
};

const css = {
  wrap: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    overflow: "hidden",
  },
  searchRow: {
    padding: "10px 12px",
    borderBottom: "1px solid #1e2d45",
    flexShrink: 0,
  },
  search: {
    width: "100%",
    padding: "7px 12px",
    background: "#0a1220",
    border: "1px solid #1e2d45",
    borderRadius: "7px",
    color: "#e2e8f0",
    fontSize: "12.5px",
    outline: "none",
  },
  scroll: {
    flex: 1,
    overflowY: "auto",
    padding: "8px 8px 20px",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "5px 8px",
    fontSize: "13px",
    cursor: "pointer",
    userSelect: "none",
    whiteSpace: "nowrap",
  },
  name: {
    color: "#cbd5e1",
    overflow: "hidden",
    textOverflow: "ellipsis",
    flex: 1,
  },
  count: {
    fontSize: "11px",
    color: "#64748b",
    background: "#13203a",
    borderRadius: "10px",
    padding: "1px 8px",
    flexShrink: 0,
  },
  dirIcon: { fontSize: "13px", width: "16px", flexShrink: 0 },
};

function DirectoryNodeRow({ node, depth, selectedPath, expanded, toggleDir, selectDir }) {
  const open = expanded.has(node.path || "__root__");
  const selected = selectedPath === (node.path || "__root__");
  return (
    <>
      <div
        className={`mo-tree-row ${selected ? "mo-tree-selected" : ""}`}
        style={{ ...css.row, paddingLeft: 8 + depth * 16 }}
        onClick={() => selectDir(node.path || "__root__")}
        onKeyDown={(e) => e.key === "Enter" && selectDir(node.path || "__root__")}
        role="button"
        tabIndex={0}
      >
        <span className={`mo-arrow ${open ? "mo-arrow-open" : ""}`}>▶</span>
        <span style={css.dirIcon}>{open ? "📂" : "📁"}</span>
        <span style={{ ...css.name, color: "#e2e8f0", fontWeight: 600 }}>
          {node.path ? node.name : "(repository root)"}
        </span>
        <span style={css.count}>{node.count}</span>
      </div>
      {open && (
        <div style={{ borderLeft: `1px solid #16223c`, marginLeft: 15 + depth * 16 }}>
          {[...node.dirs.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((child) => (
              <DirectoryNodeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                expanded={expanded}
                toggleDir={toggleDir}
                selectDir={selectDir}
              />
            ))}
          {node.files.map((f) => (
            <div
              key={f.path}
              className="mo-tree-row"
              style={{ ...css.row, paddingLeft: 22, fontSize: "12.5px" }}
              onClick={() => selectDir("__file__", f)}
              title={f.path}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && selectDir("__file__", f)}
            >
              <span style={{ width: "14px" }} />
              <span style={{ width: "16px", fontSize: "12px" }}>{FILE_ICONS[f.ext] || "📄"}</span>
              <span style={css.name} className="mo-code" title={f.path}>{f.name}</span>
              {f.is_entry_point && <span style={{ fontSize: "10px", color: "#fbbf24" }}>entry</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default function DirectoryTree({
  files,
  selectedDir,
  onSelectDir,
  onOpenFile,
  filterQuery = "",
}) {
  const [search, setSearch] = useState(filterQuery);
  const [expanded, setExpanded] = useState(() => new Set(["__root__"]));

  const tree = useMemo(() => buildTree(files), [files]);

  const effectiveSearch = (search || filterQuery).trim().toLowerCase();

  const filteredFiles = useMemo(() => {
    if (!effectiveSearch) return files;
    return files.filter((f) => f.path.toLowerCase().includes(effectiveSearch));
  }, [files, effectiveSearch]);

  const searchTree = useMemo(() => (effectiveSearch ? buildTree(filteredFiles) : tree), [effectiveSearch, filteredFiles, tree]);

  // Auto-expand when searching
  const effectiveExpanded = useMemo(() => {
    if (!effectiveSearch) return expanded;
    const s = new Set();
    const walk = (n, isRoot) => {
      s.add(n.path || "__root__");
      for (const c of n.dirs.values()) walk(c);
    };
    walk(searchTree);
    return s;
  }, [effectiveSearch, searchTree, expanded]);

  const toggleDir = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Clicking a directory name toggles expansion AND selects it
  const selectDir = (key, file) => {
    if (file) { onOpenFile?.(file.path); return; }
    toggleDir(key);
    onSelectDir?.(key === "__root__" ? "" : key);
  };

  return (
    <div style={css.wrap}>
      <div style={css.searchRow}>
        <input
          className="mo-input mo-code"
          style={css.search}
          placeholder="Search files & directories…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {effectiveSearch && (
          <div style={{ fontSize: "11px", color: "#64748b", marginTop: "6px" }}>
            {filteredFiles.length} matching file{filteredFiles.length !== 1 ? "s" : ""}
          </div>
        )}
      </div>
      <div style={css.scroll}>
        <DirectoryNodeRow
          node={searchTree}
          depth={0}
          selectedPath={selectedDir === "" || selectedDir == null ? "__root__" : selectedDir}
          expanded={effectiveExpanded}
          toggleDir={toggleDir}
          selectDir={selectDir}
        />
        {searchTree.count === 0 && (
          <div style={{ padding: "20px 12px", color: "#475569", fontSize: "12.5px" }}>
            No files or directories match “{search}”.
          </div>
        )}
      </div>
    </div>
  );
}
