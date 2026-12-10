import React, { useEffect, useRef } from "react";
import * as d3 from "d3";
import {
  COLORS,
  createForceSimulation,
  addZoom,
  createTooltip,
  showTooltip,
  hideTooltip,
  addDrag,
  createLegend,
  nodeRadius,
  escapeHtml,
} from "../utils/graphHelpers";

export default function ArchitectureMap({ graph, onNodeSelect }) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || !graph?.nodes?.length) return;

    const container = containerRef.current;

    function draw(width, height) {
      d3.select(container).selectAll("*").remove();
      if (width < 10 || height < 10) return;

      const svg = d3
        .select(container)
        .append("svg")
        .attr("width", width)
        .attr("height", height)
        .style("background", "#0a0e17")
        .style("display", "block");

      const g = svg.append("g");
      addZoom(svg, g);

      const tooltip = createTooltip();
      const nodes = graph.nodes.map((n) => ({ ...n, metadata: { ...n.metadata } }));
      const edges = graph.edges.map((e) => ({ ...e }));

      const simulation = createForceSimulation(nodes, edges, { width, height });

      // Arrow marker
      svg.append("defs").append("marker")
        .attr("id", "arch-arrow")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 20).attr("refY", 0)
        .attr("markerWidth", 6).attr("markerHeight", 6)
        .attr("orient", "auto")
        .append("path").attr("d", "M0,-5L10,0L0,5").attr("fill", "#475569");

      const link = g.append("g").selectAll("line").data(edges).join("line")
        .attr("stroke", COLORS.depends_on)
        .attr("stroke-opacity", 0.5)
        .attr("stroke-width", 1.5)
        .attr("marker-end", "url(#arch-arrow)");

      const node = g.append("g").selectAll("g").data(nodes).join("g")
        .style("cursor", "pointer")
        .call(addDrag(simulation));

      node.each(function (d) {
        const el = d3.select(this);
        const color = COLORS[d.metadata?.layer] || COLORS.Core;
        const r = nodeRadius(d);
        if (d.metadata?.has_entry_point) {
          el.append("polygon")
            .attr("points", `0,${-r} ${r},0 0,${r} ${-r},0`)
            .attr("fill", color).attr("fill-opacity", 0.8)
            .attr("stroke", color).attr("stroke-width", 2);
        } else {
          el.append("circle")
            .attr("r", r).attr("fill", color)
            .attr("fill-opacity", 0.7).attr("stroke", color).attr("stroke-width", 1.5);
        }
      });

      node.append("text")
        .text((d) => d.label)
        .attr("dy", (d) => nodeRadius(d) + 14)
        .attr("text-anchor", "middle")
        .attr("fill", "#94a3b8").attr("font-size", "11px")
        .style("pointer-events", "none");

      node
        .on("mouseover", (event, d) => {
          const layer = escapeHtml(d.metadata?.layer || "Core");
          const files = Math.max(0, Number(d.metadata?.file_count) || 0);
          showTooltip(tooltip, event,
            `<b>${escapeHtml(d.label)}</b><br>Layer: ${layer}<br>Files: ${files}${d.metadata?.has_entry_point ? "<br><b>Entry Point</b>" : ""}`
          );
        })
        .on("click", (_event, d) => { if (onNodeSelect) onNodeSelect(d); })
        .on("mousemove", (event) => {
          tooltip.style("left", event.clientX + 12 + "px").style("top", event.clientY - 10 + "px");
        })
        .on("mouseout", () => hideTooltip(tooltip));

      simulation.on("tick", () => {
        link.attr("x1", (d) => d.source.x).attr("y1", (d) => d.source.y)
            .attr("x2", (d) => d.target.x).attr("y2", (d) => d.target.y);
        node.attr("transform", (d) => `translate(${d.x},${d.y})`);
      });

      const layers = [...new Set(nodes.map((n) => n.metadata?.layer).filter(Boolean))];
      createLegend(svg, layers.map((l) => ({ label: l, color: COLORS[l] || COLORS.Core })), { x: 20, y: 20 });

      return () => { simulation.stop(); tooltip.remove(); };
    }

    // Use ResizeObserver so we always get real pixel dimensions
    let cleanup;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (cleanup) cleanup();
      cleanup = draw(width, height);
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      if (cleanup) cleanup();
    };
  }, [graph, onNodeSelect]);

  if (!graph?.nodes?.length) {
    return (
      <div style={{ display:"flex", alignItems:"center", justifyContent:"center", height:"100%", color:"#64748b" }}>
        No module structure detected
      </div>
    );
  }

  return <div ref={containerRef} style={{ width:"100%", height:"100%" }} />;
}
