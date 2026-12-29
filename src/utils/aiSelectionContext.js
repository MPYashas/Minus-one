/**
 * Builds normalized, workspace-scoped element context for transferring
 * Visual Intelligence selections to the AI Assistant (Option B: preloaded,
 * never auto-submitted).
 */

export const VISUAL_VIEW_LABELS = {
  simplified: "Simplified Map",
  knowledge: "Function Map",
  functions: "Function Map",
  dependencies: "Dependency Graph",
  architecture: "Layer Architecture",
  graph: "Layer Architecture",
  workflows: "Workflow Explorer",
  dataflow: "Data Flow",
};

function cleanStr(val) {
  if (val == null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function cleanNameList(items, limit = 12) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const label =
      typeof item === "string"
        ? item.trim()
        : cleanStr(item?.name || item?.label || item?.id);
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Normalize a selected element from any of the six Visual Intelligence views
 * using only metadata actually present on the node and/or symbolContext.
 */
export function buildAISelectionContext({
  sessionId = null,
  repositoryName = "",
  viewId = "knowledge",
  viewLabel = null,
  node = null,
  symbolContext = null,
  extra = null,
} = {}) {
  if (!node && !symbolContext?.symbol) return null;

  const m = node?.metadata || {};
  const sym = symbolContext?.symbol || {};
  const rels = symbolContext?.relationships || {};

  const resolvedViewLabel =
    cleanStr(viewLabel) || VISUAL_VIEW_LABELS[viewId] || "Visual Intelligence";

  const rawType = cleanStr(sym.type || node?.type) || "element";
  const elementName =
    cleanStr(node?.label) ||
    cleanStr(sym.name) ||
    cleanStr(node?.id) ||
    "Selected Element";
  const elementId = cleanStr(sym.id || node?.id || node?.symbol_id) || elementName;

  const filePath =
    cleanStr(sym.file) ||
    cleanStr(node?.file) ||
    cleanStr(m.file) ||
    (rawType === "file" ? cleanStr(String(node?.id || "").replace(/^file:/, "")) : null);

  const rawLineStart = sym.line_start ?? node?.line_start ?? m.line ?? null;
  const rawLineEnd = sym.line_end ?? node?.line_end ?? m.end_line ?? rawLineStart;
  const lineStart =
    rawLineStart != null && Number.isFinite(Number(rawLineStart))
      ? Number(rawLineStart)
      : null;
  const lineEnd =
    rawLineEnd != null && Number.isFinite(Number(rawLineEnd))
      ? Number(rawLineEnd)
      : lineStart;

  const symbolName =
    cleanStr(sym.name) ||
    cleanStr(node?.function) ||
    (rawType === "function" || rawType === "class" || rawType === "method"
      ? elementName
      : null);

  const description =
    cleanStr(m.explanation) ||
    cleanStr(m.responsibility) ||
    cleanStr(node?.operation) ||
    cleanStr(extra?.workflowDescription) ||
    null;

  const callers = cleanNameList(rels.callers);
  const callees = cleanNameList(rels.callees);
  const dependencies = cleanNameList(rels.dependencies);
  const dependents = cleanNameList(rels.dependents);
  const inputs = cleanNameList(node?.inputs);
  const outputs = cleanNameList(node?.outputs);

  const methods = cleanNameList(m.methods, 15);
  const bases = cleanNameList(m.bases, 8);
  const params = cleanNameList(m.params, 10);
  const files = cleanNameList(m.files, 15);

  const metadata = {};
  if (m.is_async || sym.is_async) metadata.is_async = true;
  if (m.is_entry_point || sym.is_entry_point) metadata.is_entry_point = true;
  if (node?.is_external || m.external_bridge) metadata.is_external = true;
  if (node?.is_cross_module) metadata.is_cross_module = true;
  if (cleanStr(node?.transform_kind)) metadata.transform_kind = cleanStr(node.transform_kind);
  if (cleanStr(extra?.workflowName)) metadata.workflow_name = cleanStr(extra.workflowName);
  if (cleanStr(extra?.scopeLevel)) metadata.scope_level = cleanStr(extra.scopeLevel);
  if (cleanStr(m.returns)) metadata.returns = cleanStr(m.returns);
  if (cleanStr(m.grouping_confidence)) metadata.grouping_confidence = cleanStr(m.grouping_confidence);
  if (m.file_count != null) metadata.file_count = Number(m.file_count);
  if (m.connectivity) {
    metadata.connectivity = {
      in_degree: m.connectivity.in_degree ?? 0,
      out_degree: m.connectivity.out_degree ?? 0,
      ...(m.connectivity.tier ? { tier: m.connectivity.tier } : {}),
    };
  }

  return {
    sessionId: cleanStr(sessionId),
    repositoryName: cleanStr(repositoryName),
    viewId: cleanStr(viewId) || "knowledge",
    viewLabel: resolvedViewLabel,
    elementId,
    elementName,
    elementType: rawType,
    filePath,
    symbolName,
    lineStart,
    lineEnd,
    description,
    layer: cleanStr(m.layer || sym.layer),
    module: cleanStr(sym.module || m.module),
    parentClass: cleanStr(sym.parent_class || m.parent_class),
    relationships: {
      ...(callers.length ? { callers } : {}),
      ...(callees.length ? { callees } : {}),
      ...(dependencies.length ? { dependencies } : {}),
      ...(dependents.length ? { dependents } : {}),
      ...(inputs.length ? { inputs } : {}),
      ...(outputs.length ? { outputs } : {}),
    },
    hierarchy: {
      ...(bases.length ? { bases } : {}),
      ...(methods.length ? { methods } : {}),
      ...(params.length ? { params } : {}),
      ...(files.length ? { files } : {}),
    },
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

/**
 * Convert frontend selection context to the snake_case payload accepted by
 * `/api/ai/ask`.
 */
export function toAISelectionPayload(ctx) {
  if (!ctx) return null;
  return {
    repository_name: ctx.repositoryName || undefined,
    view_id: ctx.viewId || undefined,
    view_label: ctx.viewLabel || undefined,
    element_id: ctx.elementId || undefined,
    element_name: ctx.elementName || undefined,
    element_type: ctx.elementType || undefined,
    file_path: ctx.filePath || undefined,
    symbol_name: ctx.symbolName || undefined,
    line_start: ctx.lineStart ?? undefined,
    line_end: ctx.lineEnd ?? undefined,
    description: ctx.description || undefined,
    layer: ctx.layer || undefined,
    module: ctx.module || undefined,
    parent_class: ctx.parentClass || undefined,
    relationships:
      ctx.relationships && Object.keys(ctx.relationships).length
        ? ctx.relationships
        : undefined,
    hierarchy:
      ctx.hierarchy && Object.keys(ctx.hierarchy).length
        ? ctx.hierarchy
        : undefined,
    metadata:
      ctx.metadata && Object.keys(ctx.metadata).length ? ctx.metadata : undefined,
  };
}
