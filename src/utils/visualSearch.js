/**
 * Context-aware live search indexing and ranking for MinusOne's six Visual Intelligence modes.
 * Operates exclusively on already-loaded repository analysis and graph state.
 */

export const SEARCH_MODE_CONFIG = {
  simplified: {
    label: "Simplified Map",
    placeholder: "Search apps, modules, files, functions...",
    emptyHint: "No matching applications, modules, files, or functions.",
    priorityOrder: {
      application: 100,
      module_group: 95,
      module: 90,
      file: 80,
      function: 70,
      class: 65,
    },
  },
  knowledge: {
    label: "Function Map",
    placeholder: "Search classes, functions, variables, files...",
    emptyHint: "No matching classes, functions, variables, or files.",
    priorityOrder: {
      class: 100,
      function: 95,
      variable: 85,
      file: 75,
    },
  },
  dependencies: {
    label: "Dependency Graph",
    placeholder: "Search dependencies, imports, modules, files...",
    emptyHint: "No matching dependencies, imports, modules, or files.",
    priorityOrder: {
      package: 100,
      import: 92,
      module: 85,
      file: 80,
      entry_point: 88,
    },
  },
  architecture: {
    label: "Layer Architecture",
    placeholder: "Search layers, components, architectural groups...",
    emptyHint: "No matching layers, components, or architectural groups.",
    priorityOrder: {
      layer: 100,
      component: 92,
      directory: 90,
      group: 85,
    },
  },
  workflows: {
    label: "Workflow Explorer",
    placeholder: "Search entry points, execution steps, functions...",
    emptyHint: "No matching entry points, execution steps, or functions.",
    priorityOrder: {
      entry_point: 100,
      workflow: 96,
      step: 90,
      call: 88,
      condition: 86,
      loop: 86,
      error: 86,
      transform: 84,
      function: 80,
    },
  },
  dataflow: {
    label: "Data Flow",
    placeholder: "Search variables, sources, transforms, destinations...",
    emptyHint: "No matching variables, sources, transformations, or destinations.",
    priorityOrder: {
      variable: 100,
      source: 96,
      parameter: 96,
      transform: 92,
      destination: 90,
      return: 90,
      function: 80,
      file: 72,
    },
  },
};

function edgeEndpointId(endpoint) {
  return typeof endpoint === "object" && endpoint !== null ? endpoint.id : endpoint;
}

function addUnique(items, seen, entry) {
  if (!entry || !entry.key || seen.has(entry.key)) return;
  seen.add(entry.key);
  items.push(entry);
}

/**
 * Build a mode-specific searchable entity index from existing repository & explorer state.
 */
