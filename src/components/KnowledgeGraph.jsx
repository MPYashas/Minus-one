import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { Search, ZoomIn, ZoomOut, Maximize2, RotateCcw, X, Crosshair, Filter } from "lucide-react";
import {
  COLORS,
  addZoom,
  fitGraphToView,
  createTooltip,
  showTooltip,
  moveTooltip,
  hideTooltip,
  addDrag,
  createLegend,
  escapeHtml,
} from "../utils/graphHelpers";
import {
  computeFallbackConnectivity,
  simplifyGraphData,
} from "../utils/graphSimplification";
import ExportMenu from "./ExportMenu";
import { ToggleSwitch } from "./ui/MotionPrimitives";
import SmartDropdown from "./ui/SmartDropdown";

const FILTER_MODES = [
  { id: "all", label: "All Symbols" },
  { id: "calls", label: "Call Graph" },
  { id: "function", label: "Functions" },
  { id: "class", label: "Classes" },
];

const FUNCTION_MAP_COLORS = {
  class: "#3B82F6",    // Blue
  function: "#2EA09E", // Muted Teal
  variable: "#F59E0B", // Amber
  file: "#CBD5E1",     // Cool Light Gray / Slate
};

export default function KnowledgeGraph({
  graph,
  selectedNodeId,
  focusRequest,
  onNodeSelect,
  onNodeOpenSource,
}) {
  const containerRef = useRef(null);
  const controlsRef = useRef(null);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const onNodeSelectRef = useRef(onNodeSelect);
  const onNodeOpenSourceRef = useRef(onNodeOpenSource);
  const selectionUpdaterRef = useRef(null);
  const [filter, setFilter] = useState("");
  const [mode, setMode] = useState("all");
  const [importanceFilter, setImportanceFilter] = useState("all");
  const [relationshipFilter, setRelationshipFilter] = useState("all");
  const [focusSelected, setFocusSelected] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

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

  const { filteredNodes, filteredEdges, stats } = useMemo(() => {
    if (!graph?.nodes?.length) {
      return {
        filteredNodes: [],
        filteredEdges: [],
        stats: { nodes: 0, edges: 0, functions: 0, classes: 0 },
      };
    }

    let nodes = graph.nodes;
    let edges = graph.edges;

    const pinnedId = focusRequest?.nodeId || null;

    if (mode === "calls") {
      const callEdges = edges.filter((e) => e.type === "calls" || e.type === "inherits");
      const ids = new Set();
      callEdges.forEach((e) => {
        ids.add(typeof e.source === "string" ? e.source : e.source.id);
        ids.add(typeof e.target === "string" ? e.target : e.target.id);
      });
      if (pinnedId) ids.add(pinnedId);
      if (ids.size > 0) {
        nodes = nodes.filter((n) => ids.has(n.id));
        edges = callEdges;
      }
    } else if (mode === "function" || mode === "class") {
      const matching = new Set(nodes.filter((n) => n.type === mode).map((n) => n.id));
      if (pinnedId) matching.add(pinnedId);
      const relatedEdges = edges.filter((e) => {
        const s = typeof e.source === "string" ? e.source : e.source.id;
        const t = typeof e.target === "string" ? e.target : e.target.id;
        return matching.has(s) || matching.has(t);
      });
      const keepIds = new Set(matching);
      relatedEdges.forEach((e) => {
        keepIds.add(typeof e.source === "string" ? e.source : e.source.id);
        keepIds.add(typeof e.target === "string" ? e.target : e.target.id);
      });
      nodes = nodes.filter((n) => keepIds.has(n.id));
      edges = relatedEdges.filter((e) => {
        const s = typeof e.source === "string" ? e.source : e.source.id;
        const t = typeof e.target === "string" ? e.target : e.target.id;
        return keepIds.has(s) && keepIds.has(t);
      });
    }

    const simplified = simplifyGraphData(nodes, edges, {
      importanceFilter,
      relationshipFilter,
      focusSelected,
      selectedNodeId,
      searchQuery: filter,
      pinnedNodeId: pinnedId,
    });
    nodes = simplified.nodes;
    edges = simplified.edges;

    return {
      filteredNodes: nodes,
      filteredEdges: edges,
      stats: {
        nodes: nodes.length,
        edges: edges.length,
        functions: nodes.filter((n) => n.type === "function").length,
        classes: nodes.filter((n) => n.type === "class").length,
      },
    };
  }, [graph, filter, mode, importanceFilter, relationshipFilter, focusSelected, selectedNodeId, focusRequest]);

  useEffect(() => {
    if (!containerRef.current || !graph?.nodes?.length) return;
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
      zoom.on("zoom.pct", (event) => setZoomPct(Math.round(event.transform.k * 100)));
      const tooltip = createTooltip();

      const nodes = filteredNodes.map((n) => ({ ...n, metadata: { ...n.metadata } }));
      const edges = filteredEdges.map((e) => ({ ...e }));

      const degree = {};
      edges.forEach((e) => {
        degree[e.source] = (degree[e.source] || 0) + 1;
        degree[e.target] = (degree[e.target] || 0) + 1;
      });

      const defs = svg.append("defs");
      defs
        .append("marker")
        .attr("id", "kg-arrow-call")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 16)
        .attr("refY", 0)
        .attr("markerWidth", 5.5)
        .attr("markerHeight", 5.5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-4L9,0L0,4")
        .attr("fill", COLORS.calls)
        .attr("fill-opacity", 0.85);

      defs
        .append("marker")
        .attr("id", "kg-arrow-inherit")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 18)
        .attr("refY", 0)
        .attr("markerWidth", 5.5)
        .attr("markerHeight", 5.5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-4L9,0L0,4")
        .attr("fill", COLORS.inherits)
        .attr("fill-opacity", 0.85);

      const simulation = d3
        .forceSimulation(nodes)
        .alphaDecay(nodes.length > 120 ? 0.032 : 0.0228)
        .force(
          "link",
          d3
            .forceLink(edges)
            .id((d) => d.id)
            .distance((d) => (d.type === "defines" ? 66 : 100))
        )
        .force("charge", d3.forceManyBody().strength(-175))
        .force("center", d3.forceCenter(width / 2, height / 2))
        .force("collision", d3.forceCollide().radius((d) => (d.type === "class" ? 26 : 19)));

      const edgeStyles = {
        defines: { dash: "none", color: COLORS.defines, opacity: 0.62, width: 1.15 },
        inherits: { dash: "6,4", color: COLORS.inherits, opacity: 0.76, width: 1.55, marker: "url(#kg-arrow-inherit)" },
        calls: { dash: "none", color: COLORS.calls, opacity: 0.62, width: 1.45, marker: "url(#kg-arrow-call)" },
        imports: { dash: "3,3", color: COLORS.imports, opacity: 0.56, width: 1.2 },
      };

      const animateEdges = edges.length <= 180;
      const animateNodes = nodes.length <= 150;

      const linkSelection = g
        .append("g")
        .selectAll("line")
        .data(edges)
        .join("line")
        .attr("data-export-source", (d) => (typeof d.source === "object" ? d.source.id : d.source))
        .attr("data-export-target", (d) => (typeof d.target === "object" ? d.target.id : d.target))
        .attr("stroke", (d) => edgeStyles[d.type]?.color || "#4F6878")
        .attr("stroke-opacity", (d) => edgeStyles[d.type]?.opacity ?? 0.45)
        .attr("stroke-width", (d) => edgeStyles[d.type]?.width ?? 1.2)
        .attr("stroke-dasharray", (d) => edgeStyles[d.type]?.dash || "none")
        .attr("marker-end", (d) => edgeStyles[d.type]?.marker || null);

      if (animateEdges) {
        linkSelection
          .attr("class", "mo-edge-draw")
          .style("animation-delay", (_d, i) => `${Math.min(i * 5, 240)}ms`);
      }

      const link = linkSelection;

      const node = g
        .append("g")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("data-export-node-id", (d) => d.id)
        .style("cursor", "pointer")
        .call(addDrag(simulation));

      const radiusOf = (d) => {
        const degBoost = Math.min(5, (degree[d.id] || 0) * 0.45);
        if (d.type === "class") return 11 + degBoost;
        if (d.type === "function") return 7.5 + degBoost;
        if (d.type === "file") return 6.5;
        return 5;
      };

      const isImportant = (d, selId = selectedNodeIdRef.current) =>
        d.id === selId || (degree[d.id] || 0) >= 5;

      const inner = node.append("g");
      if (animateNodes) {
        inner
          .attr("class", "mo-graph-node-enter")
          .style("animation-delay", (_d, i) => `${Math.min(i * 10, 320)}ms`);
      }

      const halos = inner
        .append("circle")
        .attr("class", (d) => `mo-kg-halo ${animateNodes && isImportant(d) ? "mo-node-pulse" : ""}`)
        .attr("r", (d) => radiusOf(d) + 5.5)
        .attr("fill", "none")
        .attr("stroke", "#E6EDF3")
        .attr("stroke-width", 1.4)
        .attr("stroke-opacity", (d) => (d.id === selectedNodeIdRef.current ? 0.9 : isImportant(d) ? 0.4 : 0))
        .style("pointer-events", "none");

      const applySelectionEmphasis = (selId) => {
        const hasSel = Boolean(selId && neighborSet.has(selId));
        const adj = hasSel ? neighborSet.get(selId) : null;
        halos
          .attr("class", (d) => `mo-kg-halo ${animateNodes && isImportant(d, selId) ? "mo-node-pulse" : ""}`)
          .attr("stroke-opacity", (d) => (d.id === selId ? 0.92 : isImportant(d, selId) ? 0.4 : 0));
        node.style("opacity", (d) => (!hasSel || adj.has(d.id) ? 1 : 0.28));
        link
          .classed("mo-edge-flow", (l) => {
            if (!hasSel) return false;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId;
          })
          .attr("stroke-opacity", (l) => {
            if (!hasSel) return edgeStyles[l.type]?.opacity ?? 0.52;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId ? 0.92 : 0.12;
          })
          .attr("stroke-width", (l) => {
            const baseW = edgeStyles[l.type]?.width ?? 1.2;
            if (!hasSel) return baseW;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            return s === selId || t === selId ? Math.max(baseW, 2.0) : baseW;
          });
      };

      selectionUpdaterRef.current = applySelectionEmphasis;

      inner
        .append("circle")
        .attr("r", radiusOf)
        .attr("fill", (d) => FUNCTION_MAP_COLORS[d.type] || FUNCTION_MAP_COLORS.file)
        .attr("fill-opacity", 0.92)
        .attr("stroke", "#0B0F14")
        .attr("stroke-width", 1.8);

      inner
        .filter((d) => d.type === "class" || d.type === "function" || nodes.length <= 45)
        .append("text")
        .text((d) => (d.label.length > 22 ? d.label.slice(0, 20) + "…" : d.label))
        .attr("dy", (d) => radiusOf(d) + 14)
        .attr("text-anchor", "middle")
        .attr("fill", (d) => (d.type === "class" ? "#E6EDF3" : "#8B949E"))
        .attr("font-family", "Inter, sans-serif")
        .attr("font-size", (d) => (d.type === "class" ? "11.5px" : "10.5px"))
        .attr("font-weight", (d) => (d.type === "class" ? "600" : "500"))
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
          const typeColor = FUNCTION_MAP_COLORS[d.type] || FUNCTION_MAP_COLORS.file;
          let html = `<b>${escapeHtml(d.label)}</b><br><span style="color:#8B949E">Type:</span> <span style="color:${typeColor}">${escapeHtml(d.type)}</span>`;
          if (d.type === "class") {
            const bases = d.metadata?.bases || [];
            const rawMethods = d.metadata?.methods || [];
            const methodNames = rawMethods
              .slice(0, 6)
              .map((m) => (typeof m === "string" ? m : m?.name || ""));
            if (bases.length) html += `<br><span style="color:#8B949E">Extends:</span> ${bases.slice(0, 4).map(escapeHtml).join(", ")}`;
            if (methodNames.length) html += `<br><span style="color:#8B949E">Methods:</span> ${methodNames.map(escapeHtml).join(", ")}${rawMethods.length > 6 ? "…" : ""}`;
          } else if (d.type === "function") {
            const params = d.metadata?.params || [];
            if (params.length) html += `<br><span style="color:#8B949E">Params:</span> ${params.slice(0, 8).map(escapeHtml).join(", ")}`;
            if (d.metadata?.is_async) html += `<br><b>async</b>`;
          }
          const conn = computeFallbackConnectivity(d, edges);
          html += `<br><span style="color:${COLORS.focus}">${escapeHtml(conn.tier)}</span>`;
          showTooltip(tooltip, event, html);

          const adj = neighborSet.get(d.id) || new Set([d.id]);
          node.style("opacity", (n) => (adj.has(n.id) ? 1 : 0.22));
          d3.select(this).select(".mo-kg-halo").attr("stroke-opacity", 0.95);
          link
            .classed("mo-edge-flow", (l) => {
              const s = typeof l.source === "object" ? l.source.id : l.source;
              const t = typeof l.target === "object" ? l.target.id : l.target;
              return s === d.id || t === d.id;
            })
            .attr("stroke-opacity", (l) => {
              const s = typeof l.source === "object" ? l.source.id : l.source;
              const t = typeof l.target === "object" ? l.target.id : l.target;
              return s === d.id || t === d.id ? 0.95 : 0.08;
            })
            .attr("stroke-width", (l) => {
              const s = typeof l.source === "object" ? l.source.id : l.source;
              const t = typeof l.target === "object" ? l.target.id : l.target;
              return s === d.id || t === d.id ? 2.1 : edgeStyles[l.type]?.width ?? 1.2;
            });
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
        fitGraphToView(svg, g, zoom, currentWidth, currentHeight, { top: 88, bottom: 72, left: 196, right: 48 });
      }, 380);

      const legend = createLegend(
        svg,
        [
          { label: "Class", color: FUNCTION_MAP_COLORS.class },
          { label: "Function", color: FUNCTION_MAP_COLORS.function },
          { label: "Variable", color: FUNCTION_MAP_COLORS.variable },
          { label: "File", color: FUNCTION_MAP_COLORS.file },
        ],
        { x: 24, y: Math.max(88, height - 118) }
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
          legend.attr("transform", `translate(24, ${Math.max(88, nextH - 118)})`);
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
  }, [graph, filteredNodes, filteredEdges]);

  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    if (!filteredNodes.some((n) => n.id === focusRequest.nodeId)) return;
    const timer = window.setTimeout(() => {
      controlsRef.current?.focusNode?.(focusRequest.nodeId);
    }, 440);
    return () => window.clearTimeout(timer);
  }, [focusRequest, filteredNodes]);

  if (!graph?.nodes?.length) {
    return (
      <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
        <div className="mo-glass-l2 max-w-sm px-6 py-8 text-center">
          <div className="text-sm font-semibold text-[#E6EDF3]">No code symbols detected</div>
          <p className="mt-1 text-xs text-[#8B949E]">
            Upload a Python, JavaScript/TypeScript, Java, C, C++, Go, Rust, or C# repository to explore its Function Map.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      {/* Top floating controls */}
      <div className="pointer-events-none absolute top-4 right-4 left-4 z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="mo-glass-l3 pointer-events-auto flex flex-wrap items-center gap-2 px-2 py-1">
          <SmartDropdown
            label="View"
            icon={Filter}
            value={mode}
            onChange={setMode}
            options={FILTER_MODES}
            minWidth={175}
          />
          <span className="hidden h-4 w-px bg-[#232D3A] 2xl:inline-block" />
          <span className="hidden px-1.5 text-[11px] font-medium text-[#6E7681] 2xl:inline-block">
            {stats.functions} fn · {stats.classes} cls · {stats.edges} edges
          </span>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          <div className="mo-glass-l3 flex items-center gap-1.5 px-2 py-1">
            <SmartDropdown
              value={importanceFilter}
              onChange={setImportanceFilter}
              options={[
                { id: "all", label: "All Importance" },
                { id: "moderate_plus", label: "Moderate+ Conn." },
                { id: "high_only", label: "High Connectivity" },
              ]}
              minWidth={165}
              align="right"
            />

            <SmartDropdown
              value={relationshipFilter}
              onChange={setRelationshipFilter}
              options={[
                { id: "all", label: "All Links" },
                { id: "calls", label: "Function Calls" },
                { id: "inherits", label: "Inheritance" },
                { id: "direct", label: "Direct (Selected)", disabled: !selectedNodeId },
                { id: "indirect", label: "Indirect (Selected)", disabled: !selectedNodeId },
                { id: "incoming", label: "Incoming (Selected)", disabled: !selectedNodeId },
                { id: "outgoing", label: "Outgoing (Selected)", disabled: !selectedNodeId },
              ]}
              minWidth={175}
              align="right"
            />

            {selectedNodeId && (
              <ToggleSwitch
                checked={focusSelected}
                onChange={setFocusSelected}
                label="Focus"
                interactionKey="kg_focus_toggle"
              />
            )}
          </div>

          <div className="mo-glass-l3 relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6E7681]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter symbols…"
              className="w-36 rounded-[10px] bg-transparent py-1.5 pr-7 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:outline-none sm:w-44"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-2 cursor-pointer rounded p-0.5 text-[#6E7681] hover:text-[#E6EDF3]"
                aria-label="Clear symbol filter"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="glass-island-elevated flex items-center rounded-[8px] p-0.5">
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
              getGraphData={() => ({ nodes: filteredNodes, edges: filteredEdges })}
              visualizationName={mode === "calls" ? "Call Graph" : "Function Map"}
              vizSlug={mode === "calls" ? "call-graph" : "function-map"}
              title={mode === "calls" ? "Call Graph" : "Function Map"}
              subtitle={`${stats.functions} functions · ${stats.classes} classes · ${stats.edges} relationships`}
              disabled={filteredNodes.length === 0}
            />
          </div>
        </div>
      </div>

      {filteredNodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="mo-glass-l2 pointer-events-auto px-5 py-4 text-center">
            <div className="text-xs font-semibold text-[#E6EDF3]">
              No matching symbols for current filter
            </div>
            <button
              type="button"
              onClick={() => {
                setFilter("");
                setMode("all");
              }}
              className="mt-2 cursor-pointer text-xs font-semibold text-[#8B949E] underline hover:text-[#E6EDF3]"
            >
              Reset filters
            </button>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute right-4 bottom-4 z-10 hidden rounded-[10px] border border-[#232D3A] bg-[#11161D]/85 px-3 py-1.5 text-[11px] text-[#6E7681] sm:block">
        Scroll to zoom · Drag nodes · Hover to trace calls
      </div>

      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
