/**
 * Pure utilities for building, classifying, and searching the Code Structure Explorer tree
 * using existing repository analysis, file index, and Code Health metrics.
 */

const CONFIG_EXTENSIONS = new Set([
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".env",
  ".lock",
  ".xml",
]);

const CONFIG_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "pyproject.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "vite.config.js",
  "dockerfile",
  "makefile",
  ".gitignore",
  ".env.example",
  "render.yaml",
]);

const DOC_EXTENSIONS = new Set([".md", ".mdx", ".rst", ".txt", ".adoc"]);

const SEVERITY_RANK = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function edgeId(endpoint) {
  return typeof endpoint === "object" && endpoint !== null ? endpoint.id : endpoint;
}

export function classifyFileCategory(fileMeta) {
  const name = String(fileMeta?.name || "").toLowerCase();
  const ext = String(fileMeta?.ext || "").toLowerCase();
  if (DOC_EXTENSIONS.has(ext) || name.startsWith("readme") || name === "license") {
    return "docs";
  }
  if (CONFIG_EXTENSIONS.has(ext) || CONFIG_NAMES.has(name) || name.endsWith(".config.js") || name.endsWith(".config.ts")) {
    return "config";
  }
  if (fileMeta?.is_code) {
    return "source";
  }
  return "other";
}

function higherSeverity(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return (SEVERITY_RANK[a] || 0) >= (SEVERITY_RANK[b] || 0) ? a : b;
}

function complexityToSeverity(cc) {
  if (cc >= 21) return "critical";
  if (cc >= 11) return "high";
  if (cc >= 6) return "medium";
  return null;
}

/**
 * Build a hierarchical repository tree enriched with symbols, dependencies, and Code Health findings.
 */
export function buildCodeStructureTree({
  repoName = "Repository",
  fileIndex = null,
  data = null,
  health = null,
} = {}) {
  const files = Array.isArray(fileIndex) && fileIndex.length > 0
    ? fileIndex
    : (data?.dependency_graph?.nodes || [])
        .filter((n) => n.type === "file")
        .map((n) => ({
          path: n.id,
          name: n.label || n.id.split("/").pop() || n.id,
          dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
          ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "",
          language: n.metadata?.language || "text",
          is_code: true,
          is_entry_point: Boolean(n.metadata?.is_entry_point),
          layer: n.metadata?.layer,
        }));

  // Index knowledge graph symbols by file
  const symbolsByFile = new Map();
  const kgNodes = data?.knowledge_graph?.nodes || [];
  const kgEdges = data?.knowledge_graph?.edges || [];

  const callersCount = new Map();
  const calleesCount = new Map();
  for (const e of kgEdges) {
    if (e.type === "calls") {
      const s = edgeId(e.source);
      const t = edgeId(e.target);
      calleesCount.set(s, (calleesCount.get(s) || 0) + 1);
      callersCount.set(t, (callersCount.get(t) || 0) + 1);
    }
  }

  for (const n of kgNodes) {
    if (n.type === "file") continue;
    const filePath = n.metadata?.file;
    if (!filePath) continue;
    if (!symbolsByFile.has(filePath)) {
      symbolsByFile.set(filePath, { classes: [], functions: [], variables: [] });
    }
    const bucket = symbolsByFile.get(filePath);
    const enriched = {
      id: n.id,
      name: n.label || n.id,
      type: n.type,
      file: filePath,
      lineStart: n.metadata?.line ?? null,
      lineEnd: n.metadata?.end_line ?? n.metadata?.line ?? null,
      isAsync: Boolean(n.metadata?.is_async),
      params: Array.isArray(n.metadata?.params) ? n.metadata.params : [],
      bases: Array.isArray(n.metadata?.bases) ? n.metadata.bases : [],
      methods: Array.isArray(n.metadata?.methods) ? n.metadata.methods : [],
      callers: callersCount.get(n.id) || 0,
      callees: calleesCount.get(n.id) || 0,
    };
    if (n.type === "class") bucket.classes.push(enriched);
    else if (n.type === "function") bucket.functions.push(enriched);
    else if (n.type === "variable") bucket.variables.push(enriched);
  }

  // Index dependency graph imports/importers by file
  const importsByFile = new Map();
  const importedByFile = new Map();
  for (const e of data?.dependency_graph?.edges || []) {
    const s = edgeId(e.source);
    const t = edgeId(e.target);
    if (!importsByFile.has(s)) importsByFile.set(s, []);
    importsByFile.get(s).push(t);
    if (!importedByFile.has(t)) importedByFile.set(t, []);
    importedByFile.get(t).push(s);
  }

  // Index Code Health complexity, hotspots, and dead code by file
  const complexityByFile = new Map();
  for (const fn of health?.complexity?.high_complexity_functions || []) {
    if (!fn.file) continue;
    if (!complexityByFile.has(fn.file)) complexityByFile.set(fn.file, []);
    complexityByFile.get(fn.file).push(fn);
  }

  const hotspotsByFile = new Map();
  for (const h of health?.hotspots || []) {
    if (!h.file) continue;
    if (!hotspotsByFile.has(h.file)) hotspotsByFile.set(h.file, []);
    hotspotsByFile.get(h.file).push(h);
  }

  const deadCodeByFile = new Map();
  for (const d of health?.dead_code?.findings || []) {
    if (!d.file) continue;
    if (!deadCodeByFile.has(d.file)) deadCodeByFile.set(d.file, []);
    deadCodeByFile.get(d.file).push(d);
  }

  const root = {
    id: "__root__",
    name: repoName || "Repository",
    path: "",
    type: "root",
    children: [],
    folderMap: new Map(),
    fileCount: 0,
    issueCount: 0,
    severity: null,
  };

  for (const f of files) {
    const rawPath = String(f.path || "").replace(/^\/+/, "");
    if (!rawPath) continue;
    const parts = rawPath.split("/").filter(Boolean);
    let cursor = root;

    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const folderPath = parts.slice(0, i + 1).join("/");
      let folderNode = cursor.folderMap.get(seg);
      if (!folderNode) {
        folderNode = {
          id: `dir:${folderPath}`,
          name: seg,
          path: folderPath,
          type: "folder",
          children: [],
          folderMap: new Map(),
          fileCount: 0,
          issueCount: 0,
          severity: null,
        };
        cursor.folderMap.set(seg, folderNode);
        cursor.children.push(folderNode);
      }
      cursor = folderNode;
    }

    const fileName = parts[parts.length - 1] || f.name || rawPath;
    const syms = symbolsByFile.get(rawPath) || { classes: [], functions: [], variables: [] };
    const fileComplexities = complexityByFile.get(rawPath) || [];
    const fileHotspots = hotspotsByFile.get(rawPath) || [];
    const fileDeadCode = deadCodeByFile.get(rawPath) || [];

    const maxCC = fileComplexities.reduce((m, fn) => Math.max(m, fn.complexity || 0), 0);
    let severity = complexityToSeverity(maxCC);
    for (const h of fileHotspots) {
      severity = higherSeverity(severity, h.severity || null);
    }

    const issueCount =
      fileHotspots.length +
      fileDeadCode.length +
      fileComplexities.filter((fn) => (fn.complexity || 0) >= 11).length;

    const fileNode = {
      id: `file:${rawPath}`,
      name: fileName,
      path: rawPath,
      dir: f.dir || (parts.length > 1 ? parts.slice(0, -1).join("/") : ""),
      type: "file",
      category: classifyFileCategory({ ...f, name: fileName }),
      fileMeta: f,
      symbols: syms,
      imports: importsByFile.get(rawPath) || [],
      importedBy: importedByFile.get(rawPath) || [],
      healthInfo: {
        complexFunctions: fileComplexities,
        maxComplexity: maxCC,
        hotspots: fileHotspots,
        deadCode: fileDeadCode,
        issueCount,
        severity,
      },
      severity,
      issueCount,
    };

    cursor.children.push(fileNode);
  }

  // Sort children (folders first alphabetically, then files alphabetically) and roll up counts
  function finalize(node) {
    if (node.type === "file") {
      return {
        fileCount: 1,
        issueCount: node.issueCount || 0,
        severity: node.severity || null,
      };
    }
    delete node.folderMap;
    node.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    let fileCount = 0;
    let issueCount = 0;
    let sev = null;
    for (const child of node.children) {
      const sub = finalize(child);
      fileCount += sub.fileCount;
      issueCount += sub.issueCount;
      sev = higherSeverity(sev, sub.severity);
    }
    node.fileCount = fileCount;
    node.issueCount = issueCount;
    node.severity = sev;
    return { fileCount, issueCount, severity: sev };
  }

  finalize(root);
  return root;
}