export function buildModeSearchIndex(
  mode,
  {
    data = null,
    fileIndex = null,
    preloadedData = null,
    simplifiedState = null,
    workflowState = null,
    dataflowState = null,
  } = {}
) {
  const items = [];
  const seen = new Set();

  if (mode === "simplified") {
    const rawNodes = simplifiedState?.nodes || [];
    for (const n of rawNodes) {
      const kind =
        n.type === "module_group"
          ? "module_group"
          : n.type === "file"
          ? "file"
          : n.type === "class"
          ? "class"
          : n.type === "function"
          ? "function"
          : "application";
      const typeLabel =
        n.type === "module_group"
          ? "Module"
          : n.type === "file"
          ? "File"
          : n.type === "class"
          ? "Class"
          : n.type === "function"
          ? "Function"
          : "App Group";
      const ctx =
        n.metadata?.responsibility ||
        n.metadata?.file ||
        (n.metadata?.file_count != null ? `${n.metadata.file_count} files` : "") ||
        n.id;
      addUnique(items, seen, {
        key: `simp-node:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind,
        typeLabel,
        context: ctx,
        searchBlob: `${n.label || ""} ${n.id || ""} ${ctx || ""} ${n.metadata?.raw_directory || ""}`.toLowerCase(),
        inCurrentGraph: true,
        node: n,
      });
    }

    // Also include repository-level modules, files, and functions for drill-down
    for (const n of data?.architecture_map?.nodes || []) {
      addUnique(items, seen, {
        key: `simp-arch:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind: "module",
        typeLabel: "Module",
        context: n.metadata?.layer ? `${n.metadata.layer} layer` : n.id,
        searchBlob: `${n.label || ""} ${n.id || ""} ${n.metadata?.layer || ""}`.toLowerCase(),
        inCurrentGraph: false,
        drillTarget: { level: "module", moduleId: n.id },
      });
    }

    for (const f of fileIndex || []) {
      addUnique(items, seen, {
        key: `simp-file:${f.path}`,
        id: f.path,
        label: f.name || f.path,
        kind: "file",
        typeLabel: "File",
        context: f.path,
        searchBlob: `${f.name || ""} ${f.path || ""}`.toLowerCase(),
        inCurrentGraph: false,
        drillTarget: { level: "file", fileId: f.path },
      });
    }

    for (const n of data?.knowledge_graph?.nodes || []) {
      if (n.type !== "function" && n.type !== "class") continue;
      addUnique(items, seen, {
        key: `simp-fn:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind: n.type,
        typeLabel: n.type === "class" ? "Class" : "Function",
        context: n.metadata?.file ? `${n.metadata.file}${n.metadata.line ? `:${n.metadata.line}` : ""}` : n.id,
        searchBlob: `${n.label || ""} ${n.id || ""} ${n.metadata?.file || ""}`.toLowerCase(),
        inCurrentGraph: false,
        drillTarget: {
          level: "function",
          fileId: n.metadata?.file || null,
          functionId: n.id,
        },
      });
    }
    return items;
  }

  if (mode === "knowledge") {
    const nodes = data?.knowledge_graph?.nodes || [];
    for (const n of nodes) {
      const kind = ["class", "function", "variable", "file"].includes(n.type) ? n.type : "function";
      const typeLabel =
        kind === "class"
          ? "Class"
          : kind === "variable"
          ? "Variable"
          : kind === "file"
          ? "File"
          : "Function";
      const file = n.type === "file" ? n.id : n.metadata?.file;
      const line = n.metadata?.line;
      const ctx = file ? (line ? `${file}:${line}` : file) : n.id;
      addUnique(items, seen, {
        key: `kg:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind,
        typeLabel,
        context: ctx,
        searchBlob: `${n.label || ""} ${n.id || ""} ${file || ""}`.toLowerCase(),
        node: n,
      });
    }
    return items;
  }

  if (mode === "dependencies") {
    const nodes = data?.dependency_graph?.nodes || [];
    const edges = data?.dependency_graph?.edges || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    for (const n of nodes) {
      const isPkg = n.type === "package";
      const isEntry = Boolean(n.metadata?.is_entry_point);
      const kind = isPkg ? "package" : isEntry ? "entry_point" : "file";
      const typeLabel = isPkg ? "Dependency" : isEntry ? "Entry Point" : "File";
      const ctx = isPkg
        ? "External package"
        : n.metadata?.layer
        ? `${n.metadata.layer} · ${n.id}`
        : n.id;
      addUnique(items, seen, {
        key: `dep-node:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind,
        typeLabel,
        context: ctx,
        searchBlob: `${n.label || ""} ${n.id || ""} ${n.metadata?.layer || ""}`.toLowerCase(),
        node: n,
      });
    }

    for (const e of edges) {
      const srcId = edgeEndpointId(e.source);
      const tgtId = edgeEndpointId(e.target);
      const srcNode = nodeMap.get(srcId);
      const tgtNode = nodeMap.get(tgtId);
      if (!tgtNode) continue;
      const srcLabel = srcNode?.label || srcId;
      const tgtLabel = tgtNode?.label || tgtId;
      addUnique(items, seen, {
        key: `dep-edge:${srcId}->${tgtId}`,
        id: tgtId,
        label: `${srcLabel} → ${tgtLabel}`,
        kind: "import",
        typeLabel: "Import",
        context: `${srcId} imports ${tgtId}`,
        searchBlob: `${srcLabel} ${tgtLabel} ${srcId} ${tgtId} import`.toLowerCase(),
        node: tgtNode,
        edgeSourceId: srcId,
      });
    }
    return items;
  }

  if (mode === "architecture") {
    const nodes = data?.architecture_map?.nodes || [];
    const layerBuckets = new Map();

    for (const n of nodes) {
      const layer = n.metadata?.layer || "Core";
      if (!layerBuckets.has(layer)) layerBuckets.set(layer, []);
      layerBuckets.get(layer).push(n);

      const fileCount = n.metadata?.file_count ?? n.metadata?.files?.length;
      const ctx = [
        `${layer} Layer`,
        fileCount != null ? `${fileCount} files` : null,
        n.metadata?.has_entry_point ? "Entry Point" : null,
      ]
        .filter(Boolean)
        .join(" · ");

      addUnique(items, seen, {
        key: `arch-node:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind: "component",
        typeLabel: "Component",
        context: ctx,
        searchBlob: `${n.label || ""} ${n.id || ""} ${layer} ${(n.metadata?.files || []).slice(0, 6).join(" ")}`.toLowerCase(),
        node: n,
      });
    }

    for (const [layer, bucket] of layerBuckets.entries()) {
      const primary = bucket.find((n) => n.metadata?.has_entry_point) || bucket[0];
      if (!primary) continue;
      addUnique(items, seen, {
        key: `arch-layer:${layer}`,
        id: primary.id,
        label: `${layer} Layer`,
        kind: "layer",
        typeLabel: "Layer",
        context: `${bucket.length} architectural group${bucket.length === 1 ? "" : "s"}`,
        searchBlob: `${layer} layer group ${bucket.map((b) => b.label).join(" ")}`.toLowerCase(),
        node: primary,
      });
    }
    return items;
  }

  if (mode === "workflows") {
    const activeWf = workflowState?.activeWorkflow || null;
    const workflows = workflowState?.workflows || preloadedData?.workflowsPayload?.workflows || [];

    // Active workflow steps first
    if (activeWf?.nodes?.length) {
      for (const n of activeWf.nodes) {
        const isEntry = n.type === "start";
        const kind = isEntry ? "entry_point" : ["call", "condition", "loop", "error", "transform"].includes(n.type) ? n.type : "step";
        const typeLabel = isEntry
          ? "Entry Point"
          : n.type === "call"
          ? "Call Step"
          : n.type === "condition"
          ? "Condition"
          : n.type === "loop"
          ? "Loop"
          : n.type === "error"
          ? "Error Step"
          : n.type === "transform"
          ? "Transform"
          : "Step";
        const ctx = [
          n.file || activeWf.file,
          n.line_start != null ? `L${n.line_start}` : null,
          activeWf.name,
        ]
          .filter(Boolean)
          .join(" · ");

        addUnique(items, seen, {
          key: `wf-node:${activeWf.id}:${n.id}`,
          id: n.id,
          label: n.label || n.function || n.id,
          kind,
          typeLabel,
          context: ctx,
          searchBlob: `${n.label || ""} ${n.function || ""} ${n.file || ""} ${n.type || ""}`.toLowerCase(),
          workflowId: activeWf.id,
          node: n,
          inActiveWorkflow: true,
        });
      }
    }

    // All workflow entry points / functions
    for (const wf of workflows) {
      const isEntry = wf.entry_kind === "api_endpoint" || wf.entry_kind === "main_entry" || wf.entry_kind === "orchestrator";
      addUnique(items, seen, {
        key: `wf-entry:${wf.id}`,
        id: wf.id,
        label: wf.name || wf.entry_point || wf.id,
        kind: isEntry ? "entry_point" : "workflow",
        typeLabel: isEntry ? "Entry Point" : "Workflow",
        context: [wf.file, wf.step_count != null ? `${wf.step_count} steps` : null].filter(Boolean).join(" · "),
        searchBlob: `${wf.name || ""} ${wf.entry_point || ""} ${wf.file || ""} ${wf.entry_kind || ""}`.toLowerCase(),
        workflowId: wf.id,
        workflow: wf,
      });
    }

    // Functions from knowledge graph that match workflow functions
    for (const n of data?.knowledge_graph?.nodes || []) {
      if (n.type !== "function") continue;
      addUnique(items, seen, {
        key: `wf-fn:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind: "function",
        typeLabel: "Function",
        context: n.metadata?.file ? `${n.metadata.file}${n.metadata.line ? `:${n.metadata.line}` : ""}` : n.id,
        searchBlob: `${n.label || ""} ${n.id || ""} ${n.metadata?.file || ""}`.toLowerCase(),
        functionFqn: n.id,
        file: n.metadata?.file,
        line: n.metadata?.line,
      });
    }
    return items;
  }

  if (mode === "dataflow") {
    const activeNodes = dataflowState?.nodes || [];
    const summary = dataflowState?.summary || preloadedData?.dataflowSummary || null;

    for (const n of activeNodes) {
      const kind =
        n.type === "parameter"
          ? "source"
          : n.type === "return"
          ? "destination"
          : n.type === "transform"
          ? "transform"
          : n.type === "function"
          ? "function"
          : "variable";
      const typeLabel =
        kind === "source"
          ? "Data Source"
          : kind === "destination"
          ? "Destination"
          : kind === "transform"
          ? "Transform"
          : kind === "function"
          ? "Function"
          : "Variable";
      const ctx = [
        n.operation || null,
        n.file || null,
        n.line_start != null ? `L${n.line_start}` : null,
      ]
        .filter(Boolean)
        .join(" · ");

      addUnique(items, seen, {
        key: `df-node:${n.id}`,
        id: n.id,
        label: n.label || n.id,
        kind,
        typeLabel,
        context: ctx || n.type,
        searchBlob: `${n.label || ""} ${n.operation || ""} ${n.file || ""} ${n.transform_kind || ""} ${n.id || ""}`.toLowerCase(),
        node: n,
        inActiveGraph: true,
      });
    }

    for (const fn of summary?.functions || []) {
      addUnique(items, seen, {
        key: `df-fn:${fn.fqn}`,
        id: fn.fqn,
        label: fn.name || fn.fqn,
        kind: "function",
        typeLabel: "Function",
        context: [fn.file, fn.variable_count != null ? `${fn.variable_count} vars` : null].filter(Boolean).join(" · "),
        searchBlob: `${fn.name || ""} ${fn.fqn || ""} ${fn.file || ""}`.toLowerCase(),
        scopeTarget: { scope: "function", functionId: fn.fqn },
      });
    }

    for (const f of summary?.files || []) {
      addUnique(items, seen, {
        key: `df-file:${f.file}`,
        id: f.file,
        label: f.file.split("/").pop() || f.file,
        kind: "file",
        typeLabel: "File",
        context: f.file,
        searchBlob: `${f.file || ""}`.toLowerCase(),
        scopeTarget: { scope: "file", fileId: f.file },
      });
    }

    return items;
  }

  return items;
}

/**
 * Score and rank entities for the active mode against a query string.
 */
export function searchModeEntities(index, query, mode, limit = 10) {
  const q = (query || "").trim().toLowerCase();
  if (!q || !Array.isArray(index) || index.length === 0) return [];

  const priority = SEARCH_MODE_CONFIG[mode]?.priorityOrder || {};
  const scored = [];

  for (const item of index) {
    const labelLower = (item.label || "").toLowerCase();
    const blob = item.searchBlob || labelLower;

    if (!blob.includes(q)) continue;

    let matchScore = 0;
    if (labelLower === q) matchScore = 1000;
    else if (labelLower.startsWith(q)) matchScore = 700;
    else if (labelLower.includes(q)) matchScore = 450;
    else matchScore = 200;

    const modeWeight = priority[item.kind] ?? 50;
    const activeBonus = item.inCurrentGraph || item.inActiveWorkflow || item.inActiveGraph ? 60 : 0;

    scored.push({
      item,
      score: matchScore + modeWeight + activeBonus,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.item.label || "").length - (b.item.label || "").length;
  });

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Split text into safe highlighted/plain segments for the current query.
 */
export function splitHighlightSegments(text, query) {
  const source = String(text ?? "");
  const q = (query || "").trim();
  if (!q) return [{ text: source, match: false }];

  const lower = source.toLowerCase();
  const qLower = q.toLowerCase();
  const segments = [];
  let cursor = 0;

  while (cursor < source.length) {
    const idx = lower.indexOf(qLower, cursor);
    if (idx === -1) {
      segments.push({ text: source.slice(cursor), match: false });
      break;
    }
    if (idx > cursor) {
      segments.push({ text: source.slice(cursor, idx), match: false });
    }
    segments.push({ text: source.slice(idx, idx + q.length), match: true });
    cursor = idx + q.length;
  }

  return segments.length ? segments : [{ text: source, match: false }];
}
