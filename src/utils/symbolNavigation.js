export const MAX_NAV_HISTORY = 30;

/**
 * Push a navigation entry onto a bounded back/forward history stack,
 * avoiding duplicate consecutive snapshots.
 */
export function pushNavigationHistory(historyState, entry) {
  const { entries = [], index = -1 } = historyState || {};
  const current = index >= 0 ? entries[index] : null;
  if (
    current &&
    current.view === entry.view &&
    current.symbolId === entry.symbolId &&
    current.viewerPath === entry.viewerPath &&
    current.viewerLine === entry.viewerLine
  ) {
    return { entries, index };
  }

  const trimmed = entries.slice(0, index + 1);
  trimmed.push(entry);
  if (trimmed.length > MAX_NAV_HISTORY) {
    trimmed.shift();
  }
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

/**
 * Derive an immediate client-side symbol summary from AnalysisResult while
 * the backend `/api/navigation/{sessionId}/symbol` request enriches snippets
 * and cross-view workflow mappings.
 */
export function buildLocalSymbolFallback(data, nodeOrSymbol) {
  if (!nodeOrSymbol) return null;
  const meta = nodeOrSymbol.metadata || {};
  const kgNodes = data?.knowledge_graph?.nodes || [];
  const depNodes = data?.dependency_graph?.nodes || [];
  const archNodes = data?.architecture_map?.nodes || [];

  const isFileNode = nodeOrSymbol.type === "file" || String(nodeOrSymbol.id || "").startsWith("file:");
  const filePath = isFileNode
    ? String(nodeOrSymbol.id || "").replace(/^file:/, "")
    : meta.file || nodeOrSymbol.file || null;

  const kgMatch = kgNodes.find(
    (n) => n.id === nodeOrSymbol.id || (isFileNode && n.id === `file:${filePath}`)
  );
  const depMatch = depNodes.find(
    (n) => n.id === nodeOrSymbol.id || (filePath && n.id === filePath)
  );
  const dirPath = filePath
    ? filePath.includes("/")
      ? filePath.slice(0, filePath.lastIndexOf("/"))
      : "."
    : nodeOrSymbol.type === "directory"
    ? nodeOrSymbol.id
    : null;
  const archMatch = dirPath ? archNodes.find((n) => n.id === dirPath) : null;

  const lineStart = nodeOrSymbol.line_start ?? meta.line ?? (isFileNode ? 1 : null);
  const lineEnd = nodeOrSymbol.line_end ?? meta.end_line ?? lineStart;

  return {
    symbol: {
      id: isFileNode && filePath ? filePath : nodeOrSymbol.id,
      name: nodeOrSymbol.label || nodeOrSymbol.name || nodeOrSymbol.id,
      type: nodeOrSymbol.type || "symbol",
      file: filePath,
      line_start: lineStart,
      line_end: lineEnd,
      module: meta.module || nodeOrSymbol.module || null,
      parent_class: nodeOrSymbol.parent_class || null,
      signature: nodeOrSymbol.signature || null,
      is_async: Boolean(meta.is_async || nodeOrSymbol.is_async),
      is_entry_point: Boolean(meta.is_entry_point || nodeOrSymbol.is_entry_point),
      layer: meta.layer || nodeOrSymbol.layer || null,
    },
    source_available: Boolean(filePath),
    source_error: null,
    snippet: [],
    relationships: {
      callers: [],
      callees: [],
      dependencies: [],
      dependents: [],
    },
    representations: {
      function_map: {
        available: Boolean(kgMatch),
        node_id: kgMatch?.id || null,
        label: kgMatch?.label || null,
      },
      dependency_graph: {
        available: Boolean(depMatch),
        node_id: depMatch?.id || null,
        label: depMatch?.label || null,
      },
      architecture_map: {
        available: Boolean(archMatch),
        node_id: archMatch?.id || null,
        label: archMatch?.label || null,
      },
      workflow_explorer: {
        available: false,
        workflow_id: null,
        workflow_name: null,
        node_id: null,
        related_workflows: [],
      },
    },
  };
}
