import { escapeHtml } from "./graphHelpers.js";

export const DATAFLOW_NODE_DIM = {
  width: 196,
  height: 58,
};

/**
 * Filter data-flow nodes by node type while contracting intermediate hidden nodes
 * so upstream-to-downstream data flow paths stay connected.
 */
export function filterDataflowGraph(rawNodes = [], rawEdges = [], { nodeType = "all" } = {}) {
  if (!rawNodes?.length) return { nodes: [], edges: [] };
  if (nodeType === "all") {
    return { nodes: rawNodes, edges: rawEdges };
  }

  const keepSet = new Set(
    rawNodes.filter((n) => n.type === nodeType).map((n) => n.id)
  );
  if (keepSet.size === 0) {
    return { nodes: [], edges: [] };
  }

  const outAdj = new Map();
  for (const e of rawEdges) {
    if (!outAdj.has(e.source)) outAdj.set(e.source, []);
    outAdj.get(e.source).push(e);
  }

  const contracted = [];
  const dedup = new Set();

  for (const srcId of keepSet) {
    const queue = [...(outAdj.get(srcId) || [])];
    const visitedHidden = new Set();

    while (queue.length > 0) {
      const edge = queue.shift();
      if (edge.target === srcId) continue;

      if (keepSet.has(edge.target)) {
        const key = `${srcId}->${edge.target}:${edge.type}`;
        if (!dedup.has(key) && contracted.length < 400) {
          dedup.add(key);
          contracted.push({
            id: `cfe_${contracted.length + 1}`,
            source: srcId,
            target: edge.target,
            type: edge.type,
            label: edge.label || "",
            file: edge.file,
            line: edge.line,
          });
        }
        continue;
      }

      if (visitedHidden.has(edge.target)) continue;
      visitedHidden.add(edge.target);
      for (const nxt of outAdj.get(edge.target) || []) {
        queue.push(nxt);
      }
    }
  }

  return {
    nodes: rawNodes.filter((n) => keepSet.has(n.id)),
    edges: contracted,
  };
}

/**
 * Compute full upstream origin nodes, downstream destination nodes, and
 * connected journey edge IDs for highlighting a selected node's data journey.
 */
export function computeDataJourney(nodes = [], edges = [], focusNodeId) {
  if (!focusNodeId || !nodes.some((n) => n.id === focusNodeId)) {
    return {
      upstreamIds: new Set(),
      downstreamIds: new Set(),
      journeyEdgeIds: new Set(),
    };
  }

  const fwd = new Map();
  const rev = new Map();
  for (const e of edges) {
    if (!fwd.has(e.source)) fwd.set(e.source, []);
    if (!rev.has(e.target)) rev.set(e.target, []);
    fwd.get(e.source).push(e);
    rev.get(e.target).push(e);
  }

  const upstreamIds = new Set();
  const journeyEdgeIds = new Set();
  const qUp = [focusNodeId];
  const seenUp = new Set([focusNodeId]);
  while (qUp.length > 0) {
    const cur = qUp.shift();
    for (const e of rev.get(cur) || []) {
      journeyEdgeIds.add(e.id);
      if (!seenUp.has(e.source)) {
        seenUp.add(e.source);
        upstreamIds.add(e.source);
        qUp.push(e.source);
      }
    }
  }

  const downstreamIds = new Set();
  const qDown = [focusNodeId];
  const seenDown = new Set([focusNodeId]);
  while (qDown.length > 0) {
    const cur = qDown.shift();
    for (const e of fwd.get(cur) || []) {
      journeyEdgeIds.add(e.id);
      if (!seenDown.has(e.target)) {
        seenDown.add(e.target);
        downstreamIds.add(e.target);
        qDown.push(e.target);
      }
    }
  }

  return { upstreamIds, downstreamIds, journeyEdgeIds };
}

/**
 * Left-to-right hierarchical DAG layout for data-flow pipelines.
 */
