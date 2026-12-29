import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw } from "lucide-react";
import {
  DATAFLOW_PALETTE,
  addZoom,
  createTooltip,
  fitGraphToView,
  hideTooltip,
  moveTooltip,
  showTooltip,
} from "../utils/graphHelpers";
import {
  buildDataflowTooltipHtml,
  computeDataJourney,
  layoutDataflowGraph,
} from "../utils/dataflowLayout";
import ExportMenu from "./ExportMenu";

const NODE_STYLE = DATAFLOW_PALETTE;

const EDGE_COLOR = {
  data_flow: DATAFLOW_PALETTE.variable.edge,
  transformation: DATAFLOW_PALETTE.transform.edge,
  reassignment: DATAFLOW_PALETTE.function.edge,
  passes_argument: DATAFLOW_PALETTE.parameter.edge,
  returns_data: DATAFLOW_PALETTE.return.edge,
  return_flow: DATAFLOW_PALETTE.return.edge,
};

function clip(text, max = 24) {
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export default function DataFlowCanvas({
  nodes = [],
  edges = [],
  selectedNodeId,
  searchQuery = "",
  focusRequest,
  exportMeta,
  onNodeSelect,
  onNodeOpenSource,
}) {
  const containerRef = useRef(null);
  const controlsRef = useRef(null);
  const [zoomPct, setZoomPct] = useState(100);
  const onNodeSelectRef = useRef(onNodeSelect);
  const onNodeOpenSourceRef = useRef(onNodeOpenSource);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const searchQueryRef = useRef(searchQuery);
  const updaterRef = useRef(null);

  useEffect(() => {
    onNodeSelectRef.current = onNodeSelect;
  }, [onNodeSelect]);

  useEffect(() => {
    onNodeOpenSourceRef.current = onNodeOpenSource;
  }, [onNodeOpenSource]);

  const layout = useMemo(() => layoutDataflowGraph(nodes, edges), [nodes, edges]);

  const journey = useMemo(
    () => computeDataJourney(nodes, edges, selectedNodeId),
    [nodes, edges, selectedNodeId]
  );

  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId;
    searchQueryRef.current = searchQuery;
    updaterRef.current?.(selectedNodeId, journey, searchQuery);
  }, [selectedNodeId, journey, searchQuery]);

  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    controlsRef.current?.focusNode?.(focusRequest.nodeId);
  }, [focusRequest]);

  useEffect(() => {
    if (!containerRef.current || !layout.nodes.length) return;
    const container = containerRef.current;

    let cleanup;
    let initialized = false;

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

      const defs = svg.append("defs");
      for (const [etype, color] of Object.entries(EDGE_COLOR)) {
        defs
          .append("marker")
          .attr("id", `df-arrow-${etype}`)
          .attr("viewBox", "0 -5 10 10")
          .attr("refX", 9)
          .attr("refY", 0)
          .attr("markerWidth", 6)
          .attr("markerHeight", 6)
          .attr("orient", "auto")
          .append("path")
          .attr("d", "M0,-4L9,0L0,4")
          .attr("fill", color);
      }

      const g = svg.append("g");
      const zoom = addZoom(svg, g);
      zoom.on("zoom.pct", (event) => setZoomPct(Math.round(event.transform.k * 100)));
      const tooltip = createTooltip();

      const simNodes = layout.nodes.map((n) => ({ ...n, origX: n.x, origY: n.y }));
      const nodeById = new Map(simNodes.map((n) => [n.id, n]));
      const simEdges = layout.edges.map((e) => ({ ...e }));

      function edgeGeom(e) {
        const s = nodeById.get(e.source);
        const t = nodeById.get(e.target);
        if (!s || !t) return { path: e.path, labelX: e.labelX, labelY: e.labelY };
        if (e.isBack || t.x <= s.x) {
          const sx = s.x;
          const sy = s.y - s.height / 2;
          const tx = t.x;
          const ty = t.y - t.height / 2;
          const topY = Math.min(sy, ty) - 48;
          return {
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
          path: `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`,
          labelX: (sx + tx) / 2,
          labelY: (sy + ty) / 2 - 6,
        };
      }

      const edgeGroup = g.append("g").attr("class", "df-edges");
      const edgeItems = edgeGroup
        .selectAll("g.df-edge")
        .data(simEdges)
        .join("g")
        .attr("class", "df-edge");

      const edgePaths = edgeItems
        .append("path")
        .attr("data-export-source", (d) => d.source)
        .attr("data-export-target", (d) => d.target)
        .attr("d", (d) => d.path)
        .attr("fill", "none")
        .attr("stroke", (d) => EDGE_COLOR[d.type] || "#8BB6CC")
        .attr("stroke-width", (d) => (d.cross_file ? 2.1 : 1.7))
        .attr("stroke-dasharray", (d) =>
          d.type === "reassignment" || d.confidence === "approximate" ? "5,3" : "none"
        )
        .attr("stroke-opacity", (d) => (d.confidence === "approximate" ? 0.65 : 0.78))
        .attr("marker-end", (d) => `url(#df-arrow-${d.type in EDGE_COLOR ? d.type : "data_flow"})`);

      const labeled = edgeItems.filter((d) => Boolean(d.label));
      const edgeLabelBg = labeled
        .append("rect")
        .attr("rx", 5)
        .attr("height", 15)
        .attr("width", (d) => Math.max(22, d.label.length * 6.2 + 10))
        .attr("x", (d) => d.labelX - Math.max(22, d.label.length * 6.2 + 10) / 2)
        .attr("y", (d) => d.labelY - 7.5)
        .attr("fill", "#0B0F14")
        .attr("fill-opacity", 0.9)
        .attr("stroke", (d) => EDGE_COLOR[d.type] || "#232D3A")
        .attr("stroke-opacity", 0.45)
        .attr("stroke-width", 0.8);

      const edgeLabelTxt = labeled
        .append("text")
        .attr("x", (d) => d.labelX)
        .attr("y", (d) => d.labelY + 3)
        .attr("text-anchor", "middle")
        .attr("font-family", "JetBrains Mono, Consolas, monospace")
        .attr("font-size", "9px")
        .attr("font-weight", "700")
        .attr("fill", (d) => EDGE_COLOR[d.type] || "#8B949E")
        .text((d) => d.label);

      const nodeGroup = g.append("g").attr("class", "df-nodes");
      const nodeItems = nodeGroup
        .selectAll("g.df-node")
        .data(simNodes)
        .join("g")
        .attr("class", "df-node")
        .attr("data-export-node-id", (d) => d.id)
        .attr("transform", (d) => `translate(${d.x}, ${d.y})`)
        .style("cursor", "pointer");

      const halos = nodeItems
        .append("rect")
        .attr("x", (d) => -d.width / 2 - 5)
        .attr("y", (d) => -d.height / 2 - 5)
        .attr("width", (d) => d.width + 10)
        .attr("height", (d) => d.height + 10)
        .attr("rx", (d) => (d.type === "parameter" || d.type === "return" ? 28 : 14))
        .attr("fill", "none")
        .attr("stroke", "#E6EDF3")
        .attr("stroke-width", 2)
        .attr("stroke-opacity", 0)
        .style("pointer-events", "none");

      nodeItems.each(function (d) {
        const el = d3.select(this);
        const st = NODE_STYLE[d.type] || NODE_STYLE.variable;
        const hw = d.width / 2;
        const hh = d.height / 2;
        const rx = d.type === "parameter" || d.type === "return" ? 24 : 10;

        el.append("rect")
          .attr("x", -hw)
          .attr("y", -hh)
          .attr("width", d.width)
          .attr("height", d.height)
          .attr("rx", rx)
          .attr("fill", st.fill)
          .attr("stroke", st.stroke)
          .attr("stroke-width", d.type === "function" ? 2 : 1.55);

        el.append("text")
          .attr("x", -hw + 12)
          .attr("y", -hh + 14)
          .attr("font-family", "Inter, sans-serif")
          .attr("font-size", "9px")
          .attr("font-weight", "800")
          .attr("letter-spacing", "0.06em")
          .attr("fill", st.stroke)
          .text(d.version > 1 ? `${st.tag} · v${d.version}` : st.tag);

        if (d.line_start != null) {
          el.append("text")
            .attr("x", hw - 12)
            .attr("y", -hh + 14)
            .attr("text-anchor", "end")
            .attr("font-family", "JetBrains Mono, Consolas, monospace")
            .attr("font-size", "9px")
            .attr("fill", "#6E7681")
            .text(`L${d.line_start}`);
        }

        el.append("text")
          .attr("x", -hw + 12)
          .attr("y", 4)
          .attr("font-family", "JetBrains Mono, Consolas, monospace")
          .attr("font-size", "11.5px")
          .attr("font-weight", "700")
          .attr("fill", "#E6EDF3")
          .text(clip(d.label, 23));

        if (d.operation) {
          el.append("text")
            .attr("x", -hw + 12)
            .attr("y", hh - 9)
            .attr("font-family", "JetBrains Mono, Consolas, monospace")
            .attr("font-size", "9.5px")
            .attr("fill", "#8B949E")
            .text(clip(d.operation, 26));
        }
      });

      const applyState = (selId, curJourney, query) => {
        const q = (query || "").trim().toLowerCase();
        const hasSelection = Boolean(selId && nodeById.has(selId));
        const inJourney = (id) =>
          id === selId ||
          curJourney.upstreamIds.has(id) ||
          curJourney.downstreamIds.has(id);

        const matchesSearch = (d) =>
          !q ||
          (d.label || "").toLowerCase().includes(q) ||
          (d.operation || "").toLowerCase().includes(q) ||
          (d.variable || "").toLowerCase().includes(q);

        halos
          .attr("stroke", (d) =>
            d.id === selId
              ? "#E6EDF3"
              : hasSelection && curJourney.upstreamIds.has(d.id)
              ? DATAFLOW_PALETTE.parameter.stroke
              : hasSelection && curJourney.downstreamIds.has(d.id)
              ? DATAFLOW_PALETTE.return.stroke
              : DATAFLOW_PALETTE.transform.stroke
          )
          .attr("stroke-opacity", (d) =>
            d.id === selId
              ? 0.95
              : hasSelection && inJourney(d.id)
              ? 0.72
              : q && matchesSearch(d)
              ? 0.6
              : 0
          );

        nodeItems.style("opacity", (d) => {
          if (hasSelection) return inJourney(d.id) ? 1 : 0.22;
          if (q) return matchesSearch(d) ? 1 : 0.25;
          return 1;
        });

        edgePaths
          .classed("mo-edge-flow", (e) => hasSelection && curJourney.journeyEdgeIds.has(e.id))
          .attr("stroke-opacity", (e) => {
            if (!hasSelection) return 0.78;
            return curJourney.journeyEdgeIds.has(e.id) ? 0.98 : 0.1;
          })
          .attr("stroke-width", (e) =>
            hasSelection && curJourney.journeyEdgeIds.has(e.id) ? 2.4 : 1.7
          );
      };

      updaterRef.current = applyState;
      applyState(selectedNodeIdRef.current, computeDataJourney(nodes, edges, selectedNodeIdRef.current), searchQueryRef.current);

      let wasDragged = false;
      const dragBehavior = d3
        .drag()
        .on("start", (event) => {
          event.sourceEvent?.stopPropagation?.();
          wasDragged = false;
        })
        .on("drag", function (event, d) {
          wasDragged = true;
          d.x = event.x;
          d.y = event.y;
          d3.select(this).attr("transform", `translate(${d.x}, ${d.y})`);
          edgePaths.attr("d", (e) => edgeGeom(e).path);
          edgeLabelBg
            .attr("x", (e) => {
              const gPos = edgeGeom(e);
              const w = Math.max(22, e.label.length * 6.2 + 10);
              return gPos.labelX - w / 2;
            })
            .attr("y", (e) => edgeGeom(e).labelY - 7.5);
          edgeLabelTxt
            .attr("x", (e) => edgeGeom(e).labelX)
            .attr("y", (e) => edgeGeom(e).labelY + 3);
        });

      nodeItems.call(dragBehavior);

      nodeItems
        .on("mouseover", function (event, d) {
          showTooltip(tooltip, event, buildDataflowTooltipHtml(d));
          if (d.id !== selectedNodeIdRef.current) {
            d3.select(this).select("rect").attr("stroke-opacity", 0.9);
            d3.select(this).select("rect:first-child").attr("stroke-opacity", 0.65);
          }
        })
        .on("mousemove", (event) => moveTooltip(tooltip, event))
        .on("mouseout", function (_event, d) {
          hideTooltip(tooltip);
          if (d.id !== selectedNodeIdRef.current) {
            applyState(
              selectedNodeIdRef.current,
              computeDataJourney(nodes, edges, selectedNodeIdRef.current),
              searchQueryRef.current
            );
          }
        })
        .on("click", (_event, d) => {
          if (wasDragged) return;
          onNodeSelectRef.current?.(d);
        })
        .on("dblclick", (_event, d) => {
          onNodeOpenSourceRef.current?.(d);
        });

      let curW = width;
      let curH = height;
      const fitNow = () => fitGraphToView(svg, g, zoom, curW, curH, 54);
      const fitTimer = window.setTimeout(fitNow, 60);

      controlsRef.current = {
        zoomIn: () => svg.transition().duration(220).call(zoom.scaleBy, 1.28),
        zoomOut: () => svg.transition().duration(220).call(zoom.scaleBy, 0.78),
        fit: fitNow,
        reset: () => {
          simNodes.forEach((n) => {
            n.x = n.origX;
            n.y = n.origY;
          });
          nodeItems.attr("transform", (d) => `translate(${d.x}, ${d.y})`);
          edgePaths.attr("d", (e) => e.path);
          edgeLabelBg
            .attr("x", (e) => e.labelX - Math.max(22, e.label.length * 6.2 + 10) / 2)
            .attr("y", (e) => e.labelY - 7.5);
          edgeLabelTxt.attr("x", (e) => e.labelX).attr("y", (e) => e.labelY + 3);
          fitNow();
        },
        focusNode: (nodeId) => {
          const target = nodeById.get(nodeId);
          if (!target) return;
          const curScale = d3.zoomTransform(svg.node()).k || 1;
          const scale = Math.max(0.85, Math.min(1.35, curScale));
          const tx = curW / 2 - scale * target.x;
          const ty = curH / 2 - scale * target.y;
          svg
            .transition()
            .duration(360)
            .call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
        },
        resize: (nw, nh) => {
          curW = nw;
          curH = nh;
          svg.attr("width", nw).attr("height", nh);
        },
      };

      return () => {
        window.clearTimeout(fitTimer);
        tooltip.remove();
        updaterRef.current = null;
        controlsRef.current = null;
      };
    }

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
  }, [layout, nodes, edges]);

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      <div className="pointer-events-none absolute top-3.5 right-3.5 z-10 flex items-center">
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
              title="Reset zoom / Fit to screen"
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
              title="Fit to screen"
              aria-label="Fit to screen"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.reset()}
              className="cursor-pointer rounded-[6px] p-1 text-[#8B949E] transition-colors duration-150 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              title="Reset view"
              aria-label="Reset view"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mx-1 h-4 w-px bg-[#1C242E]" />
          <ExportMenu
            getSvg={() => containerRef.current?.querySelector("svg")}
            getGraphData={() => ({ nodes, edges })}
            visualizationName={exportMeta?.visualizationName || "Data Flow"}
            vizSlug={exportMeta?.vizSlug || "data-flow"}
            detailName={exportMeta?.detailName || ""}
            title={exportMeta?.title || "Data Flow Visualization"}
            subtitle={exportMeta?.subtitle || ""}
            disabled={nodes.length === 0}
          />
        </div>
      </div>

      {/* Legend */}
      <div className="mo-glass-l3 pointer-events-none absolute bottom-3.5 left-3.5 z-10 hidden flex-wrap items-center gap-3 px-3 py-2 text-[11px] text-[#8B949E] sm:flex">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-full border"
            style={{ borderColor: DATAFLOW_PALETTE.parameter.stroke, backgroundColor: DATAFLOW_PALETTE.parameter.fill }}
          />
          Parameter
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-[3px] border bg-[#11161D]"
            style={{ borderColor: DATAFLOW_PALETTE.variable.stroke }}
          />
          Variable
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-[3px] border bg-[#11161D]"
            style={{ borderColor: DATAFLOW_PALETTE.transform.stroke }}
          />
          Transformation
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-[3px] border bg-[#11161D]"
            style={{ borderColor: DATAFLOW_PALETTE.function.stroke }}
          />
          Function
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-full border"
            style={{ borderColor: DATAFLOW_PALETTE.return.stroke, backgroundColor: DATAFLOW_PALETTE.return.fill }}
          />
          Return
        </span>
      </div>

      <div className="pointer-events-none absolute right-3.5 bottom-3.5 z-10 hidden rounded-[10px] border border-[#232D3A] bg-[#11161D]/85 px-3 py-1.5 text-[11px] text-[#6E7681] lg:block">
        Click node to highlight data journey · Double-click for source
      </div>

      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
