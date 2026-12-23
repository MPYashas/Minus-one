import React, { useEffect, useMemo, useRef } from "react";
import * as d3 from "d3";
import { ZoomIn, ZoomOut, Maximize2, RotateCcw } from "lucide-react";
import {
  addZoom,
  createTooltip,
  fitGraphToView,
  hideTooltip,
  moveTooltip,
  showTooltip,
} from "../utils/graphHelpers";
import { buildNodeTooltipHtml, layoutWorkflowGraph } from "../utils/workflowLayout";
import ExportMenu from "./ExportMenu";

const EDGE_PALETTE = {
  sequential: { stroke: "#5C798B", dash: "none", width: 1.6, marker: "wf-arrow-seq" },
  function_call: { stroke: "#6EA8C7", dash: "none", width: 1.9, marker: "wf-arrow-call" },
  true_branch: { stroke: "#84B59A", dash: "none", width: 1.85, marker: "wf-arrow-true" },
  false_branch: { stroke: "#C9B28A", dash: "5,4", width: 1.7, marker: "wf-arrow-false" },
  loop: { stroke: "#A6A3C9", dash: "5,3", width: 1.75, marker: "wf-arrow-loop" },
  exception: { stroke: "#C98B83", dash: "4,3", width: 1.85, marker: "wf-arrow-err" },
  return: { stroke: "#C9B28A", dash: "none", width: 1.7, marker: "wf-arrow-ret" },
};

const NODE_STYLE = {
  start: { fill: "rgba(132, 181, 154, 0.16)", stroke: "#84B59A", tag: "ENTRY", tagColor: "#84B59A" },
  end: { fill: "rgba(169, 184, 194, 0.14)", stroke: "#A9B8C2", tag: "EXIT", tagColor: "#A9B8C2" },
  function_call: { fill: "rgba(12, 30, 42, 0.92)", stroke: "#6EA8C7", tag: "CALL", tagColor: "#6EA8C7" },
  condition: { fill: "rgba(21, 41, 56, 0.95)", stroke: "#C9B28A", tag: "BRANCH", tagColor: "#C9B28A" },
  loop: { fill: "rgba(23, 35, 53, 0.94)", stroke: "#A6A3C9", tag: "LOOP", tagColor: "#A6A3C9" },
  exception: { fill: "rgba(56, 26, 30, 0.72)", stroke: "#C98B83", tag: "ERROR", tagColor: "#C98B83" },
  return: { fill: "rgba(38, 42, 34, 0.85)", stroke: "#C9B28A", tag: "RETURN", tagColor: "#C9B28A" },
  transform: { fill: "rgba(15, 36, 48, 0.92)", stroke: "#8BB6CC", tag: "DATA", tagColor: "#8BB6CC" },
  try: { fill: "rgba(12, 30, 42, 0.86)", stroke: "#4F6878", tag: "TRY", tagColor: "#A9B8C2" },
  step: { fill: "rgba(12, 30, 42, 0.9)", stroke: "#344956", tag: "STEP", tagColor: "#A9B8C2" },
};

