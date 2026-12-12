import { escapeHtml } from "./graphHelpers.js";

export const WORKFLOW_NODE_DIMENSIONS = {
  start: { width: 64, height: 64 },
  end: { width: 64, height: 64 },
  condition: { width: 204, height: 80 },
  loop: { width: 210, height: 58 },
  function_call: { width: 228, height: 62 },
  exception: { width: 218, height: 60 },
  return: { width: 206, height: 56 },
  transform: { width: 216, height: 56 },
  try: { width: 170, height: 48 },
  step: { width: 210, height: 56 },
};

const LEVEL_RANK = {
  high: 0,
  function: 1,
  detail: 2,
};

function matchesNodeFilter(node, nodeFilter) {
  if (node.type === "start" || node.type === "end") return true;
  if (nodeFilter === "all") return true;
  if (nodeFilter === "calls") return node.type === "function_call";
  if (nodeFilter === "conditions") return node.type === "condition";
  if (nodeFilter === "loops") return node.type === "loop";
  if (nodeFilter === "errors") return node.type === "exception" || node.type === "try";
  if (nodeFilter === "transforms") {
    return (
      node.type === "transform" ||
      node.type === "return" ||
      (node.inputs?.length || 0) > 0 ||
      (node.outputs?.length || 0) > 0
    );
  }
  return true;
}

/**
 * Filter a workflow graph by abstraction level and node-type filter while
 * contracting hidden intermediate nodes so execution paths stay connected.
 */
export function filterWorkflowGraph(nodes, edges, { level = "detail", nodeFilter = "all" } = {}) {
  if (!nodes?.length) {
    return { nodes: [], edges: [] };
  }

  const maxLevelRank = LEVEL_RANK[level] ?? 2;
  const keepSet = new Set();

  for (const n of nodes) {
    if (n.type === "start" || n.type === "end") {
      keepSet.add(n.id);
      continue;
    }
    const nRank = LEVEL_RANK[n.abstraction_level] ?? 2;
    if (nRank <= maxLevelRank && matchesNodeFilter(n, nodeFilter)) {
      keepSet.add(n.id);
    }
  }

  // If filter is strict and nothing besides start/end matched, still show start/end cleanly
  const outAdj = new Map();
  for (const e of edges) {
    if (!outAdj.has(e.source)) outAdj.set(e.source, []);
    outAdj.get(e.source).push(e);
  }

  const contractedEdges = [];
  const edgeDedup = new Set();

  for (const srcId of keepSet) {
    const queue = [];
    const visitedHidden = new Set();

    for (const firstEdge of outAdj.get(srcId) || []) {
      queue.push({
        nodeId: firstEdge.target,
        edgeType: firstEdge.type,
        label: firstEdge.label || "",
      });
    }

    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur.nodeId === srcId) continue;

      if (keepSet.has(cur.nodeId)) {
        const key = `${srcId}->${cur.nodeId}:${cur.edgeType}:${cur.label}`;
        if (!edgeDedup.has(key) && contractedEdges.length < 400) {
          edgeDedup.add(key);
          contractedEdges.push({
            id: `ce_${contractedEdges.length + 1}`,
            source: srcId,
            target: cur.nodeId,
            type: cur.edgeType,
            label: cur.label,
          });
        }
        continue;
      }

      if (visitedHidden.has(cur.nodeId)) continue;
      visitedHidden.add(cur.nodeId);

      for (const nextEdge of outAdj.get(cur.nodeId) || []) {
        // Skip internal loop back-edges while walking hidden nodes to prevent cycles
        if (nextEdge.type === "loop" && (nextEdge.label === "NEXT" || nextEdge.label === "CONTINUE")) {
          continue;
        }
        queue.push({
          nodeId: nextEdge.target,
          edgeType:
            cur.edgeType === "true_branch" ||
            cur.edgeType === "false_branch" ||
            cur.edgeType === "exception" ||
            cur.edgeType === "loop"
              ? cur.edgeType
              : nextEdge.type,
          label: cur.label || nextEdge.label || "",
        });
      }
    }
  }

  return {
    nodes: nodes.filter((n) => keepSet.has(n.id)),
    edges: contractedEdges,
  };
}

