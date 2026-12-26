import React, { useMemo, useState } from "react";
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FileCode2,
  FileText,
  Search,
} from "lucide-react";
import { CrossfadeIcon } from "./ui/MotionPrimitives";

export function buildTree(files) {
  const root = { name: "", path: "", dirs: new Map(), files: [], count: 0 };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!node.dirs.has(seg)) {
        node.dirs.set(seg, {
          name: seg,
          path: parts.slice(0, i + 1).join("/"),
          dirs: new Map(),
          files: [],
          count: 0,
        });
      }
      node = node.dirs.get(seg);
    }
    node.files.push(f);
  }
  const finalize = (n) => {
    n.count = n.files.length;
    for (const child of n.dirs.values()) {
      finalize(child);
      n.count += child.count;
    }
    return n;
  };
  return finalize(root);
}

const CODE_EXTS = new Set([
  ".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
  ".java", ".c", ".h", ".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx",
  ".go", ".rs", ".cs",
  ".css", ".scss", ".html", ".sql", ".sh",
]);

function DirectoryNodeRow({ node, depth, selectedPath, expanded, selectDir }) {
  const open = expanded.has(node.path || "__root__");
  const selected = selectedPath === (node.path || "__root__");

  return (
    <>
      <div
        className={`mo-tree-row flex cursor-pointer items-center gap-2 px-2 py-1.5 text-[13px] select-none whitespace-nowrap ${
          selected ? "mo-tree-selected" : "text-[#E6EDF3]"
        }`}
        style={{ paddingLeft: 8 + depth * 16 }}
        onClick={() => selectDir(node.path || "__root__")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selectDir(node.path || "__root__");
          }
        }}
        aria-expanded={open}
        role="button"
        tabIndex={0}
      >
        <span className={`mo-arrow ${open ? "mo-arrow-open" : ""}`}>
          <ChevronRight
            className={`h-3.5 w-3.5 ${selected ? "text-[#E6EDF3]" : "text-[#6E7681]"}`}
          />
        </span>
        <CrossfadeIcon stateKey={open ? "open" : "closed"}>
          {open ? (
            <FolderOpen
              className={`h-4 w-4 shrink-0 ${selected ? "text-[#E6EDF3]" : "text-[#8B949E]"}`}
              strokeWidth={1.8}
            />
          ) : (
            <Folder
              className={`h-4 w-4 shrink-0 ${selected ? "text-[#E6EDF3]" : "text-[#6E7681]"}`}
              strokeWidth={1.8}
            />
          )}
        </CrossfadeIcon>
        <span className="min-w-0 flex-1 truncate font-semibold">
          {node.path ? node.name : "(repository root)"}
        </span>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
            selected
              ? "border-[#2EA09E] bg-[#171E27] text-[#E6EDF3]"
              : "border-[#232D3A] bg-[#0B0F14] text-[#8B949E]"
          }`}
        >
          {node.count}
        </span>
      </div>
      {open && (
        <div
          className="border-l border-[#232D3A]/70"
          style={{ marginLeft: 15 + depth * 16 }}
        >
          {[...node.dirs.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((child) => (
              <DirectoryNodeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                expanded={expanded}
                selectDir={selectDir}
              />
            ))}
          {node.files.map((f) => {
            const FileIcon = CODE_EXTS.has(f.ext) ? FileCode2 : FileText;
            return (
              <div
                key={f.path}
                className="mo-tree-row flex cursor-pointer items-center gap-2 py-1.5 pr-2 pl-5 text-[12.5px] text-[#8B949E] select-none whitespace-nowrap hover:text-[#E6EDF3]"
                onClick={() => selectDir("__file__", f)}
                title={f.path}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectDir("__file__", f);
                  }
                }}
              >
                <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" strokeWidth={1.75} />
                <span className="mo-code min-w-0 flex-1 truncate" title={f.path}>
                  {f.name}
                </span>
                {f.is_entry_point && (
                  <span className="rounded-md border border-amber-700/60 bg-amber-950/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                    entry
                  </span>
                )}
              </div>
            );
          })}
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

  const searchTree = useMemo(
    () => (effectiveSearch ? buildTree(filteredFiles) : tree),
    [effectiveSearch, filteredFiles, tree]
  );

  const effectiveExpanded = useMemo(() => {
    if (!effectiveSearch) return expanded;
    const s = new Set();
    const walk = (n) => {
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

  const selectDir = (key, file) => {
    if (file) {
      onOpenFile?.(file.path);
      return;
    }
    toggleDir(key);
    onSelectDir?.(key === "__root__" ? "" : key);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0 border-b border-[#232D3A]/70 px-3 py-2.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6E7681]" />
          <input
            className="mo-code w-full rounded-[10px] border border-[#232D3A] bg-[#0B0F14] py-1.5 pr-3 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#8B949E]/60 focus:outline-none"
            placeholder="Search files & directories…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {effectiveSearch && (
          <div className="mt-1.5 text-[11px] font-medium text-[#8B949E]">
            {filteredFiles.length} matching file{filteredFiles.length !== 1 ? "s" : ""}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 pt-2 pb-5">
        <DirectoryNodeRow
          node={searchTree}
          depth={0}
          selectedPath={selectedDir === "" || selectedDir == null ? "__root__" : selectedDir}
          expanded={effectiveExpanded}
          selectDir={selectDir}
        />
        {searchTree.count === 0 && (
          <div className="px-3 py-5 text-xs text-[#6E7681]">
            No files or directories match “{search}”.
          </div>
        )}
      </div>
    </div>
  );
}
