import * as d3 from "d3";

export const COLORS = {
  // Unified restrained palette on #0B0F14 (matching Data Flow colour philosophy)
  file: "#7B9EB8",       // slate blue
  directory: "#94A7B8",  // cool slate
  module_group: "#6EA8C7", // restrained blue
  class: "#4FB3B0",      // muted teal
  function: "#6EA8C7",   // restrained blue
  method: "#7B9EB8",     // slate blue
  variable: "#7B9EB8",   // slate blue
  package: "#D99B66",    // warm muted orange
  entry: "#C9B28A",      // muted amber
  focus: "#4FB3B0",      // muted teal

  // Architectural layer hierarchy (coherent muted palette)
  API: "#4FB3B0",              // muted teal (external boundary)
  "Business Logic": "#6EA8C7", // restrained blue (core logic)
  Data: "#C9B28A",             // muted amber (persistence/data)
  UI: "#7B9EB8",               // slate blue (presentation)
  Core: "#A9B8C2",             // clean light slate (shared core)
  Utility: "#8295A2",          // muted slate (helpers)
  Config: "#8B949E",           // neutral slate (configuration)
  Tests: "#D99B66",            // warm muted orange (test suites)

  // Edge colors (balanced for #0B0F14 canvas readability)
  imports: "#5D7A8C",
  depends_on: "#5D7A8C",
  defines: "#3A4E5E",
  inherits: "#4FB3B0",
  calls: "#A9B8C2",
};

/**
 * Centralized semantic color tokens for Data Flow nodes & edges.
 * - Parameters: muted teal
 * - Variables: slate blue
 * - Transformations: blue
 * - Functions: muted amber
 * - Returns: warm muted orange
 */
export const DATAFLOW_PALETTE = {
  parameter: {
    fill: "rgba(46, 160, 158, 0.16)",
    stroke: "#4FB3B0",
    edge: "#4FB3B0",
    tag: "PARAM",
    label: "Parameter",
  },
  variable: {
    fill: "rgba(21, 38, 54, 0.92)",
    stroke: "#7B9EB8",
    edge: "#7B9EB8",
    tag: "VAR",
    label: "Variable",
  },
  transform: {
    fill: "rgba(15, 38, 56, 0.94)",
    stroke: "#6EA8C7",
    edge: "#6EA8C7",
    tag: "TRANSFORM",
    label: "Transformation",
  },
  function: {
    fill: "rgba(38, 36, 28, 0.90)",
    stroke: "#C9B28A",
    edge: "#C9B28A",
    tag: "FUNC",
    label: "Function",
  },
  return: {
    fill: "rgba(44, 34, 24, 0.92)",
    stroke: "#D99B66",
    edge: "#D99B66",
    tag: "RETURN",
    label: "Return",
  },
};

export function createForceSimulation(nodes, edges, { width, height }) {
  return d3
    .forceSimulation(nodes)
    .force(
      "link",
      d3
        .forceLink(edges)
        .id((d) => d.id)
        .distance(98)
    )
    .force("charge", d3.forceManyBody().strength(-240))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("collision", d3.forceCollide().radius(32));
}

export function addZoom(svg, g) {
  const zoom = d3
    .zoom()
    .scaleExtent([0.15, 6])
    .on("zoom", (event) => {
      g.attr("transform", event.transform);
    });

  svg.call(zoom);
  return zoom;
}

export function fitGraphToView(svg, g, zoom, width, height, padding = 58) {
  const node = g.node();
  if (!node) return;
  const bounds = node.getBBox();
  if (!bounds.width || !bounds.height) {
    svg.transition().duration(320).call(zoom.transform, d3.zoomIdentity);
    return;
  }
  const pad =
    typeof padding === "number"
      ? { top: padding, right: padding, bottom: padding, left: padding }
      : {
          top: padding?.top ?? 58,
          right: padding?.right ?? 58,
          bottom: padding?.bottom ?? 58,
          left: padding?.left ?? 58,
        };
  const availW = Math.max(80, width - pad.left - pad.right);
  const availH = Math.max(80, height - pad.top - pad.bottom);
  const scale = Math.min(
    1.8,
    Math.max(
      0.25,
      Math.min(availW / bounds.width, availH / bounds.height)
    )
  );
  const centerX = pad.left + availW / 2;
  const centerY = pad.top + availH / 2;
  const tx = centerX - scale * (bounds.x + bounds.width / 2);
  const ty = centerY - scale * (bounds.y + bounds.height / 2);
  svg
    .transition()
    .duration(380)
    .call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
}

