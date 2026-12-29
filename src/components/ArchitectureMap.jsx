import React, { useEffect, useRef, useState } from "react";
import * as d3 from "d3";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw } from "lucide-react";
import {
  COLORS,
  createForceSimulation,
  addZoom,
  fitGraphToView,
  createTooltip,
  showTooltip,
  moveTooltip,
  hideTooltip,
  addDrag,
  createLegend,
  nodeRadius,
  escapeHtml,
} from "../utils/graphHelpers";
import ExportMenu from "./ExportMenu";

export default function ArchitectureMap({
  graph,
  selectedNodeId,
  focusRequest,
  onNodeSelect,
  onNodeOpenSource,
}) {
  const containerRef = useRef(null);
  const controlsRef = useRef(null);
  const [zoomPct, setZoomPct] = useState(100);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const onNodeSelectRef = useRef(onNodeSelect);
  const onNodeOpenSourceRef = useRef(onNodeOpenSource);
  const selectionUpdaterRef = useRef(null);

  useEffect(() => {
    onNodeSelectRef.current = onNodeSelect;
  }, [onNodeSelect]);

  useEffect(() => {
    onNodeOpenSourceRef.current = onNodeOpenSource;
  }, [onNodeOpenSource]);

  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId;
    selectionUpdaterRef.current?.(selectedNodeId);
  }, [selectedNodeId]);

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
        .style("background", "transparent")
        .style("display", "block");

      const g = svg.append("g");
      const zoom = addZoom(svg, g);
      zoom.on("zoom.pct", (event) => setZoomPct(Math.round(event.transform.k * 100)));
      const tooltip = createTooltip();

      const nodes = graph.nodes.map((n) => ({ ...n, metadata: { ...n.metadata } }));
      const edges = graph.edges.map((e) => ({ ...e }));

      const simulation = createForceSimulation(nodes, edges, { width, height });

      svg
        .append("defs")
        .append("marker")
        .attr("id", "arch-arrow")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 20)
        .attr("refY", 0)
        .attr("markerWidth", 5.5)
        .attr("markerHeight", 5.5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-4L9,0L0,4")
        .attr("fill", "#8B949E")
        .attr("fill-opacity", 0.78);

      const animateEdges = edges.length <= 180;
      const animateNodes = nodes.length <= 150;

      const link = g
        .append("g")
        .selectAll("line")
        .data(edges)
        .join("line")
        .attr("data-export-source", (d) => (typeof d.source === "object" ? d.source.id : d.source))
        .attr("data-export-target", (d) => (typeof d.target === "object" ? d.target.id : d.target))
        .attr("stroke", COLORS.depends_on)
        .attr("stroke-opacity", 0.58)
        .attr("stroke-width", 1.5)
        .attr("marker-end", "url(#arch-arrow)");

      if (animateEdges) {
        link
          .attr("class", "mo-edge-draw")
          .style("animation-delay", (_d, i) => `${Math.min(i * 6, 240)}ms`);
      }

      const node = g
        .append("g")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("data-export-node-id", (d) => d.id)
        .style("cursor", "pointer")
        .call(addDrag(simulation));

      const isImportant = (d, selId = selectedNodeIdRef.current) =>
        d.id === selId || !!d.metadata?.has_entry_point;

      node.each(function (d, i) {
        const el = d3.select(this).append("g");
        if (animateNodes) {
          el.attr("class", "mo-graph-node-enter")
            .style("animation-delay", `${Math.min(i * 12, 300)}ms`);
        }

        const color = COLORS[d.metadata?.layer] || COLORS.Core;
        const r = nodeRadius(d);
        const important = isImportant(d);

        el.append("circle")
          .attr("class", `mo-arch-halo ${animateNodes && important ? "mo-node-pulse" : ""}`)
          .attr("r", r + 5.5)
          .attr("fill", "none")
          .attr("stroke", "#E6EDF3")
          .attr("stroke-width", 1.4)
          .attr("stroke-opacity", d.id === selectedNodeIdRef.current ? 0.9 : important ? 0.42 : 0)
          .style("pointer-events", "none");

        if (d.metadata?.has_entry_point) {
          el.append("polygon")
            .attr("points", `0,${-r} ${r},0 0,${r} ${-r},0`)
            .attr("fill", color)
            .attr("fill-opacity", 0.92)
            .attr("stroke", "#0B0F14")
            .attr("stroke-width", 2);
        } else {
          el.append("circle")
            .attr("r", r)
            .attr("fill", color)
            .attr("fill-opacity", 0.9)
            .attr("stroke", "#0B0F14")
            .attr("stroke-width", 1.8);
        }

        el.append("text")
          .text(d.label)
          .attr("dy", r + 15)
          .attr("text-anchor", "middle")
          .attr("fill", "#E6EDF3")
          .attr("fill-opacity", 0.92)
          .attr("font-family", "Inter, sans-serif")
          .attr("font-size", "11px")
          .attr("font-weight", "500")
          .style("paint-order", "stroke")
          .style("stroke", "#0B0F14")
          .style("stroke-width", "3.4px")
          .style("stroke-linejoin", "round")
          .style("pointer-events", "none");
      });

      const neighborSet = new Map();
      edges.forEach((e) => {
        const s = typeof e.source === "object" ? e.source.id : e.source;
        const t = typeof e.target === "object" ? e.target.id : e.target;
        if (!neighborSet.has(s)) neighborSet.set(s, new Set([s]));
        if (!neighborSet.has(t)) neighborSet.set(t, new Set([t]));
        neighborSet.get(s).add(t);
        neighborSet.get(t).add(s);
      });

      const halos = node.selectAll(".mo-arch-halo");
      const applySelectionEmphasis = (selId) => {
        const hasSel = Boolean(selId && neighborSet.has(selId));
        const adj = hasSel ? neighborSet.get(selId) : null;
        halos
          .attr("class", (d) => `mo-arch-halo ${animateNodes && isImportant(d, selId) ? "mo-node-pulse" : ""}`)
          .attr("stroke-opacity", (d) => (d.id === selId ? 0.92 : isImportant(d, selId) ? 0.42 : 0));
        node.style("opacity", (d) => (!hasSel || adj.has(d.id) ? 1 : 0.28));
        link
          .classed("mo-edge-flow", (l) => {
            if (!hasSel) return false;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId;
          })
          .attr("stroke-opacity", (l) => {
            if (!hasSel) return 0.58;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId ? 0.92 : 0.12;
          })
          .attr("stroke", (l) => {
            if (!hasSel) return COLORS.depends_on;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId ? "#E6EDF3" : COLORS.depends_on;
          });
      };

      selectionUpdaterRef.current = applySelectionEmphasis;
      applySelectionEmphasis(selectedNodeIdRef.current);

      node
        .on("mouseover", function (event, d) {
          const layer = escapeHtml(d.metadata?.layer || "Core");
          const files = Math.max(0, Number(d.metadata?.file_count) || 0);
          showTooltip(
            tooltip,
            event,
            `<b>${escapeHtml(d.label)}</b><br><span style="color:#8B949E">Layer:</span> ${layer}<br><span style="color:#8B949E">Files:</span> ${files}${d.metadata?.has_entry_point ? "<br><b>Entry Point</b>" : ""}`
          );
          const adj = neighborSet.get(d.id) || new Set([d.id]);
          node.style("opacity", (n) => (adj.has(n.id) ? 1 : 0.24));
          d3.select(this).select(".mo-arch-halo").attr("stroke-opacity", 0.95);
          link
            .classed("mo-edge-flow", (l) => l.source.id === d.id || l.target.id === d.id)
            .attr("stroke-opacity", (l) => (l.source.id === d.id || l.target.id === d.id ? 0.95 : 0.12))
            .attr("stroke", (l) => (l.source.id === d.id || l.target.id === d.id ? "#E6EDF3" : COLORS.depends_on));
        })
        .on("click", (_event, d) => {
          onNodeSelectRef.current?.(d);
        })
        .on("dblclick", (_event, d) => {
          onNodeOpenSourceRef.current?.(d);
        })
        .on("mousemove", (event) => {
          moveTooltip(tooltip, event);
        })
        .on("mouseout", function () {
          hideTooltip(tooltip);
          applySelectionEmphasis(selectedNodeIdRef.current);
        });

      simulation.on("tick", () => {
        link
          .attr("x1", (d) => d.source.x)
          .attr("y1", (d) => d.source.y)
          .attr("x2", (d) => d.target.x)
          .attr("y2", (d) => d.target.y);
        node.attr("transform", (d) => `translate(${d.x},${d.y})`);
      });

      let currentWidth = width;
      let currentHeight = height;

      const fitTimer = window.setTimeout(() => {
        fitGraphToView(svg, g, zoom, currentWidth, currentHeight, 68);
      }, 380);

      const layers = [...new Set(nodes.map((n) => n.metadata?.layer).filter(Boolean))];
      const legend = layers.length > 0
        ? createLegend(
            svg,
            layers.map((l) => ({ label: l, color: COLORS[l] || COLORS.Core })),
            { x: 24, y: Math.max(88, height - (layers.length * 24 + 26)) }
          )
        : null;

      const nodeById = new Map(nodes.map((n) => [n.id, n]));

      controlsRef.current = {
        zoomIn: () => svg.transition().duration(220).call(zoom.scaleBy, 1.3),
        zoomOut: () => svg.transition().duration(220).call(zoom.scaleBy, 0.76),
        fit: () => fitGraphToView(svg, g, zoom, currentWidth, currentHeight, 68),
        reheat: () => simulation.alpha(0.6).restart(),
        focusNode: (nodeId) => {
          const target = nodeById.get(nodeId);
          if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return;
          const curScale = d3.zoomTransform(svg.node()).k || 1;
          const scale = Math.max(1.05, Math.min(1.6, curScale));
          const tx = currentWidth / 2 - scale * target.x;
          const ty = currentHeight / 2 - scale * target.y;
          svg
            .transition()
            .duration(360)
            .call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
        },
        resize: (nextW, nextH) => {
          currentWidth = nextW;
          currentHeight = nextH;
          svg.attr("width", nextW).attr("height", nextH);
          if (legend) {
            legend.attr("transform", `translate(24, ${Math.max(88, nextH - (layers.length * 24 + 26))})`);
          }
        },
      };

      return () => {
        window.clearTimeout(fitTimer);
        simulation.stop();
        tooltip.remove();
        selectionUpdaterRef.current = null;
        controlsRef.current = null;
      };
    }

    let cleanup;
    let initialized = false;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (width < 10 || height < 10) return;
      if (!initialized) {
        initialized = true;
        cleanup = draw(width, height);
      } else {
        controlsRef.current?.resize(width, height);
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      if (cleanup) cleanup();
    };
  }, [graph]);

  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    const timer = window.setTimeout(() => {
      controlsRef.current?.focusNode?.(focusRequest.nodeId);
    }, 440);
    return () => window.clearTimeout(timer);
  }, [focusRequest]);

  if (!graph?.nodes?.length) {
    return (
      <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
        <div className="mo-glass-l2 max-w-sm px-6 py-8 text-center">
          <div className="text-sm font-semibold text-[#E6EDF3]">No module structure detected</div>
        </div>
      </div>
    );
  }

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      <div className="pointer-events-none absolute top-4 right-4 z-10 flex items-center">
        <div className="glass-island-elevated pointer-events-auto flex items-center rounded-[8px] p-0.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => controlsRef.current?.zoomIn()}
              className="cursor-pointer rounded-[6px] p-1 text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.fit()}
              className="cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-[#E6EDF3] tabular-nums transition-colors duration-150 hover:bg-[#171E27]"
              title="Reset zoom / Fit to view"
              aria-label="Reset zoom"
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.zoomOut()}
              className="cursor-pointer rounded-[6px] p-1 text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.fit()}
              className="cursor-pointer rounded-[6px] p-1 text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              title="Fit to view"
              aria-label="Fit to view"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.reheat()}
              className="cursor-pointer rounded-[6px] p-1 text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              title="Re-layout graph"
              aria-label="Re-layout graph"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mx-1 h-4 w-px bg-[#1C242E]" />
          <ExportMenu
            getSvg={() => containerRef.current?.querySelector("svg")}
            getGraphData={() => ({ nodes: graph.nodes || [], edges: graph.edges || [] })}
            visualizationName="Application Architecture"
            vizSlug="architecture"
            title="Application Architecture"
            subtitle={`${graph.nodes?.length || 0} directory layers · ${graph.edges?.length || 0} dependencies`}
            disabled={!graph?.nodes?.length}
          />
        </div>
      </div>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
