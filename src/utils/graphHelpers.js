import * as d3 from "d3";

export const COLORS = {
  // Desaturated palette on Carbon (#0B0F14)
  file: "#60A5FA",
  directory: "#60A5FA",
  class: "#A78BFA",
  function: "rgba(45, 212, 191, 0.7)",
  variable: "#71717A",
  package: "#8B949E",
  entry: "#F59E0B",

  // Architectural layer colors
  API: "#60A5FA",
  "Business Logic": "#2EA09E",
  Data: "#F59E0B",
  Utility: "#71717A",
  Config: "#A78BFA",
  Tests: "#8B949E",
  UI: "#58A6FF",
  Core: "#E6EDF3",

  // Edge colors
  imports: "#71717A",
  depends_on: "#71717A",
  defines: "#232D3A",
  inherits: "#A78BFA",
  calls: "#58A6FF",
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

  return d3
    .select("body")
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
