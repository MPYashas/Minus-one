/**
 * Workspace-scoped parser and resolver for inline file, function, and line
 * references in AI Assistant responses.
 */

const FILE_EXT_RE =
  /\.(?:py|js|jsx|ts|tsx|mjs|cjs|json|md|txt|yml|yaml|toml|ini|cfg|env|html|css|scss|sql|sh|bash|ps1|java|go|rs|rb|php|c|cpp|h|hpp|cs|kt|swift|cob|cbl|cpy|f90|f95|f77)$/i;

const LINE_REF_RE = /^(.+?)(?::(\d+)(?:\s*[-–]\s*(\d+))?|#L(\d+)(?:-L?(\d+))?)$/i;
const CALL_REF_RE = /^([A-Za-z_][\w$.]*)\(\)$/;

// Matches candidate URLs, function calls, file:line, or file paths in plain prose.
const PROSE_TOKEN_RE =
  /(?:https?:\/\/\S+)|(?:[A-Za-z_][\w.]*\(\))|(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+(?::\d+(?:[-–]\d+)?|#L\d+(?:-L?\d+)?)?)|(?:[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}(?::\d+(?:[-–]\d+)?|#L\d+(?:-L?\d+)?)?)/g;

export function normalizeRepoPath(rawPath) {
  return String(rawPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
}

function getBasename(filePath) {
  const norm = normalizeRepoPath(filePath);
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

function getFileStem(filePath) {
  const base = getBasename(filePath);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? base : base.slice(0, dot);
}

function stripTrailingPunctuation(token) {
  let core = token;
  let trailing = "";
  while (core.length > 0 && /[.,;:!?)]$/.test(core)) {
    // Keep balanced `()` for function calls like `run_demo_scenarios()`
    if (core.endsWith(")") && core.includes("(")) break;
    trailing = core.slice(-1) + trailing;
    core = core.slice(0, -1);
  }
  return { core, trailing };
}

/**
 * Build a workspace-scoped resolver bound to the active session's file index
 * and knowledge graph.
 */
export function buildReferenceResolver({ sessionId = null, fileIndex = null, data = null } = {}) {
  const filesByPath = new Map();
  const filesByLowerPath = new Map();
  const filesByBasename = new Map();

  const registerFile = (rawPath) => {
    const norm = normalizeRepoPath(rawPath);
    if (!norm) return;
    if (!filesByPath.has(norm)) {
      filesByPath.set(norm, norm);
      filesByLowerPath.set(norm.toLowerCase(), norm);
      const baseKey = getBasename(norm).toLowerCase();
      if (!filesByBasename.has(baseKey)) filesByBasename.set(baseKey, []);
      filesByBasename.get(baseKey).push(norm);
    }
  };

  for (const entry of fileIndex || []) {
    if (entry?.path) registerFile(entry.path);
  }
  for (const node of data?.dependency_graph?.nodes || []) {
    if (node?.type === "file" && node.id) registerFile(node.id);
  }
  for (const node of data?.knowledge_graph?.nodes || []) {
    if (node?.metadata?.file) registerFile(node.metadata.file);
  }

  const symbolsByLowerName = new Map();
  for (const node of data?.knowledge_graph?.nodes || []) {
    if (node?.type !== "function" && node?.type !== "class" && node?.type !== "method") {
      continue;
    }
    const file = normalizeRepoPath(node?.metadata?.file);
    if (!file || !filesByPath.has(file)) continue;

    const label = String(node.label || "").trim();
    const shortName = label.includes(".") ? label.split(".").pop() : label;
    const lineStart = Number.isFinite(Number(node.metadata?.line))
      ? Number(node.metadata.line)
      : null;
    const lineEnd = Number.isFinite(Number(node.metadata?.end_line))
      ? Number(node.metadata.end_line)
      : lineStart;

    const candidate = {
      symbolId: node.id,
      label: label || node.id,
      type: node.type,
      file,
      lineStart,
      lineEnd,
      stem: getFileStem(file).toLowerCase(),
      parentClass: String(node.metadata?.parent_class || "").toLowerCase(),
    };

    const keys = new Set(
      [label, shortName]
        .filter(Boolean)
        .map((k) => k.toLowerCase())
    );
    for (const key of keys) {
      if (!symbolsByLowerName.has(key)) symbolsByLowerName.set(key, []);
      symbolsByLowerName.get(key).push(candidate);
    }
  }

  return {
    sessionId,
    filesByPath,
    filesByLowerPath,
    filesByBasename,
    symbolsByLowerName,
  };
}

function resolveFileCandidate(rawFile, resolver) {
  const norm = normalizeRepoPath(rawFile);
  if (!norm) return null;

  if (resolver.filesByPath.has(norm)) {
    return { status: "resolved", path: resolver.filesByPath.get(norm) };
  }
  const lower = norm.toLowerCase();
  if (resolver.filesByLowerPath.has(lower)) {
    return { status: "resolved", path: resolver.filesByLowerPath.get(lower) };
  }

  // Suffix match for partial relative paths (e.g., `components/ArchView.jsx`)
  if (norm.includes("/")) {
    const suffix = "/" + lower;
    const matches = [];
    for (const [lPath, actual] of resolver.filesByLowerPath.entries()) {
      if (lPath.endsWith(suffix)) matches.push(actual);
    }
    if (matches.length === 1) return { status: "resolved", path: matches[0] };
    if (matches.length > 1) return { status: "ambiguous", candidates: matches };
  }

  // Basename match (e.g., `main.py`, `README.md`)
  const baseMatches = resolver.filesByBasename.get(lower) || [];
  if (baseMatches.length === 1) {
    return { status: "resolved", path: baseMatches[0] };
  }
  if (baseMatches.length > 1) {
    // Prefer a root-level exact basename match if one exists
    const rootExact = baseMatches.find((p) => !p.includes("/"));
    if (rootExact) return { status: "resolved", path: rootExact };
    return { status: "ambiguous", candidates: baseMatches };
  }

  return null;
}

function resolveSymbolCandidate(rawSymbol, resolver) {
  const cleaned = String(rawSymbol || "")
    .trim()
    .replace(/\(\)$/, "");
  if (!cleaned || cleaned.includes("/")) return null;

  const parts = cleaned.split(".");
  const leaf = parts[parts.length - 1].toLowerCase();
  const qualifier = parts.length > 1 ? parts.slice(0, -1).join(".").toLowerCase() : "";
  const lastQualifier = parts.length > 1 ? parts[parts.length - 2].toLowerCase() : "";

  const exactQualified = resolver.symbolsByLowerName.get(cleaned.toLowerCase()) || [];
  const leafMatches = resolver.symbolsByLowerName.get(leaf) || [];

  let matches = exactQualified.length > 0 ? exactQualified : leafMatches;
  if (qualifier && matches.length > 0) {
    const filtered = matches.filter(
      (m) =>
        m.stem === lastQualifier ||
        m.parentClass === lastQualifier ||
        m.file.toLowerCase().replace(/\.[^.]+$/, "").replace(/\//g, ".") === qualifier
    );
    if (filtered.length > 0) matches = filtered;
    else if (exactQualified.length === 0) {
      // Qualifier did not match any file stem or parent class for this symbol
      return null;
    }
  }

  if (matches.length === 0) return null;
  if (matches.length === 1) {
    const m = matches[0];
    return {
      status: "resolved",
      kind: "symbol",
      path: m.file,
      lineStart: m.lineStart,
      lineEnd: m.lineEnd,
      symbolId: m.symbolId,
      label: m.label,
    };
  }

  // Deduplicate by symbolId
  const unique = [];
  const seen = new Set();
  for (const m of matches) {
    if (!seen.has(m.symbolId)) {
      seen.add(m.symbolId);
      unique.push(m);
    }
  }
  if (unique.length === 1) {
    const m = unique[0];
    return {
      status: "resolved",
      kind: "symbol",
      path: m.file,
      lineStart: m.lineStart,
      lineEnd: m.lineEnd,
      symbolId: m.symbolId,
      label: m.label,
    };
  }

  return {
    status: "ambiguous",
    kind: "symbol",
    label: cleaned,
    candidates: unique.map((m) => ({
      path: m.file,
      lineStart: m.lineStart,
      lineEnd: m.lineEnd,
      symbolId: m.symbolId,
      label: m.label,
    })),
  };
}

/**
 * Resolve an AI-mentioned reference string (filename, file:line, file#Lline,
 * or function/method name) against the active workspace resolver.
 */
export function resolveSourceReference(rawText, resolver) {
  if (!rawText || !resolver) return null;
  const trimmed = String(rawText).trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return null;

  // 1. Check `file:line` / `file:start-end` / `file#Lline`
  const lineMatch = trimmed.match(LINE_REF_RE);
  if (lineMatch) {
    const [, filePart, colonStart, colonEnd, hashStart, hashEnd] = lineMatch;
    const startNum = Number(colonStart || hashStart);
    const endNum = Number(colonEnd || hashEnd || startNum);
    if (Number.isInteger(startNum) && startNum > 0) {
      const fileRes = resolveFileCandidate(filePart, resolver);
      if (fileRes?.status === "resolved") {
        return {
          status: "resolved",
          kind: "file_line",
          path: fileRes.path,
          lineStart: startNum,
          lineEnd: endNum >= startNum ? endNum : startNum,
          symbolId: null,
        };
      }
      if (fileRes?.status === "ambiguous") {
        return {
          status: "ambiguous",
          kind: "file_line",
          label: trimmed,
          candidates: fileRes.candidates.map((p) => ({
            path: p,
            lineStart: startNum,
            lineEnd: endNum >= startNum ? endNum : startNum,
            symbolId: null,
            label: `${p}:${startNum}`,
          })),
        };
      }
    }
  }

  // 2. Check explicit function/method call `foo()` or `mod.foo()`
  const callMatch = trimmed.match(CALL_REF_RE);
  if (callMatch) {
    return resolveSymbolCandidate(callMatch[1], resolver);
  }

  // 3. Check file path / filename (only if it has a known extension or path slash)
  if (FILE_EXT_RE.test(trimmed) || trimmed.includes("/")) {
    const fileRes = resolveFileCandidate(trimmed, resolver);
    if (fileRes?.status === "resolved") {
      return {
        status: "resolved",
        kind: "file",
        path: fileRes.path,
        lineStart: null,
        lineEnd: null,
        symbolId: null,
      };
    }
    if (fileRes?.status === "ambiguous") {
      return {
        status: "ambiguous",
        kind: "file",
        label: trimmed,
        candidates: fileRes.candidates.map((p) => ({
          path: p,
          lineStart: null,
          lineEnd: null,
          symbolId: null,
          label: p,
        })),
      };
    }
  }

  // 4. Check bare or qualified symbol name (`main.run_demo_scenarios`, `MyClass`)
  if (/^[A-Za-z_][\w.]*$/.test(trimmed)) {
    return resolveSymbolCandidate(trimmed, resolver);
  }

  return null;
}

/**
 * Split plain prose into text and resolved-reference segments while preserving
 * all surrounding formatting and punctuation.
 */
export function tokenizeTextWithReferences(text, resolver) {
  if (!text || !resolver) return [{ type: "text", value: text || "" }];

  const segments = [];
  let lastIndex = 0;
  PROSE_TOKEN_RE.lastIndex = 0;

  let match;
  while ((match = PROSE_TOKEN_RE.exec(text)) !== null) {
    const raw = match[0];
    if (/^https?:\/\//i.test(raw)) continue;

    const { core, trailing } = stripTrailingPunctuation(raw);
    const resolved = resolveSourceReference(core, resolver);
    if (!resolved) continue;

    if (match.index > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    segments.push({ type: "ref", value: core, resolved });
    if (trailing) {
      segments.push({ type: "text", value: trailing });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }
  return segments.length > 0 ? segments : [{ type: "text", value: text }];
}
