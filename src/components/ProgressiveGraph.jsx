import React, { useEffect, useMemo, useRef } from "react";
import * as d3 from "d3";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw } from "lucide-react";
import {
  COLORS,
  addDrag,
  addZoom,
  createLegend,
  createTooltip,
  fitGraphToView,
  hideTooltip,
  moveTooltip,
  showTooltip,
} from "../utils/graphHelpers";
import {
  buildSimplifiedTooltipHtml,
  computeFallbackConnectivity,
} from "../utils/graphSimplification";
import ExportMenu from "./ExportMenu";

export default function ProgressiveGraph({
  graph,
  selectedNodeId,
  focusRequest,
  exportMeta,
  onNodeSelect,
  onNodeDrillDown,
}) {
  const containerRef = useRef(null);
  const controlsRef = useRef(null);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const onNodeSelectRef = useRef(onNodeSelect);
  const onNodeDrillDownRef = useRef(onNodeDrillDown);
  const selectionUpdaterRef = useRef(null);

  useEffect(() => {
    onNodeSelectRef.current = onNodeSelect;
  }, [onNodeSelect]);

  useEffect(() => {
    onNodeDrillDownRef.current = onNodeDrillDown;
  }, [onNodeDrillDown]);

  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId;
    selectionUpdaterRef.current?.(selectedNodeId);
  }, [selectedNodeId]);

  const nodesData = useMemo(() => graph?.nodes || [], [graph]);
  const edgesData = useMemo(() => graph?.edges || [], [graph]);

  useEffect(() => {
    if (!containerRef.current || !nodesData.length) return;
    const container = containerRef.current;

    function draw(width, height) {
      d3.select(container).selectAll("svg").remove();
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
      const tooltip = createTooltip();

      const nodes = nodesData.map((n) => ({
        ...n,
        metadata: {
          ...n.metadata,
          connectivity: computeFallbackConnectivity(n, edgesData),
        },
      }));
      const edges = edgesData.map((e) => ({ ...e }));

      svg
        .append("defs")
        .append("marker")
        .attr("id", "prog-arrow")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 22)
        .attr("refY", 0)
        .attr("markerWidth", 5.5)
        .attr("markerHeight", 5.5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-4L9,0L0,4")
        .attr("fill", "#8B949E")
        .attr("fill-opacity", 0.78);

      const simulation = d3
        .forceSimulation(nodes)
        .alphaDecay(nodes.length > 100 ? 0.032 : 0.024)
        .force(
          "link",
          d3
            .forceLink(edges)
            .id((d) => d.id)
            .distance((d) => (d.type === "defines" ? 84 : 128))
        )
        .force("charge", d3.forceManyBody().strength(-270))
        .force("center", d3.forceCenter(width / 2, height / 2))
        .force(
          "collision",
          d3.forceCollide().radius((d) => (d.type === "module_group" ? 44 : 28))
        );

      const link = g
        .append("g")
        .selectAll("line")
        .data(edges)
        .join("line")
        .attr("data-export-source", (d) => (typeof d.source === "object" ? d.source.id : d.source))
        .attr("data-export-target", (d) => (typeof d.target === "object" ? d.target.id : d.target))
        .attr("stroke", (d) => COLORS[d.type] || COLORS.imports)
        .attr("stroke-opacity", 0.6)
        .attr("stroke-width", (d) => Math.min(3.5, 1.3 + (d.weight || 1) * 0.35))
        .attr("stroke-dasharray", (d) => (d.type === "inherits" ? "6,4" : "none"))
        .attr("marker-end", "url(#prog-arrow)");

      const radiusOf = (d) => {
        if (d.type === "module_group") {
          return Math.min(28, 16 + Math.sqrt(Number(d.metadata?.file_count) || 1) * 3.2);
        }
        if (d.type === "file") return 11.5;
        if (d.type === "class") return 12;
        if (d.type === "function") return d.metadata?.is_focus ? 13 : 9.5;
        if (d.type === "package") return 9;
        return 8;
      };

      const colorOf = (d) => {
        if (d.type === "module_group") {
          return d.metadata?.external_bridge ? "#6E7681" : COLORS.module_group;
        }
        if (d.metadata?.is_focus) return COLORS.focus;
        if (d.metadata?.is_entry_point) return COLORS.entry;
        return COLORS[d.type] || COLORS.file;
      };

      const isImportant = (d, selId = selectedNodeIdRef.current) =>
        d.id === selId ||
        Boolean(d.metadata?.is_focus) ||
        Boolean(d.metadata?.is_entry_point) ||
        d.metadata?.connectivity?.tier === "High Connectivity";

      const node = g
        .append("g")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("data-export-node-id", (d) => d.id)
        .style("cursor", "pointer")
        .call(addDrag(simulation));

      const halos = node
        .append("circle")
        .attr("class", "mo-prog-halo")
        .attr("r", (d) => radiusOf(d) + 6)
        .attr("fill", "none")
        .attr("stroke", "#E6EDF3")
        .attr("stroke-width", 1.5)
        .attr("stroke-opacity", (d) =>
          d.id === selectedNodeIdRef.current ? 0.92 : isImportant(d) ? 0.38 : 0
        )
        .style("pointer-events", "none");

      const applySelectionEmphasis = (selId) => {
        const hasSel = Boolean(selId && neighborSet.has(selId));
        const adj = hasSel ? neighborSet.get(selId) : null;
        halos.attr("stroke-opacity", (d) =>
          d.id === selId ? 0.92 : isImportant(d, selId) ? 0.38 : 0
        );
        node.style("opacity", (d) => (!hasSel || adj.has(d.id) ? 1 : 0.28));
        link
          .classed("mo-edge-flow", (l) => {
            if (!hasSel) return false;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId;
          })
          .attr("stroke-opacity", (l) => {
            if (!hasSel) return 0.6;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId ? 0.92 : 0.12;
          });
      };

      selectionUpdaterRef.current = applySelectionEmphasis;

      // Module groups get a subtle rounded square/cluster look; others get circles
      node.each(function (d) {
        const el = d3.select(this);
        const r = radiusOf(d);
        if (d.type === "module_group") {
          el.append("rect")
            .attr("x", -r)
            .attr("y", -r * 0.78)
            .attr("width", r * 2)
            .attr("height", r * 1.56)
            .attr("rx", 9)
            .attr("fill", colorOf(d))
            .attr("fill-opacity", d.metadata?.external_bridge ? 0.28 : 0.22)
            .attr("stroke", colorOf(d))
            .attr("stroke-width", 1.9);

          el.append("text")
            .text(String(d.metadata?.file_count || ""))
            .attr("y", 4)
            .attr("text-anchor", "middle")
            .attr("font-family", "Inter, sans-serif")
            .attr("font-size", "10.5px")
            .attr("font-weight", "700")
            .attr("fill", "#E6EDF3")
            .style("pointer-events", "none");
        } else {
          el.append("circle")
            .attr("r", r)
            .attr("fill", colorOf(d))
            .attr("fill-opacity", 0.92)
            .attr("stroke", "#0B0F14")
            .attr("stroke-width", 1.8);
        }
      });

      node
        .append("text")
        .text((d) => (d.label.length > 24 ? `${d.label.slice(0, 22)}…` : d.label))
        .attr("dy", (d) => radiusOf(d) + 15)
        .attr("text-anchor", "middle")
        .attr("fill", "#E6EDF3")
        .attr("font-family", "Inter, sans-serif")
        .attr("font-size", (d) => (d.type === "module_group" ? "11.5px" : "10.5px"))
        .attr("font-weight", (d) => (d.type === "module_group" || d.metadata?.is_focus ? "600" : "500"))
        .style("paint-order", "stroke")
        .style("stroke", "#0B0F14")
        .style("stroke-width", "3.4px")
        .style("stroke-linejoin", "round")
        .style("pointer-events", "none");

      const neighborSet = new Map();
      edges.forEach((e) => {
        const s = typeof e.source === "object" ? e.source.id : e.source;
        const t = typeof e.target === "object" ? e.target.id : e.target;
        if (!neighborSet.has(s)) neighborSet.set(s, new Set([s]));
        if (!neighborSet.has(t)) neighborSet.set(t, new Set([t]));
        neighborSet.get(s).add(t);
        neighborSet.get(t).add(s);
      });

      applySelectionEmphasis(selectedNodeIdRef.current);

      node
        .on("mouseover", function (event, d) {
          showTooltip(tooltip, event, buildSimplifiedTooltipHtml(d));
          const adj = neighborSet.get(d.id) || new Set([d.id]);
          node.style("opacity", (n) => (adj.has(n.id) ? 1 : 0.24));
          d3.select(this).select(".mo-prog-halo").attr("stroke-opacity", 0.95);
          link
            .classed("mo-edge-flow", (l) => l.source.id === d.id || l.target.id === d.id)
            .attr("stroke-opacity", (l) => (l.source.id === d.id || l.target.id === d.id ? 0.95 : 0.1));
        })
        .on("mousemove", (event) => moveTooltip(tooltip, event))
        .on("mouseout", function () {
          hideTooltip(tooltip);
          applySelectionEmphasis(selectedNodeIdRef.current);
        })
        .on("click", (_event, d) => {
          onNodeSelectRef.current?.(d);
        })
        .on("dblclick", (_event, d) => {
          onNodeDrillDownRef.current?.(d);
        });

      simulation.on("tick", () => {
        link
          .attr("x1", (d) => d.source.x)
          .attr("y1", (d) => d.source.y)
          .attr("x2", (d) => d.target.x)
          .attr("y2", (d) => d.target.y);
        node.attr("transform", (d) => `translate(${d.x}, ${d.y})`);
      });

      let currentWidth = width;
      let currentHeight = height;

      const fitTimer = window.setTimeout(() => {
        fitGraphToView(svg, g, zoom, currentWidth, currentHeight, 68);
      }, 360);

      const legend = createLegend(
        svg,
        [
          { label: "Module Group", color: COLORS.module_group },
          { label: "File", color: COLORS.file },
          { label: "Class / Focus", color: COLORS.class },
          { label: "Entry Point", color: COLORS.entry },
          { label: "Ext. Package", color: COLORS.package },
        ],
        { x: 24, y: Math.max(88, height - 140) }
      );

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
          const scale = Math.max(1.0, Math.min(1.5, curScale));
          const tx = currentWidth / 2 - scale * target.x;
          const ty = currentHeight / 2 - scale * target.y;
          svg
            .transition()
            .duration(360)
            .call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
        },
        resize: (nw, nh) => {
          currentWidth = nw;
          currentHeight = nh;
          svg.attr("width", nw).attr("height", nh);
          legend.attr("transform", `translate(24, ${Math.max(88, nh - 140)})`);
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
  }, [nodesData, edgesData]);

  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    const timer = window.setTimeout(() => {
      controlsRef.current?.focusNode?.(focusRequest.nodeId);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [focusRequest]);

  if (!nodesData.length) {
    return (
      <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
        <div className="mo-glass-l2 max-w-sm px-6 py-8 text-center">
          <div className="text-sm font-semibold text-[#E6EDF3]">
            No components visible under current simplification filters
          </div>
          <p className="mt-1 text-xs text-[#8B949E]">
            Adjust the importance, dependency, or external-package filters to reveal more components.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      <div className="pointer-events-none absolute top-3.5 right-3.5 z-10 flex items-center gap-2">
        <div className="mo-glass-l3 pointer-events-auto flex items-center gap-0.5 p-1">
          <button
            type="button"
            onClick={() => controlsRef.current?.zoomIn()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.zoomOut()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.fit()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
            title="Fit to view"
            aria-label="Fit to view"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.reheat()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#8B949E] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
            title="Re-layout graph"
            aria-label="Re-layout graph"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="pointer-events-auto">
          <ExportMenu
            getSvg={() => containerRef.current?.querySelector("svg")}
            getGraphData={() => ({ nodes: nodesData, edges: edgesData })}
            visualizationName={exportMeta?.visualizationName || "Simplified Map"}
            vizSlug={exportMeta?.vizSlug || "simplified-map"}
            detailName={exportMeta?.detailName || ""}
            title={exportMeta?.title || "Simplified Architecture Map"}
            subtitle={exportMeta?.subtitle || ""}
            disabled={nodesData.length === 0}
          />
        </div>
      </div>

      <div className="pointer-events-none absolute right-3.5 bottom-3.5 z-10 hidden rounded-[10px] border border-[#232D3A] bg-[#11161D]/85 px-3 py-1.5 text-[11px] text-[#6E7681] sm:block">
        Click to inspect · Double-click group/file/function to drill down
      </div>

      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