export function layoutDataflowGraph(rawNodes = [], rawEdges = []) {
  if (!rawNodes?.length) {
    return { nodes: [], edges: [], width: 720, height: 460 };
  }

  const nodeMap = new Map();
  const nodes = rawNodes.map((n) => {
    const item = {
      ...n,
      width: DATAFLOW_NODE_DIM.width,
      height: DATAFLOW_NODE_DIM.height,
      rank: 0,
      row: 0,
      x: 0,
      y: 0,
    };
    nodeMap.set(n.id, item);
    return item;
  });

  const adj = new Map();
  for (const e of rawEdges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source).push(e);
  }

  // Cycle-safe DFS to ignore back-edges during rank assignment
  const state = new Map();
  const backEdgeIds = new Set();
  function dfs(nid) {
    state.set(nid, 1);
    for (const e of adj.get(nid) || []) {
      const st = state.get(e.target) || 0;
      if (st === 1) backEdgeIds.add(e.id);
      else if (st === 0) dfs(e.target);
    }
    state.set(nid, 2);
  }
  for (const n of nodes) {
    if (!state.has(n.id)) dfs(n.id);
  }

  const forwardEdges = rawEdges.filter(
    (e) => nodeMap.has(e.source) && nodeMap.has(e.target) && !backEdgeIds.has(e.id)
  );
  const inDegree = new Map(nodes.map((n) => [n.id, 0]));
  const fwdOut = new Map(nodes.map((n) => [n.id, []]));
  const fwdIn = new Map(nodes.map((n) => [n.id, []]));

  for (const e of forwardEdges) {
    fwdOut.get(e.source).push(e.target);
    fwdIn.get(e.target).push(e.source);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }

  const queue = nodes.filter((n) => (inDegree.get(n.id) || 0) === 0).map((n) => n.id);
  while (queue.length > 0) {
    const uid = queue.shift();
    const u = nodeMap.get(uid);
    for (const vid of fwdOut.get(uid) || []) {
      const v = nodeMap.get(vid);
      if (v.rank <= u.rank) v.rank = u.rank + 1;
      inDegree.set(vid, inDegree.get(vid) - 1);
      if (inDegree.get(vid) === 0) queue.push(vid);
    }
  }

  const layers = new Map();
  for (const n of nodes) {
    if (!layers.has(n.rank)) layers.set(n.rank, []);
    layers.get(n.rank).push(n);
  }

  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  for (const r of sortedRanks) {
    const col = layers.get(r);
    col.sort((a, b) => {
      const aParents = fwdIn.get(a.id) || [];
      const bParents = fwdIn.get(b.id) || [];
      const aAvg = aParents.length
        ? aParents.reduce((s, pid) => s + (nodeMap.get(pid)?.row || 0), 0) / aParents.length
        : a.line_start || 0;
      const bAvg = bParents.length
        ? bParents.reduce((s, pid) => s + (nodeMap.get(pid)?.row || 0), 0) / bParents.length
        : b.line_start || 0;
      if (aAvg !== bAvg) return aAvg - bAvg;
      return (a.line_start || 0) - (b.line_start || 0);
    });
    col.forEach((n, idx) => {
      n.row = idx - (col.length - 1) / 2;
    });
  }

  const H_STEP = 276;
  const V_STEP = 96;
  const PAD_X = 140;
  const PAD_Y = 80;

  let minY = Infinity;
  let maxX = 0;
  let maxY = -Infinity;

  for (const r of sortedRanks) {
    for (const n of layers.get(r)) {
      n.x = PAD_X + r * H_STEP;
      n.y = n.row * V_STEP;
      minY = Math.min(minY, n.y - n.height / 2);
      maxY = Math.max(maxY, n.y + n.height / 2);
      maxX = Math.max(maxX, n.x + n.width / 2);
    }
  }

  const shiftY = PAD_Y - (Number.isFinite(minY) ? minY : 0);
  for (const n of nodes) {
    n.y += shiftY;
  }

  const edges = rawEdges
    .filter((e) => nodeMap.has(e.source) && nodeMap.has(e.target))
    .map((e) => {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      const isBack = backEdgeIds.has(e.id) || t.x <= s.x;
      if (isBack) {
        const sx = s.x;
        const sy = s.y - s.height / 2;
        const tx = t.x;
        const ty = t.y - t.height / 2;
        const topY = Math.min(sy, ty) - 48;
        return {
          ...e,
          isBack: true,
          path: `M ${sx} ${sy} C ${sx} ${topY}, ${tx} ${topY}, ${tx} ${ty}`,
          labelX: (sx + tx) / 2,
          labelY: topY + 12,
        };
      }
      const sx = s.x + s.width / 2;
      const sy = s.y;
      const tx = t.x - t.width / 2;
      const ty = t.y;
      const dx = Math.max(36, (tx - sx) * 0.48);
      return {
        ...e,
        isBack: false,
        path: `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`,
        labelX: (sx + tx) / 2,
        labelY: (sy + ty) / 2 - 6,
      };
    });

  return {
    nodes,
    edges,
    width: Math.max(700, maxX + PAD_X),
    height: Math.max(460, (Number.isFinite(maxY) ? maxY + shiftY + PAD_Y : 460)),
  };
}

export function buildDataflowTooltipHtml(node) {
  const typeText = escapeHtml(String(node.type || "variable").replace(/_/g, " "));
  let html = `<b>${escapeHtml(node.label)}</b><br><span style="color:#A9B8C2">Type:</span> ${typeText}`;
  if (node.version > 1) {
    html += ` <span style="color:#C9B28A">(reassignment v${Number(node.version)})</span>`;
  }
  if (node.operation) {
    html += `<br><span style="color:#A9B8C2">Operation:</span> <code>${escapeHtml(node.operation)}</code>`;
  }
  if (node.file) {
    const loc =
      node.line_start != null
        ? `${node.file}:L${node.line_start}${node.col_start != null ? `:${node.col_start}` : ""}`
        : node.file;
    html += `<br><span style="color:#A9B8C2">Location:</span> ${escapeHtml(loc)}`;
  }
  return html;
}