/**
 * Filter the repository tree for live search while preserving surrounding hierarchy.
 */
export function filterCodeStructureTree(root, query) {
  const q = (query || "").trim().toLowerCase();
  if (!root || !q) {
    return { filteredRoot: root, expandedForSearch: new Set(), matchCount: 0 };
  }

  const expandedForSearch = new Set();
  let matchCount = 0;

  function visit(node) {
    if (node.type === "file") {
      const nameMatch = node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q);
      const matchingClasses = node.symbols.classes.filter((c) => c.name.toLowerCase().includes(q));
      const matchingFunctions = node.symbols.functions.filter((fn) => fn.name.toLowerCase().includes(q));
      const matchingVariables = node.symbols.variables.filter((v) => v.name.toLowerCase().includes(q));
      const hasSymbolMatch =
        matchingClasses.length > 0 || matchingFunctions.length > 0 || matchingVariables.length > 0;

      if (!nameMatch && !hasSymbolMatch) return null;
      matchCount += 1;
      return {
        ...node,
        matchedSymbols: [
          ...matchingClasses.map((c) => ({ ...c, matchKind: "Class" })),
          ...matchingFunctions.map((fn) => ({ ...fn, matchKind: "Function" })),
          ...matchingVariables.map((v) => ({ ...v, matchKind: "Variable" })),
        ],
      };
    }

    const folderMatches = node.type === "folder" && node.name.toLowerCase().includes(q);
    const keptChildren = [];
    for (const child of node.children || []) {
      const res = visit(child);
      if (res) keptChildren.push(res);
    }

    if (folderMatches || keptChildren.length > 0 || node.type === "root") {
      if (keptChildren.length > 0) {
        expandedForSearch.add(node.id);
      }
      if (folderMatches) matchCount += 1;
      return {
        ...node,
        children: folderMatches && keptChildren.length === 0 ? node.children : keptChildren,
      };
    }
    return null;
  }

  const filteredRoot = visit(root);
  return { filteredRoot, expandedForSearch, matchCount };
}
