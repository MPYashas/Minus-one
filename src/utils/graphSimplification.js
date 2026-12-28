import { escapeHtml } from "./graphHelpers.js";

function edgeSrc(edge) {
  return typeof edge.source === "object" ? edge.source.id : edge.source;
}

function edgeTgt(edge) {
  return typeof edge.target === "object" ? edge.target.id : edge.target;
}

/**
 * Compute fallback connectivity tier when backend connectivity metadata is absent.
 */
export function computeFallbackConnectivity(node, edges) {
  if (node?.metadata?.connectivity?.tier) {
    return node.metadata.connectivity;
  }
  let inDeg = 0;
  let outDeg = 0;
  for (const e of edges || []) {
    if (edgeTgt(e) === node.id) inDeg += 1;
    if (edgeSrc(e) === node.id) outDeg += 1;
  }
  const isEntry = Boolean(node?.metadata?.is_entry_point);
  const score = inDeg * 2 + outDeg + (isEntry ? 4 : 0);
  const tier =
    score >= 8 || inDeg >= 4 || (isEntry && score >= 4)
      ? "High Connectivity"
      : score >= 3 || inDeg >= 1
      ? "Moderate Connectivity"
      : "Low Connectivity";
  return { in_degree: inDeg, out_degree: outDeg, score, tier, is_entry_point: isEntry };
}

function bfsHops(startId, adj, maxHops) {
  const dist = new Map([[startId, 0]]);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift();
    const d = dist.get(cur);
    if (d >= maxHops) continue;
    for (const nxt of adj.get(cur) || []) {
      if (!dist.has(nxt)) {
        dist.set(nxt, d + 1);
        queue.push(nxt);
      }
    }
  }
  return dist;
}

/**
 * Apply non-destructive simplification filters (external hiding, importance tier,
 * focus neighborhood, and relationship filters) to any node/edge graph.
 */
