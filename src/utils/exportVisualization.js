import { escapeHtml } from "./graphHelpers.js";

const MAX_PNG_DIM = 4096;
const MAX_PNG_PIXELS = 16_777_216;
const TRANSIENT_SVG_CLASSES = [
  "mo-graph-node-enter",
  "mo-edge-draw",
  "mo-node-pulse",
  "mo-edge-flow",
];

/**
 * Produce a safe filesystem slug from arbitrary repository/symbol labels.
 */
export function sanitizeFilenamePart(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Build a deterministic, safe Minus One export filename.
 */
export function buildExportFilename(vizSlug, detailName, ext) {
  const base = sanitizeFilenamePart(vizSlug) || "visualization";
  const detail = sanitizeFilenamePart(detailName);
  const safeExt = sanitizeFilenamePart(ext) || "svg";
  return detail ? `minus-one-${base}-${detail}.${safeExt}` : `minus-one-${base}.${safeExt}`;
}

/**
 * Safely serialize JSON for embedding inside an HTML <script> tag.
 */
export function safeJsonForHtml(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function sanitizeSvgTree(root) {
  const forbiddenTags = new Set(["script", "foreignobject", "iframe", "object", "embed"]);
  const queue = [root];
  while (queue.length > 0) {
    const el = queue.shift();
    if (!el || el.nodeType !== 1) continue;

    const tag = el.tagName?.toLowerCase();
    if (forbiddenTags.has(tag)) {
      el.remove();
      continue;
    }

    for (const attr of Array.from(el.attributes || [])) {
      const name = attr.name.toLowerCase();
      const val = String(attr.value || "").trim();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === "href" || name === "xlink:href") && !val.startsWith("#")) {
        el.removeAttribute(attr.name);
      }
    }

    for (const cls of TRANSIENT_SVG_CLASSES) {
      el.classList?.remove(cls);
    }

    queue.push(...Array.from(el.children || []));
  }
}

/**
 * Clone an existing live SVG element, reset pan/zoom transforms so the entire
 * diagram is framed without viewport clipping, sanitize it, and serialize to XML.
 */