/**
 * Deterministic top-down hierarchical DAG layout with clean loop back-edge routing.
 */
export function layoutWorkflowGraph(rawNodes, rawEdges) {
  if (!rawNodes?.length) {
    return { nodes: [], edges: [], width: 800, height: 500 };
  }

  const nodeMap = new Map();
  const nodes = rawNodes.map((n) => {
    const dim = WORKFLOW_NODE_DIMENSIONS[n.type] || WORKFLOW_NODE_DIMENSIONS.step;
    const item = {
      ...n,
      width: dim.width,
      height: dim.height,
      rank: 0,
      col: 0,
      x: 0,
      y: 0,
    };
    nodeMap.set(n.id, item);
    return item;
  });

  // Identify forward edges vs back-edges via DFS from start
  const adj = new Map();
  for (const e of rawEdges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source).push(e);
  }

  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const backEdgeIds = new Set();

  function dfs(nid) {
    state.set(nid, 1);
    for (const e of adj.get(nid) || []) {
      const tgtState = state.get(e.target) || 0;
      if (tgtState === 1 || (e.type === "loop" && (e.label === "NEXT" || e.label === "CONTINUE"))) {
        backEdgeIds.add(e.id);
      } else if (tgtState === 0) {
        dfs(e.target);
      }
    }
    state.set(nid, 2);
  }

  const startNode = nodes.find((n) => n.type === "start") || nodes[0];
  dfs(startNode.id);
  for (const n of nodes) {
    if (!state.has(n.id)) dfs(n.id);
  }

  const forwardEdges = rawEdges.filter(
    (e) => nodeMap.has(e.source) && nodeMap.has(e.target) && !backEdgeIds.has(e.id)
  );

  // Longest-path rank assignment (topological)
  const inDegree = new Map(nodes.map((n) => [n.id, 0]));
  const fwdOut = new Map(nodes.map((n) => [n.id, []]));
  for (const e of forwardEdges) {
    fwdOut.get(e.source).push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }

  const queue = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) || 0) === 0) {
      queue.push(n.id);
    }
  }

  while (queue.length > 0) {
    const uid = queue.shift();
    const u = nodeMap.get(uid);
    for (const vid of fwdOut.get(uid) || []) {
      const v = nodeMap.get(vid);
      if (v.rank <= u.rank) {
        v.rank = u.rank + 1;
      }
      inDegree.set(vid, inDegree.get(vid) - 1);
      if (inDegree.get(vid) === 0) {
        queue.push(vid);
      }
    }
  }

  // Push END node to the final layer for visual clarity
  const endNode = nodes.find((n) => n.type === "end");
  if (endNode) {
    const maxNonEndRank = Math.max(0, ...nodes.filter((n) => n !== endNode).map((n) => n.rank));
    if (endNode.rank <= maxNonEndRank) {
      endNode.rank = maxNonEndRank + 1;
    }
  }

  // Group nodes by rank
  const layers = new Map();
  for (const n of nodes) {
    if (!layers.has(n.rank)) layers.set(n.rank, []);
    layers.get(n.rank).push(n);
  }

  const fwdInEdges = new Map(nodes.map((n) => [n.id, []]));
  for (const e of forwardEdges) {
    fwdInEdges.get(e.target).push(e);
  }

  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  for (const r of sortedRanks) {
    const row = layers.get(r);
    row.sort((a, b) => {
      const aIn = fwdInEdges.get(a.id) || [];
      const bIn = fwdInEdges.get(b.id) || [];
      const aAvg = aIn.length
        ? aIn.reduce((s, e) => {
            const p = nodeMap.get(e.source);
            const bias =
              e.type === "true_branch" ? -0.35 : e.type === "false_branch" ? 0.35 : e.type === "exception" ? 0.65 : 0;
            return s + (p?.col || 0) + bias;
          }, 0) / aIn.length
        : 0;
      const bAvg = bIn.length
        ? bIn.reduce((s, e) => {
            const p = nodeMap.get(e.source);
            const bias =
              e.type === "true_branch" ? -0.35 : e.type === "false_branch" ? 0.35 : e.type === "exception" ? 0.65 : 0;
            return s + (p?.col || 0) + bias;
          }, 0) / bIn.length
        : 0;
      if (aAvg !== bAvg) return aAvg - bAvg;
      return a.id.localeCompare(b.id);
    });
    row.forEach((n, idx) => {
      n.col = idx - (row.length - 1) / 2;
    });
  }

  const H_SPACING = 264;
  const V_SPACING = 114;
  const PADDING_X = 160;
  const PADDING_Y = 76;

  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = 0;

  for (const r of sortedRanks) {
    const row = layers.get(r);
    for (const n of row) {
      n.x = n.col * H_SPACING;
      n.y = PADDING_Y + r * V_SPACING;
      minX = Math.min(minX, n.x - n.width / 2);
      maxX = Math.max(maxX, n.x + n.width / 2);
      maxY = Math.max(maxY, n.y + n.height / 2);
    }
  }

  const shiftX = PADDING_X - (Number.isFinite(minX) ? minX : 0);
  for (const n of nodes) {
    n.x += shiftX;
  }

  const totalWidth = Math.max(640, (Number.isFinite(maxX) ? maxX + shiftX + PADDING_X : 800));
  const totalHeight = Math.max(480, maxY + PADDING_Y);

  // Route edges cleanly
  let backIdx = 0;
  const routedEdges = rawEdges
    .filter((e) => nodeMap.has(e.source) && nodeMap.has(e.target))
    .map((e) => {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      const isBack = backEdgeIds.has(e.id) || t.y <= s.y;

      if (isBack) {
        backIdx += 1;
        const laneOffset = 152 + ((backIdx - 1) % 3) * 34;
        const xLeft = Math.min(s.x - s.width / 2, t.x - t.width / 2) - laneOffset;
        const sy = s.y;
        const ty = t.y;
        const sx = s.x - s.width / 2;
        const tx = t.x - t.width / 2;
        const path = `M ${sx} ${sy} C ${xLeft} ${sy}, ${xLeft} ${ty}, ${tx} ${ty}`;
        return {
          ...e,
          isBack: true,
          path,
          labelX: (sx + xLeft * 2) / 3 + 12,
          labelY: (sy + ty) / 2,
        };
      }

      const sx = s.x;
      const sy = s.y + s.height / 2;
      const tx = t.x;
      const ty = t.y - t.height / 2;
      const dy = Math.max(24, (ty - sy) * 0.5);
      const path = `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
      return {
        ...e,
        isBack: false,
        path,
        labelX: (sx + tx) / 2 + (sx === tx ? 0 : sx < tx ? 10 : -10),
        labelY: (sy + ty) / 2,
      };
    });

  return {
    nodes,
    edges: routedEdges,
    width: totalWidth,
    height: totalHeight,
  };
}

export function buildNodeTooltipHtml(node) {
  const typeLabel = String(node.type || "step").replace(/_/g, " ");
  let html = `<b>${escapeHtml(node.label)}</b><br><span style="color:#A9B8C2">Type:</span> ${escapeHtml(typeLabel)}`;
  if (node.file) {
    const lines =
      node.line_start != null
        ? node.line_end && node.line_end !== node.line_start
          ? `L${node.line_start}–${node.line_end}`
          : `L${node.line_start}`
        : "";
    html += `<br><span style="color:#A9B8C2">Source:</span> ${escapeHtml(node.file)}${lines ? ` (${escapeHtml(lines)})` : ""}`;
  }
  if (node.is_cross_module) {
    html += `<br><span style="color:#84B59A">Cross-module call</span>`;
  }
  if (node.inputs?.length) {
    html += `<br><span style="color:#A9B8C2">Inputs:</span> ${node.inputs.slice(0, 5).map(escapeHtml).join(", ")}`;
  }
  if (node.outputs?.length) {
    html += `<br><span style="color:#A9B8C2">Outputs:</span> ${node.outputs.slice(0, 5).map(escapeHtml).join(", ")}`;
  }
  return html;
}