export function createTooltip() {
  d3.select(".minusone-tooltip").remove();
  const host = (typeof document !== "undefined" && document.fullscreenElement) || document.body;

  return d3
    .select(host)
    .append("div")
    .attr("class", "minusone-tooltip")
    .style("position", "fixed")
    .style("pointer-events", "none")
    .style("background", "rgba(12, 30, 42, 0.96)")
    .style("border", "1px solid #344956")
    .style("border-radius", "10px")
    .style("padding", "10px 13px")
    .style("font-family", "Inter, -apple-system, BlinkMacSystemFont, sans-serif")
    .style("font-size", "12px")
    .style("line-height", "1.5")
    .style("color", "#FFF3E5")
    .style("box-shadow", "0 14px 32px rgba(2, 8, 14, 0.55)")
    .style("opacity", 0)
    .style("transform", "translateY(4px)")
    .style("transition", "opacity 0.14s ease, transform 0.14s ease")
    .style("will-change", "opacity, transform")
    .style("z-index", 9999)
    .style("max-width", "290px")
    .attr("role", "tooltip");
}

export function escapeHtml(value) {
  const replacements = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (character) => replacements[character]);
}

export function moveTooltip(tooltip, event) {
  tooltip
    .style("left", Math.min(window.innerWidth - 300, event.clientX + 14) + "px")
    .style("top", Math.max(12, event.clientY - 12) + "px");
}

export function showTooltip(tooltip, event, html) {
  const host = (typeof document !== "undefined" && document.fullscreenElement) || document.body;
  const node = tooltip.node();
  if (node && host && node.parentNode !== host) {
    host.appendChild(node);
  }
  tooltip
    .html(html)
    .style("opacity", 1)
    .style("transform", "translateY(0)");
  moveTooltip(tooltip, event);
}

export function hideTooltip(tooltip) {
  tooltip.style("opacity", 0).style("transform", "translateY(4px)");
}

export function addDrag(simulation) {
  return d3
    .drag()
    .on("start", (event, d) => {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    })
    .on("drag", (event, d) => {
      d.fx = event.x;
      d.fy = event.y;
    })
    .on("end", (event, d) => {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    });
}

export function createLegend(svg, items, { x = 20, y = 20 }) {
  const legend = svg
    .append("g")
    .attr("class", "legend")
    .attr("transform", `translate(${x}, ${y})`);

  const width = 172;
  const height = items.length * 24 + 18;

  legend
    .append("rect")
    .attr("x", -10)
    .attr("y", -14)
    .attr("width", width)
    .attr("height", height)
    .attr("rx", 10)
    .attr("fill", "rgba(12, 30, 42, 0.88)")
    .attr("stroke", "#344956")
    .attr("stroke-width", 1);

  items.forEach((item, i) => {
    const row = legend.append("g").attr("transform", `translate(2, ${i * 24 + 2})`);

    row
      .append("circle")
      .attr("r", 5)
      .attr("cx", 5)
      .attr("cy", 0)
      .attr("fill", item.color)
      .attr("stroke", "#344956")
      .attr("stroke-width", 1);

    row
      .append("text")
      .attr("x", 18)
      .attr("y", 4)
      .attr("fill", "#FFF3E5")
      .attr("fill-opacity", 0.9)
      .attr("font-family", "Inter, sans-serif")
      .attr("font-size", "11.5px")
      .attr("font-weight", "500")
      .text(item.label);
  });

  return legend;
}

export function nodeRadius(d) {
  const base = 9;
  if (d.type === "directory") return Math.min(24, base + Math.max(0, Number(d.metadata?.file_count) || 0) * 0.55);
  if (d.type === "package") return base + 1;
  return base;
}