function clipText(text, maxChars) {
  if (!text) return "";
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

function splitLines(text, maxPerLine = 26) {
  const str = String(text || "");
  if (str.length <= maxPerLine) return [str];
  const breakAt = str.lastIndexOf(" ", maxPerLine);
  if (breakAt > 8) {
    return [str.slice(0, breakAt), clipText(str.slice(breakAt + 1), maxPerLine)];
  }
  return [str.slice(0, maxPerLine), clipText(str.slice(maxPerLine), maxPerLine)];
}

export default function WorkflowCanvas({
  nodes = [],
  edges = [],
  selectedNodeId,
  searchQuery = "",
  exportMeta,
  onNodeSelect,
  onNodeOpenSource,
  focusRequest,
}) {
  const containerRef = useRef(null);
  const controlsRef = useRef(null);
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

  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId;
    searchQueryRef.current = searchQuery;
    updaterRef.current?.(selectedNodeId, searchQuery);
  }, [selectedNodeId, searchQuery]);

  const layout = useMemo(() => layoutWorkflowGraph(nodes, edges), [nodes, edges]);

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
      const markerSpecs = [
        ["wf-arrow-seq", "#5C798B"],
        ["wf-arrow-call", "#6EA8C7"],
        ["wf-arrow-true", "#84B59A"],
        ["wf-arrow-false", "#C9B28A"],
        ["wf-arrow-loop", "#A6A3C9"],
        ["wf-arrow-err", "#C98B83"],
        ["wf-arrow-ret", "#C9B28A"],
      ];

      for (const [id, fill] of markerSpecs) {
        defs
          .append("marker")
          .attr("id", id)
          .attr("viewBox", "0 -5 10 10")
          .attr("refX", 9)
          .attr("refY", 0)
          .attr("markerWidth", 6.5)
          .attr("markerHeight", 6.5)
          .attr("orient", "auto")
          .append("path")
          .attr("d", "M0,-4L9,0L0,4")
          .attr("fill", fill);
      }

      const g = svg.append("g");
      const zoom = addZoom(svg, g);
      const tooltip = createTooltip();

      const simNodes = layout.nodes.map((n) => ({ ...n, origX: n.x, origY: n.y }));
      const nodeById = new Map(simNodes.map((n) => [n.id, n]));
      const simEdges = layout.edges.map((e) => ({ ...e }));

      function computeEdgeGeometry(e) {
        const s = nodeById.get(e.source);
        const t = nodeById.get(e.target);
        if (!s || !t) return { path: e.path, labelX: e.labelX, labelY: e.labelY };
        if (e.isBack || t.y <= s.y) {
          const xLeft = Math.min(s.x - s.width / 2, t.x - t.width / 2) - 148;
          const sx = s.x - s.width / 2;
          const sy = s.y;
          const tx = t.x - t.width / 2;
          const ty = t.y;
          return {
            path: `M ${sx} ${sy} C ${xLeft} ${sy}, ${xLeft} ${ty}, ${tx} ${ty}`,
            labelX: (sx + xLeft * 2) / 3 + 12,
            labelY: (sy + ty) / 2,
          };
        }
        const sx = s.x;
        const sy = s.y + s.height / 2;
        const tx = t.x;
        const ty = t.y - t.height / 2;
        const dy = Math.max(24, (ty - sy) * 0.5);
        return {
          path: `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`,
          labelX: (sx + tx) / 2 + (sx === tx ? 0 : sx < tx ? 10 : -10),
          labelY: (sy + ty) / 2,
        };
      }

      const edgeGroup = g.append("g").attr("class", "wf-edges");
      const edgeItems = edgeGroup
        .selectAll("g.wf-edge")
        .data(simEdges)
        .join("g")
        .attr("class", "wf-edge");

      const edgePaths = edgeItems
        .append("path")
        .attr("data-export-source", (d) => d.source)
        .attr("data-export-target", (d) => d.target)
        .attr("d", (d) => d.path)
        .attr("fill", "none")
        .attr("stroke", (d) => (EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).stroke)
        .attr("stroke-width", (d) => (EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).width)
        .attr("stroke-dasharray", (d) => (EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).dash)
        .attr("stroke-opacity", 0.85)
        .attr("marker-end", (d) => `url(#${(EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).marker})`);

      const labeledEdges = edgeItems.filter((d) => Boolean(d.label));
      const edgeLabelBg = labeledEdges
        .append("rect")
        .attr("rx", 6)
        .attr("height", 17)
        .attr("width", (d) => Math.max(28, d.label.length * 6.6 + 12))
        .attr("x", (d) => d.labelX - Math.max(28, d.label.length * 6.6 + 12) / 2)
        .attr("y", (d) => d.labelY - 8.5)
        .attr("fill", "#071721")
        .attr("fill-opacity", 0.92)
        .attr("stroke", (d) => (EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).stroke)
        .attr("stroke-opacity", 0.55)
        .attr("stroke-width", 0.9);

      const edgeLabelTxt = labeledEdges
        .append("text")
        .attr("x", (d) => d.labelX)
        .attr("y", (d) => d.labelY + 3.5)
        .attr("text-anchor", "middle")
        .attr("font-family", "Inter, sans-serif")
        .attr("font-size", "9.5px")
        .attr("font-weight", "700")
        .attr("fill", (d) => (EDGE_PALETTE[d.type] || EDGE_PALETTE.sequential).stroke)
        .text((d) => d.label);

      const nodeGroup = g.append("g").attr("class", "wf-nodes");
      const nodeItems = nodeGroup
        .selectAll("g.wf-node")
        .data(simNodes)
        .join("g")
        .attr("class", "wf-node")
        .attr("data-export-node-id", (d) => d.id)
        .attr("transform", (d) => `translate(${d.x}, ${d.y})`)
        .style("cursor", "pointer");

      // Selection / search highlight ring
      const halos = nodeItems
        .append("rect")
        .attr("x", (d) => -d.width / 2 - 5)
        .attr("y", (d) => -d.height / 2 - 5)
        .attr("width", (d) => d.width + 10)
        .attr("height", (d) => d.height + 10)
        .attr("rx", (d) => (d.type === "start" || d.type === "end" ? 999 : 14))
        .attr("fill", "none")
        .attr("stroke", "#FFF3E5")
        .attr("stroke-width", 2)
        .attr("stroke-opacity", 0)
        .style("pointer-events", "none");

      // Draw shape per flowchart symbol type
      nodeItems.each(function (d) {
        const el = d3.select(this);
        const st = NODE_STYLE[d.type] || NODE_STYLE.step;
        const borderColor = d.is_cross_module ? "#84B59A" : st.stroke;
        const hw = d.width / 2;
        const hh = d.height / 2;

        if (d.type === "start" || d.type === "end") {
          el.append("circle")
            .attr("r", hw)
            .attr("fill", st.fill)
            .attr("stroke", borderColor)
            .attr("stroke-width", 2.2);
          if (d.type === "end") {
            el.append("circle")
              .attr("r", hw - 5)
              .attr("fill", "none")
              .attr("stroke", borderColor)
              .attr("stroke-opacity", 0.55)
              .attr("stroke-width", 1.2);
          }
          el.append("text")
            .attr("y", 4)
            .attr("text-anchor", "middle")
            .attr("font-family", "Inter, sans-serif")
            .attr("font-size", "11px")
            .attr("font-weight", "800")
            .attr("letter-spacing", "0.06em")
            .attr("fill", "#FFF3E5")
            .text(d.label);
          return;
        }

        if (d.type === "condition") {
          el.append("polygon")
            .attr("points", `0,${-hh} ${hw},0 0,${hh} ${-hw},0`)
            .attr("fill", st.fill)
            .attr("stroke", borderColor)
            .attr("stroke-width", 1.8);
          const lines = splitLines(d.label, 21);
          lines.forEach((ln, idx) => {
            el.append("text")
              .attr("y", lines.length === 1 ? 4 : idx === 0 ? -3 : 12)
              .attr("text-anchor", "middle")
              .attr("font-family", "JetBrains Mono, Consolas, monospace")
              .attr("font-size", "10.5px")
              .attr("font-weight", "600")
              .attr("fill", "#FFF3E5")
              .text(ln);
          });
          return;
        }

        if (d.type === "loop") {
          const inset = 15;
          el.append("polygon")
            .attr(
              "points",
              `${-hw + inset},${-hh} ${hw - inset},${-hh} ${hw},0 ${hw - inset},${hh} ${-hw + inset},${hh} ${-hw},0`
            )
            .attr("fill", st.fill)
            .attr("stroke", borderColor)
            .attr("stroke-width", 1.75);
        } else {
          el.append("rect")
            .attr("x", -hw)
            .attr("y", -hh)
            .attr("width", d.width)
            .attr("height", d.height)
            .attr("rx", 10)
            .attr("fill", st.fill)
            .attr("stroke", borderColor)
            .attr("stroke-width", d.type === "exception" ? 1.85 : 1.55)
            .attr("stroke-dasharray", d.type === "exception" ? "5,3" : "none");
        }

        // Top tag + optional line badge
        const tagLabel = d.is_cross_module ? "CROSS-MOD" : st.tag;
        el.append("text")
          .attr("x", -hw + 12)
          .attr("y", -hh + 15)
          .attr("font-family", "Inter, sans-serif")
          .attr("font-size", "9px")
          .attr("font-weight", "800")
          .attr("letter-spacing", "0.06em")
          .attr("fill", d.is_cross_module ? "#84B59A" : st.tagColor)
          .text(tagLabel);

        if (d.line_start != null) {
          el.append("text")
            .attr("x", hw - 12)
            .attr("y", -hh + 15)
            .attr("text-anchor", "end")
            .attr("font-family", "JetBrains Mono, Consolas, monospace")
            .attr("font-size", "9.5px")
            .attr("fill", "#8295A2")
            .text(`L${d.line_start}`);
        }

        // Main label
        el.append("text")
          .attr("x", -hw + 12)
          .attr("y", 4)
          .attr("font-family", "JetBrains Mono, Consolas, monospace")
          .attr("font-size", "11.5px")
          .attr("font-weight", "600")
          .attr("fill", "#FFF3E5")
          .text(clipText(d.label, 28));

        // Bottom subtle metadata (module / data flow)
        const sub =
          d.outputs?.length || d.inputs?.length
            ? clipText(
                `${d.inputs?.slice(0, 2).join(", ") || "·"} → ${d.outputs?.slice(0, 2).join(", ") || "·"}`,
                30
              )
            : d.file
            ? clipText(d.file.split("/").pop(), 28)
            : "";

        if (sub) {
          el.append("text")
            .attr("x", -hw + 12)
            .attr("y", hh - 9)
            .attr("font-family", "Inter, sans-serif")
            .attr("font-size", "9.5px")
            .attr("fill", "#A9B8C2")
            .text(sub);
        }
      });

      const applyVisualState = (selId, query) => {
        const q = (query || "").trim().toLowerCase();
        const matches = (d) =>
          !q ||
          d.label.toLowerCase().includes(q) ||
          (d.file || "").toLowerCase().includes(q) ||
          (d.function || "").toLowerCase().includes(q);

        halos
          .attr("stroke-opacity", (d) =>
            d.id === selId ? 0.95 : q && matches(d) ? 0.65 : 0
          )
          .attr("stroke", (d) => (d.id === selId ? "#FFF3E5" : "#6EA8C7"));

        nodeItems.style("opacity", (d) => (q && !matches(d) && d.id !== selId ? 0.3 : 1));
      };

      updaterRef.current = applyVisualState;
      applyVisualState(selectedNodeIdRef.current, searchQueryRef.current);

      // Drag support on flowchart nodes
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

          edgePaths.attr("d", (e) => computeEdgeGeometry(e).path);
          edgeLabelBg
            .attr("x", (e) => {
              const gPos = computeEdgeGeometry(e);
              const w = Math.max(28, e.label.length * 6.6 + 12);
              return gPos.labelX - w / 2;
            })
            .attr("y", (e) => computeEdgeGeometry(e).labelY - 8.5);
          edgeLabelTxt
            .attr("x", (e) => computeEdgeGeometry(e).labelX)
            .attr("y", (e) => computeEdgeGeometry(e).labelY + 3.5);
        });

      nodeItems.call(dragBehavior);

      nodeItems
        .on("mouseover", function (event, d) {
          showTooltip(tooltip, event, buildNodeTooltipHtml(d));
          edgePaths
            .classed("mo-edge-flow", (e) => e.source === d.id || e.target === d.id)
            .attr("stroke-opacity", (e) => (e.source === d.id || e.target === d.id ? 1 : 0.25));
        })
        .on("mousemove", (event) => moveTooltip(tooltip, event))
        .on("mouseout", () => {
          hideTooltip(tooltip);
          edgePaths.classed("mo-edge-flow", false).attr("stroke-opacity", 0.85);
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

      const fitNow = () => fitGraphToView(svg, g, zoom, curW, curH, 52);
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
            .attr("x", (e) => e.labelX - Math.max(28, e.label.length * 6.6 + 12) / 2)
            .attr("y", (e) => e.labelY - 8.5);
          edgeLabelTxt.attr("x", (e) => e.labelX).attr("y", (e) => e.labelY + 3.5);
          fitNow();
        },
        focusNode: (nodeId) => {
          const target = nodeById.get(nodeId);
          if (!target) return;
          const currentScale = d3.zoomTransform(svg.node()).k || 1;
          const scale = Math.max(0.85, Math.min(1.35, currentScale));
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
  }, [layout]);

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      {/* Canvas Zoom / Fit / Reset & Export Controls */}
      <div className="pointer-events-none absolute top-3.5 right-3.5 z-10 flex items-center gap-2">
        <div className="mo-glass-l3 pointer-events-auto flex items-center gap-0.5 p-1">
          <button
            type="button"
            onClick={() => controlsRef.current?.zoomIn()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.zoomOut()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.fit()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
            title="Fit to screen"
            aria-label="Fit to screen"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => controlsRef.current?.reset()}
            className="cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
            title="Reset view"
            aria-label="Reset view"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="pointer-events-auto">
          <ExportMenu
            getSvg={() => containerRef.current?.querySelector("svg")}
            getGraphData={() => ({ nodes, edges })}
            visualizationName={exportMeta?.visualizationName || "Dynamic Workflow"}
            vizSlug={exportMeta?.vizSlug || "workflow"}
            detailName={exportMeta?.detailName || ""}
            title={exportMeta?.title || "Workflow Execution Diagram"}
            subtitle={exportMeta?.subtitle || ""}
            disabled={nodes.length === 0}
          />
        </div>
      </div>

      {/* Bottom Legend + Hint Bar (single non-overlapping flex container) */}
      <div className="pointer-events-none absolute right-3.5 bottom-3.5 left-3.5 z-10 hidden flex-wrap items-end justify-between gap-2 sm:flex">
        <div className="mo-glass-l3 flex flex-wrap items-center gap-3 px-3 py-2 text-[11px] text-[#A9B8C2]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-[#84B59A] bg-[#84B59A]/30" />
            Entry / Exit
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[3px] border border-[#6EA8C7] bg-[#0C1E2A]" />
            Function Call
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rotate-45 border border-[#C9B28A] bg-[#0C1E2A]" />
            Condition
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3 rounded-[2px] border border-[#A6A3C9] bg-[#0C1E2A]" />
            Loop
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[3px] border border-dashed border-[#C98B83] bg-[#C98B83]/20" />
            Exception
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[3px] border border-[#84B59A] bg-[#0C1E2A]" />
            Cross-module
          </span>
        </div>

        <div className="hidden rounded-[10px] border border-[#344956] bg-[#0C1E2A]/85 px-3 py-1.5 text-[11px] text-[#8295A2] backdrop-blur-sm xl:block">
          Scroll to zoom · Drag canvas or nodes · Click to inspect · Double-click for source
        </div>
      </div>

      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