export function simplifyGraphData(
  rawNodes = [],
  rawEdges = [],
  {
    hideExternal = false,
    importanceFilter = "all", // "all" | "moderate_plus" | "high_only"
    relationshipFilter = "all", // "all" | "direct" | "indirect" | "incoming" | "outgoing" | "calls" | "imports" | "inherits"
    focusSelected = false,
    selectedNodeId = null,
    searchQuery = "",
    pinnedNodeId = null,
  } = {},
) {
  let nodes = rawNodes;
  let edges = rawEdges;

  // 1. Hide external packages if requested
  if (hideExternal) {
    const allowed = new Set(nodes.filter((n) => n.type !== "package").map((n) => n.id));
    nodes = nodes.filter((n) => allowed.has(n.id));
    edges = edges.filter((e) => allowed.has(edgeSrc(e)) && allowed.has(edgeTgt(e)));
  }

  // 2. Relationship type filter (calls / imports / inherits)
  if (
    relationshipFilter === "calls" ||
    relationshipFilter === "imports" ||
    relationshipFilter === "inherits"
  ) {
    const relEdges = edges.filter((e) => e.type === relationshipFilter);
    const keepIds = new Set();
    if (selectedNodeId) keepIds.add(selectedNodeId);
    for (const e of relEdges) {
      keepIds.add(edgeSrc(e));
      keepIds.add(edgeTgt(e));
    }
    if (keepIds.size > 0) {
      nodes = nodes.filter((n) => keepIds.has(n.id));
      edges = relEdges.filter((e) => keepIds.has(edgeSrc(e)) && keepIds.has(edgeTgt(e)));
    } else {
      nodes = [];
      edges = [];
    }
  }

  // 3. Directional / hop / focus filtering around selectedNodeId
  const nodeIdsPresent = new Set(nodes.map((n) => n.id));
  const hasSelected = Boolean(selectedNodeId && nodeIdsPresent.has(selectedNodeId));
  const needsSelectionScope =
    hasSelected &&
    (focusSelected ||
      relationshipFilter === "direct" ||
      relationshipFilter === "indirect" ||
      relationshipFilter === "incoming" ||
      relationshipFilter === "outgoing");

  if (needsSelectionScope) {
    const fwd = new Map();
    const rev = new Map();
    const undir = new Map();
    for (const e of edges) {
      const s = edgeSrc(e);
      const t = edgeTgt(e);
      if (!fwd.has(s)) fwd.set(s, []);
      if (!rev.has(t)) rev.set(t, []);
      if (!undir.has(s)) undir.set(s, []);
      if (!undir.has(t)) undir.set(t, []);
      fwd.get(s).push(t);
      rev.get(t).push(s);
      undir.get(s).push(t);
      undir.get(t).push(s);
    }

    let keepIds = new Set([selectedNodeId]);
    if (relationshipFilter === "incoming") {
      const d = bfsHops(selectedNodeId, rev, 2);
      keepIds = new Set(d.keys());
    } else if (relationshipFilter === "outgoing") {
      const d = bfsHops(selectedNodeId, fwd, 2);
      keepIds = new Set(d.keys());
    } else if (relationshipFilter === "direct") {
      const d = bfsHops(selectedNodeId, undir, 1);
      keepIds = new Set(d.keys());
    } else if (relationshipFilter === "indirect") {
      const d = bfsHops(selectedNodeId, undir, 3);
      keepIds = new Set(d.keys());
    } else if (focusSelected) {
      const d = bfsHops(selectedNodeId, undir, 1);
      keepIds = new Set(d.keys());
    }

    nodes = nodes.filter((n) => keepIds.has(n.id));
    edges = edges.filter((e) => keepIds.has(edgeSrc(e)) && keepIds.has(edgeTgt(e)));
  }

  // 4. Importance / connectivity filtering
  if (importanceFilter !== "all") {
    const keepIds = new Set();
    for (const n of nodes) {
      if (n.id === selectedNodeId || n.metadata?.is_focus) {
        keepIds.add(n.id);
        continue;
      }
      const conn = computeFallbackConnectivity(n, edges);
      if (importanceFilter === "high_only") {
        if (conn.tier === "High Connectivity" || n.metadata?.is_entry_point) {
          keepIds.add(n.id);
        }
      } else if (importanceFilter === "moderate_plus") {
        if (conn.tier !== "Low Connectivity" || n.metadata?.is_entry_point) {
          keepIds.add(n.id);
        }
      }
    }
    if (keepIds.size > 0) {
      nodes = nodes.filter((n) => keepIds.has(n.id));
      edges = edges.filter((e) => keepIds.has(edgeSrc(e)) && keepIds.has(edgeTgt(e)));
    }
  }

  // 5. Text search filtering (keeps 1-hop context of matching nodes)
  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const matchIds = new Set(
      nodes
        .filter(
          (n) =>
            (n.label || "").toLowerCase().includes(q) ||
            (n.id || "").toLowerCase().includes(q) ||
            (n.metadata?.raw_directory || "").toLowerCase().includes(q) ||
            (n.metadata?.file || "").toLowerCase().includes(q),
        )
        .map((n) => n.id),
    );
    for (const e of edges) {
      const s = edgeSrc(e);
      const t = edgeTgt(e);
      if (matchIds.has(s)) matchIds.add(t);
      if (matchIds.has(t)) matchIds.add(s);
    }
    nodes = nodes.filter((n) => matchIds.has(n.id));
    edges = edges.filter((e) => matchIds.has(edgeSrc(e)) && matchIds.has(edgeTgt(e)));
  }

  // 6. Gracefully preserve a pinned/searched node if active filters hid it
  if (pinnedNodeId && !nodes.some((n) => n.id === pinnedNodeId)) {
    const pinnedNode = rawNodes.find((n) => n.id === pinnedNodeId);
    if (pinnedNode) {
      nodes = [...nodes, pinnedNode];
      const visibleIds = new Set(nodes.map((n) => n.id));
      const existingEdgeKeys = new Set(edges.map((e) => `${edgeSrc(e)}->${edgeTgt(e)}:${e.type || ""}`));
      for (const e of rawEdges) {
        const s = edgeSrc(e);
        const t = edgeTgt(e);
        if ((s === pinnedNodeId || t === pinnedNodeId) && visibleIds.has(s) && visibleIds.has(t)) {
          const key = `${s}->${t}:${e.type || ""}`;
          if (!existingEdgeKeys.has(key)) {
            edges = [...edges, e];
            existingEdgeKeys.add(key);
          }
        }
      }
    }
  }

  return { nodes, edges };
}

export function buildSimplifiedTooltipHtml(node) {
  const conn = node.metadata?.connectivity;
  const label = escapeHtml(node.label);
  const typeText = escapeHtml(String(node.type || "component").replace(/_/g, " "));
  let html = `<b>${label}</b><br><span style="color:#A9B8C2">Type:</span> ${typeText}`;

  if (node.type === "module_group") {
    const files = Number(node.metadata?.file_count || 0);
    const fns = Number(node.metadata?.function_count || 0);
    html += `<br><span style="color:#A9B8C2">Contents:</span> ${files} file${files === 1 ? "" : "s"} · ${fns} fn`;
    if (node.metadata?.responsibility) {
      html += `<br><span style="color:#A9B8C2">Grouping:</span> ${escapeHtml(node.metadata.responsibility)}`;
    }
    if (node.metadata?.grouping_confidence) {
      html += ` (${escapeHtml(node.metadata.grouping_confidence)} confidence)`;
    }
  } else if (node.metadata?.file) {
    html += `<br><span style="color:#A9B8C2">File:</span> ${escapeHtml(node.metadata.file)}`;
  }

  if (conn?.tier) {
    html += `<br><span style="color:#84B59A">${escapeHtml(conn.tier)}</span>`;
  }
  return html;
}