export function prepareExportSvg(svgElement, { transparentBg = false, padding = 48 } = {}) {
  if (!svgElement) {
    throw new Error("No visualization SVG is currently available to export.");
  }

  // Locate primary diagram <g> (first non-legend <g> child of <svg>)
  const liveGroups = Array.from(svgElement.children || []).filter(
    (c) => c.tagName?.toLowerCase() === "g" && !c.classList?.contains("legend")
  );
  const mainLiveGroup = liveGroups[0] || null;

  let bbox = null;
  if (mainLiveGroup && typeof mainLiveGroup.getBBox === "function") {
    try {
      const b = mainLiveGroup.getBBox();
      if (b && b.width > 0 && b.height > 0) {
        bbox = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
    } catch {
      bbox = null;
    }
  }

  if (!bbox) {
    const vb = svgElement.viewBox?.baseVal;
    if (vb && vb.width > 0 && vb.height > 0) {
      bbox = { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
    } else {
      const w = Number(svgElement.getAttribute("width")) || svgElement.clientWidth || 960;
      const h = Number(svgElement.getAttribute("height")) || svgElement.clientHeight || 640;
      bbox = { x: 0, y: 0, width: w, height: h };
    }
  }

  const vx = Math.floor(bbox.x - padding);
  const vy = Math.floor(bbox.y - padding);
  const vw = Math.max(240, Math.ceil(bbox.width + padding * 2));
  const vh = Math.max(180, Math.ceil(bbox.height + padding * 2));

  const clone = svgElement.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`);
  clone.setAttribute("width", String(vw));
  clone.setAttribute("height", String(vh));
  clone.style.background = transparentBg ? "transparent" : "#071721";

  // Remove overlay legend when resetting to full-diagram coordinates (it uses viewport coords)
  for (const child of Array.from(clone.children || [])) {
    if (child.tagName?.toLowerCase() === "g" && child.classList?.contains("legend")) {
      child.remove();
    }
  }

  // Reset zoom/pan transform on cloned main group so full graph fits viewBox
  const clonedMain = Array.from(clone.children || []).find(
    (c) => c.tagName?.toLowerCase() === "g"
  );
  if (clonedMain) {
    clonedMain.removeAttribute("transform");
  }

  sanitizeSvgTree(clone);

  const doc = svgElement.ownerDocument || document;
  const styleEl = doc.createElementNS("http://www.w3.org/2000/svg", "style");
  styleEl.textContent = [
    'text { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    ".mo-code { font-family: JetBrains Mono, Cascadia Code, Consolas, monospace; }",
  ].join("\n");
  clone.insertBefore(styleEl, clone.firstChild);

  if (!transparentBg) {
    const bgRect = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("x", String(vx));
    bgRect.setAttribute("y", String(vy));
    bgRect.setAttribute("width", String(vw));
    bgRect.setAttribute("height", String(vh));
    bgRect.setAttribute("fill", "#071721");
    clone.insertBefore(bgRect, styleEl.nextSibling);
  }

  const serialized = new XMLSerializer().serializeToString(clone);
  return {
    svgString: `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`,
    innerSvgString: serialized,
    width: vw,
    height: vh,
  };
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Export the complete visualization as a standalone scalable SVG file.
 */
export function exportSvg(svgElement, filename) {
  const { svgString } = prepareExportSvg(svgElement, { transparentBg: false });
  const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(blob, filename);
}

/**
 * Export the complete visualization as a high-resolution PNG image.
 */
export async function exportPng(
  svgElement,
  filename,
  { transparentBg = false, scale = 2 } = {}
) {
  const { svgString, width, height } = prepareExportSvg(svgElement, { transparentBg });

  // Clamp raster size to stay fast and prevent browser canvas memory failure on huge graphs
  let targetW = Math.round(width * scale);
  let targetH = Math.round(height * scale);
  const maxDimScale = Math.min(1, MAX_PNG_DIM / Math.max(targetW, targetH));
  targetW = Math.max(1, Math.round(targetW * maxDimScale));
  targetH = Math.max(1, Math.round(targetH * maxDimScale));
  const pixelCount = targetW * targetH;
  if (pixelCount > MAX_PNG_PIXELS) {
    const ratio = Math.sqrt(MAX_PNG_PIXELS / pixelCount);
    targetW = Math.max(1, Math.round(targetW * ratio));
    targetH = Math.max(1, Math.round(targetH * ratio));
  }

  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Unable to rasterize SVG diagram into PNG."));
      image.src = svgUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable in this browser.");
    }

    if (!transparentBg) {
      ctx.fillStyle = "#071721";
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("PNG encoding failed."))),
        "image/png"
      );
    });
    triggerDownload(pngBlob, filename);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/**
 * Sanitize graph nodes and edges so no secrets, tokens, or raw source files leak into exports.
 */
export function sanitizeExportMetadata(nodes = [], edges = []) {
  const safeNodes = (nodes || []).slice(0, 2500).map((n) => {
    const m = n?.metadata || {};
    return {
      id: String(n.id || ""),
      label: String(n.label || n.name || n.id || ""),
      type: String(n.type || "node"),
      file: n.file || m.file || null,
      line_start: n.line_start ?? m.line ?? null,
      line_end: n.line_end ?? m.end_line ?? null,
      operation: n.operation || null,
      layer: m.layer || n.layer || null,
      connectivity: m.connectivity?.tier || null,
    };
  });

  const safeEdges = (edges || []).slice(0, 5000).map((e) => ({
    source: typeof e.source === "object" ? String(e.source.id || "") : String(e.source || ""),
    target: typeof e.target === "object" ? String(e.target.id || "") : String(e.target || ""),
    type: String(e.type || "link"),
    label: String(e.label || ""),
  }));

  return { nodes: safeNodes, edges: safeEdges };
}

/**
 * Build a fully self-contained, zero-dependency Interactive HTML document
 * preserving visual layout, node selection, search, and pan/zoom.
 */
export function buildInteractiveHtmlDocument({
  title,
  subtitle = "",
  visualizationType = "Visualization",
  svgMarkup,
  nodes = [],
  edges = [],
}) {
  const safePayload = safeJsonForHtml({
    title: String(title || "Minus One Visualization"),
    visualizationType: String(visualizationType || "Visualization"),
    exportedAt: new Date().toISOString(),
    ...sanitizeExportMetadata(nodes, edges),
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — Minus One Export</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; height: 100%; background: #071721; color: #FFF3E5;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      overflow: hidden;
    }
    .app { display: flex; flex-direction: column; height: 100%; }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; padding: 12px 20px; background: #0C1E2A; border-bottom: 1px solid #344956;
    }
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .badge {
      display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 8px;
      background: #344956; border: 1px solid #496373; font-size: 11px; font-weight: 600;
      color: #FFF3E5; white-space: nowrap;
    }
    .title { font-size: 15px; font-weight: 700; color: #FFF3E5; }
    .subtitle { font-size: 12px; color: #A9B8C2; margin-top: 2px; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    input.search {
      background: #071721; color: #FFF3E5; border: 1px solid #344956; border-radius: 8px;
      padding: 6px 10px; font-size: 12px; width: 200px; outline: none;
    }
    input.search:focus { border-color: #6EA8C7; }
    button.btn {
      background: #071721; color: #A9B8C2; border: 1px solid #344956; border-radius: 8px;
      padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    button.btn:hover { background: #263744; color: #FFF3E5; }
    .workspace { display: flex; flex: 1; min-height: 0; position: relative; }
    .canvas-wrap {
      flex: 1; min-width: 0; position: relative; overflow: hidden; cursor: grab;
      background: radial-gradient(circle at 50% 45%, rgba(38, 55, 68, 0.2) 0%, #071721 85%);
    }
    .canvas-wrap:active { cursor: grabbing; }
    .canvas-wrap svg { width: 100%; height: 100%; display: block; user-select: none; }
    .inspector {
      width: 320px; max-width: 90vw; background: #0C1E2A; border-left: 1px solid #344956;
      padding: 16px; overflow-y: auto; display: none; flex-direction: column; gap: 14px;
    }
    .inspector.open { display: flex; }
    .sec-label { font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #8295A2; margin-bottom: 4px; }
    .box { background: #071721; border: 1px solid #344956; border-radius: 8px; padding: 9px 11px; font-size: 12px; word-break: break-word; color: #A9B8C2; }
    .conn-btn {
      width: 100%; text-align: left; background: #071721; border: 1px solid #344956;
      color: #FFF3E5; border-radius: 8px; padding: 7px 10px; font-size: 11.5px; cursor: pointer;
      margin-bottom: 5px; display: flex; justify-content: space-between; gap: 8px;
    }
    .conn-btn:hover { background: #263744; }
    .hint {
      position: absolute; left: 16px; bottom: 14px; background: rgba(12, 30, 42, 0.88);
      border: 1px solid #344956; border-radius: 8px; padding: 6px 10px; font-size: 11px; color: #8295A2;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div class="brand">
        <span class="badge">Minus One · ${escapeHtml(visualizationType)}</span>
        <div>
          <div class="title">${escapeHtml(title)}</div>
          ${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ""}
        </div>
      </div>
      <div class="toolbar">
        <input id="mo-search" class="search" type="text" placeholder="Filter or highlight nodes…" />
        <button id="mo-zoom-in" class="btn" type="button">+</button>
        <button id="mo-zoom-out" class="btn" type="button">−</button>
        <button id="mo-reset" class="btn" type="button">Reset View</button>
      </div>
    </header>
    <div class="workspace">
      <div id="mo-canvas" class="canvas-wrap">
        ${svgMarkup}
        <div class="hint">Scroll to zoom · Drag to pan · Click node to inspect connections</div>
      </div>
      <aside id="mo-inspector" class="inspector" aria-label="Node inspector"></aside>
    </div>
  </div>
  <script id="mo-export-data" type="application/json">${safePayload}</script>
  <script>
    (function () {
      var dataEl = document.getElementById("mo-export-data");
      var payload = JSON.parse(dataEl.textContent || "{}");
      var nodes = payload.nodes || [];
      var edges = payload.edges || [];
      var nodeMap = new Map(nodes.map(function (n) { return [n.id, n]; }));

      var canvas = document.getElementById("mo-canvas");
      var svg = canvas.querySelector("svg");
      var inspector = document.getElementById("mo-inspector");
      var searchInput = document.getElementById("mo-search");

      if (!svg) return;
      var rootG = Array.from(svg.children).find(function (el) { return el.tagName && el.tagName.toLowerCase() === "g"; });
      if (!rootG) return;

      // Wrap rootG inside a pan/zoom viewport group so original coordinates remain intact
      var zoomG = document.createElementNS("http://www.w3.org/2000/svg", "g");
      svg.insertBefore(zoomG, rootG);
      zoomG.appendChild(rootG);

      var tx = 0, ty = 0, scale = 1, dragging = false, startX = 0, startY = 0, moved = false;
      function applyTransform() {
        zoomG.setAttribute("transform", "translate(" + tx + "," + ty + ") scale(" + scale + ")");
      }

      canvas.addEventListener("wheel", function (e) {
        e.preventDefault();
        var factor = e.deltaY < 0 ? 1.12 : 0.89;
        var next = Math.max(0.2, Math.min(6, scale * factor));
        var rect = svg.getBoundingClientRect();
        var vb = svg.viewBox.baseVal;
        if (vb && vb.width && rect.width) {
          var cx = vb.x + ((e.clientX - rect.left) / rect.width) * vb.width;
          var cy = vb.y + ((e.clientY - rect.top) / rect.height) * vb.height;
          tx = cx - (cx - tx) * (next / scale);
          ty = cy - (cy - ty) * (next / scale);
        }
        scale = next;
        applyTransform();
      }, { passive: false });

      canvas.addEventListener("mousedown", function (e) {
        dragging = true; moved = false; startX = e.clientX; startY = e.clientY;
      });
      window.addEventListener("mousemove", function (e) {
        if (!dragging) return;
        var dx = e.clientX - startX;
        var dy = e.clientY - startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
        startX = e.clientX; startY = e.clientY;
        var rect = svg.getBoundingClientRect();
        var vb = svg.viewBox.baseVal;
        var ratio = (vb && vb.width && rect.width) ? (vb.width / rect.width) : 1;
        tx += dx * ratio;
        ty += dy * ratio;
        applyTransform();
      });
      window.addEventListener("mouseup", function () { dragging = false; });

      document.getElementById("mo-zoom-in").addEventListener("click", function () {
        scale = Math.min(6, scale * 1.25); applyTransform();
      });
      document.getElementById("mo-zoom-out").addEventListener("click", function () {
        scale = Math.max(0.2, scale * 0.8); applyTransform();
      });
      document.getElementById("mo-reset").addEventListener("click", function () {
        tx = 0; ty = 0; scale = 1; applyTransform(); selectNode(null);
      });

      function esc(s) {
        return String(s == null ? "" : s)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }

      var svgNodeEls = Array.from(svg.querySelectorAll("[data-export-node-id]"));
      var svgEdgeEls = Array.from(svg.querySelectorAll("[data-export-source]"));

      function selectNode(nodeId) {
        if (!nodeId || !nodeMap.has(nodeId)) {
          inspector.classList.remove("open");
          inspector.innerHTML = "";
          svgNodeEls.forEach(function (el) { el.style.opacity = "1"; });
          svgEdgeEls.forEach(function (el) { el.style.opacity = ""; });
          return;
        }
        var node = nodeMap.get(nodeId);
        var incoming = edges.filter(function (e) { return e.target === nodeId; });
        var outgoing = edges.filter(function (e) { return e.source === nodeId; });
        var connected = new Set([nodeId]);
        incoming.forEach(function (e) { connected.add(e.source); });
        outgoing.forEach(function (e) { connected.add(e.target); });

        svgNodeEls.forEach(function (el) {
          var id = el.getAttribute("data-export-node-id");
          el.style.opacity = connected.has(id) ? "1" : "0.22";
        });
        svgEdgeEls.forEach(function (el) {
          var s = el.getAttribute("data-export-source");
          var t = el.getAttribute("data-export-target");
          el.style.opacity = (s === nodeId || t === nodeId) ? "1" : "0.1";
        });

        var loc = node.file ? (node.file + (node.line_start ? " (L" + node.line_start + (node.line_end && node.line_end !== node.line_start ? "-" + node.line_end : "") + ")" : "")) : "";
        var html = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<span class="badge">' + esc(node.type) + '</span>' +
          '<button id="mo-close-insp" class="btn" type="button">Close</button></div>' +
          '<div style="font-size:15px;font-weight:700;color:#FFF3E5">' + esc(node.label) + '</div>' +
          '<div><div class="sec-label">Identifier</div><div class="box">' + esc(node.id) + '</div></div>';
        if (loc) html += '<div><div class="sec-label">Source Location</div><div class="box">' + esc(loc) + '</div></div>';
        if (node.operation) html += '<div><div class="sec-label">Operation</div><div class="box">' + esc(node.operation) + '</div></div>';
        if (node.connectivity) html += '<div><div class="sec-label">Connectivity</div><div class="box">' + esc(node.connectivity) + '</div></div>';

        if (incoming.length) {
          html += '<div><div class="sec-label">Incoming (' + incoming.length + ')</div>';
          incoming.slice(0, 20).forEach(function (e) {
            var src = nodeMap.get(e.source);
            html += '<button class="conn-btn" data-jump="' + esc(e.source) + '"><span>' + esc(src ? src.label : e.source) + '</span><span style="color:#8295A2">' + esc(e.type) + '</span></button>';
          });
          html += '</div>';
        }
        if (outgoing.length) {
          html += '<div><div class="sec-label">Outgoing (' + outgoing.length + ')</div>';
          outgoing.slice(0, 20).forEach(function (e) {
            var tgt = nodeMap.get(e.target);
            html += '<button class="conn-btn" data-jump="' + esc(e.target) + '"><span>' + esc(tgt ? tgt.label : e.target) + '</span><span style="color:#8295A2">' + esc(e.type) + '</span></button>';
          });
          html += '</div>';
        }

        inspector.innerHTML = html;
        inspector.classList.add("open");
        document.getElementById("mo-close-insp").addEventListener("click", function () { selectNode(null); });
        Array.from(inspector.querySelectorAll("[data-jump]")).forEach(function (btn) {
          btn.addEventListener("click", function () { selectNode(btn.getAttribute("data-jump")); });
        });
      }

      svgNodeEls.forEach(function (el) {
        el.style.cursor = "pointer";
        el.addEventListener("click", function (e) {
          if (moved) return;
          e.stopPropagation();
          selectNode(el.getAttribute("data-export-node-id"));
        });
      });

      searchInput.addEventListener("input", function () {
        var q = searchInput.value.trim().toLowerCase();
        if (!q) {
          svgNodeEls.forEach(function (el) { el.style.opacity = "1"; });
          return;
        }
        var matchIds = new Set(nodes.filter(function (n) {
          return n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || (n.file || "").toLowerCase().includes(q);
        }).map(function (n) { return n.id; }));
        svgNodeEls.forEach(function (el) {
          var id = el.getAttribute("data-export-node-id");
          el.style.opacity = matchIds.has(id) ? "1" : "0.2";
        });
      });
    })();
  </script>
</body>
</html>`;
}

/**
 * Export the complete visualization as a standalone Interactive HTML file.
 */
export function exportInteractiveHtml(svgElement, metadata, filename) {
  const { innerSvgString } = prepareExportSvg(svgElement, { transparentBg: false });
  const html = buildInteractiveHtmlDocument({
    title: metadata?.title || "Minus One Visualization",
    subtitle: metadata?.subtitle || "",
    visualizationType: metadata?.visualizationType || "Graph",
    svgMarkup: innerSvgString,
    nodes: metadata?.nodes || [],
    edges: metadata?.edges || [],
  });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  triggerDownload(blob, filename);
}
