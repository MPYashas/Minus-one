import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { Search, ZoomIn, ZoomOut, Maximize2, RotateCcw, X, Crosshair, EyeOff } from "lucide-react";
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

const DEP_FILTERS = [
  { id: "all", label: "All Nodes" },
  { id: "internal", label: "Internal Files" },
  { id: "packages", label: "External Packages" },
  { id: "entry", label: "Entry Points" },
];

export default function DependencyGraph({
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
  const [kindFilter, setKindFilter] = useState("all");
  const [hideExternal, setHideExternal] = useState(false);
  const [importanceFilter, setImportanceFilter] = useState("all");
  const [relationshipFilter, setRelationshipFilter] = useState("all");
  const [focusSelected, setFocusSelected] = useState(false);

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
        stats: { files: 0, packages: 0, edges: 0 },
      };
    }

    let nodes = graph.nodes;
    let edges = graph.edges;

    if (kindFilter === "internal") {
      const fileIds = new Set(nodes.filter((n) => n.type === "file").map((n) => n.id));
      nodes = nodes.filter((n) => fileIds.has(n.id));
      edges = edges.filter((e) => fileIds.has(e.source) && fileIds.has(e.target));
    } else if (kindFilter === "packages") {
      const pkgIds = new Set(nodes.filter((n) => n.type === "package").map((n) => n.id));
      const relEdges = edges.filter((e) => pkgIds.has(e.target) || pkgIds.has(e.source));
      const keep = new Set(pkgIds);
      relEdges.forEach((e) => {
        keep.add(e.source);
        keep.add(e.target);
      });
      nodes = nodes.filter((n) => keep.has(n.id));
      edges = relEdges;
    } else if (kindFilter === "entry") {
      const entryIds = new Set(nodes.filter((n) => n.metadata?.is_entry_point).map((n) => n.id));
      const relEdges = edges.filter((e) => entryIds.has(e.source) || entryIds.has(e.target));
      const keep = new Set(entryIds);
      relEdges.forEach((e) => {
        keep.add(e.source);
        keep.add(e.target);
      });
      nodes = nodes.filter((n) => keep.has(n.id));
      edges = relEdges;
    }

    const simplified = simplifyGraphData(nodes, edges, {
      hideExternal,
      importanceFilter,
      relationshipFilter,
      focusSelected,
      selectedNodeId,
      searchQuery: filter,
    });
    nodes = simplified.nodes;
    edges = simplified.edges;

    return {
      filteredNodes: nodes,
      filteredEdges: edges,
      stats: {
        files: nodes.filter((n) => n.type === "file").length,
        packages: nodes.filter((n) => n.type === "package").length,
        edges: edges.length,
      },
    };
  }, [graph, filter, kindFilter, hideExternal, importanceFilter, relationshipFilter, focusSelected, selectedNodeId]);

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
      const tooltip = createTooltip();

      const nodes = filteredNodes.map((n) => ({ ...n, metadata: { ...n.metadata } }));
      const edges = filteredEdges.map((e) => ({ ...e }));

      const connectionCount = {};
      edges.forEach((e) => {
        connectionCount[e.source] = (connectionCount[e.source] || 0) + 1;
        connectionCount[e.target] = (connectionCount[e.target] || 0) + 1;
      });

      const simulation = d3
        .forceSimulation(nodes)
        .alphaDecay(nodes.length > 120 ? 0.032 : 0.0228)
        .force("link", d3.forceLink(edges).id((d) => d.id).distance(110))
        .force("charge", d3.forceManyBody().strength(-195))
        .force("center", d3.forceCenter(width / 2, height / 2))
        .force("collision", d3.forceCollide().radius(28));

      svg
        .append("defs")
        .append("marker")
        .attr("id", "dep-arrow")
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 18)
        .attr("refY", 0)
        .attr("markerWidth", 5.5)
        .attr("markerHeight", 5.5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-4L9,0L0,4")
        .attr("fill", "#A9B8C2")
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
        .attr("stroke", COLORS.imports)
        .attr("stroke-opacity", 0.52)
        .attr("stroke-width", (d) => Math.min(1 + (d.weight || 1) * 0.45, 3.6))
        .attr("marker-end", "url(#dep-arrow)");

      if (animateEdges) {
        link
          .attr("class", "mo-edge-draw")
          .style("animation-delay", (_d, i) => `${Math.min(i * 5, 240)}ms`);
      }

      const node = g
        .append("g")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("data-export-node-id", (d) => d.id)
        .style("cursor", "pointer")
        .call(addDrag(simulation));

      const radiusOf = (d) => {
        const c = connectionCount[d.id] || 1;
        return d.type === "package" ? 9 : 6.5 + Math.min(c * 1.35, 13);
      };

      const isImportant = (d, selId = selectedNodeIdRef.current) =>
        d.id === selId || !!d.metadata?.is_entry_point || (connectionCount[d.id] || 0) >= 6;

      const inner = node.append("g");
      if (animateNodes) {
        inner
          .attr("class", "mo-graph-node-enter")
          .style("animation-delay", (_d, i) => `${Math.min(i * 10, 320)}ms`);
      }

      const halos = inner
        .append("circle")
        .attr("class", (d) => `mo-dep-halo ${animateNodes && isImportant(d) ? "mo-node-pulse" : ""}`)
        .attr("r", (d) => radiusOf(d) + 5.5)
        .attr("fill", "none")
        .attr("stroke", "#FFF3E5")
        .attr("stroke-width", 1.4)
        .attr("stroke-opacity", (d) => (d.id === selectedNodeIdRef.current ? 0.9 : isImportant(d) ? 0.42 : 0))
        .style("pointer-events", "none");

      selectionUpdaterRef.current = (nextSelId) => {
        halos
          .attr("class", (d) => `mo-dep-halo ${animateNodes && isImportant(d, nextSelId) ? "mo-node-pulse" : ""}`)
          .attr("stroke-opacity", (d) => (d.id === nextSelId ? 0.9 : isImportant(d, nextSelId) ? 0.42 : 0));
      };

      inner
        .append("circle")
        .attr("r", radiusOf)
        .attr("fill", (d) => {
          if (d.type === "package") return COLORS.package;
          if (d.metadata?.is_entry_point) return COLORS.entry;
          return COLORS[d.metadata?.layer] || COLORS.file;
        })
        .attr("fill-opacity", 0.92)
        .attr("stroke", "#071721")
        .attr("stroke-width", 1.8);

      inner
        .append("text")
        .text((d) => (d.label.length > 22 ? d.label.slice(0, 20) + "…" : d.label))
        .attr("dy", (d) => radiusOf(d) + 14)
        .attr("text-anchor", "middle")
        .attr("fill", "#FFF3E5")
        .attr("fill-opacity", 0.92)
        .attr("font-family", "Inter, sans-serif")
        .attr("font-size", "10.5px")
        .attr("font-weight", (d) => (d.metadata?.is_entry_point ? "600" : "500"))
        .style("paint-order", "stroke")
        .style("stroke", "#071721")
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

      node
        .on("mouseover", function (event, d) {
          const c = connectionCount[d.id] || 0;
          const conn = computeFallbackConnectivity(d, edges);
          const info =
            d.type === "package"
              ? `<b>${escapeHtml(d.label)}</b><br><span style="color:#A9B8C2">External Package</span><br>Imported by ${c} module${c === 1 ? "" : "s"}`
              : `<b>${escapeHtml(d.label)}</b><br><span style="color:#A9B8C2">Module:</span> ${escapeHtml(d.metadata?.module || d.id)}` +
                `<br><span style="color:#A9B8C2">Connections:</span> ${c}<br><span style="color:#84B59A">${escapeHtml(conn.tier)}</span>${d.metadata?.is_entry_point ? "<br><b>Entry Point</b>" : ""}`;
          showTooltip(tooltip, event, info);

          const adj = neighborSet.get(d.id) || new Set([d.id]);
          node.style("opacity", (n) => (adj.has(n.id) ? 1 : 0.22));
          d3.select(this).select(".mo-dep-halo").attr("stroke-opacity", 0.95);
          link
            .classed("mo-edge-flow", (l) => l.source.id === d.id || l.target.id === d.id)
            .attr("stroke-opacity", (l) => (l.source.id === d.id || l.target.id === d.id ? 0.95 : 0.08))
            .attr("stroke", (l) => (l.source.id === d.id || l.target.id === d.id ? "#FFF3E5" : COLORS.imports));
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
        .on("mouseout", function (_event, d) {
          hideTooltip(tooltip);
          node.style("opacity", 1);
          d3.select(this)
            .select(".mo-dep-halo")
            .attr("stroke-opacity", d.id === selectedNodeIdRef.current ? 0.9 : isImportant(d) ? 0.42 : 0);
          link
            .classed("mo-edge-flow", false)
            .attr("stroke-opacity", 0.52)
            .attr("stroke", COLORS.imports);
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

      const legend = createLegend(
        svg,
        [
          { label: "Source File", color: COLORS.file },
          { label: "External Package", color: COLORS.package },
          { label: "Entry Point", color: COLORS.entry },
        ],
        { x: 24, y: Math.max(88, height - 94) }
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
          legend.attr("transform", `translate(24, ${Math.max(88, nextH - 94)})`);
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
    if (!filteredNodes.some((n) => n.id === focusRequest.nodeId)) {
      if (kindFilter !== "all") setKindFilter("all");
      if (filter) setFilter("");
      return;
    }
    const timer = window.setTimeout(() => {
      controlsRef.current?.focusNode?.(focusRequest.nodeId);
    }, 440);
    return () => window.clearTimeout(timer);
  }, [focusRequest, filteredNodes, kindFilter, filter]);

  if (!graph?.nodes?.length) {
    return (
      <div className="mo-graph-canvas flex h-full items-center justify-center p-6">
        <div className="mo-glass-card max-w-sm px-6 py-8 text-center">
          <div className="text-sm font-semibold text-[#FFF3E5]">No dependencies detected</div>
          <p className="mt-1 text-xs text-[#A9B8C2]">
            This repository has no mapped import edges between files or packages.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mo-graph-canvas relative h-full w-full overflow-hidden">
      {/* Floating controls */}
      <div className="pointer-events-none absolute top-4 right-4 left-4 z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="mo-glass-hud pointer-events-auto flex flex-wrap items-center gap-1.5 px-2.5 py-1.5">
          {DEP_FILTERS.map((f) => {
            const active = kindFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`cursor-pointer rounded-[8px] px-2.5 py-1 text-xs font-medium transition-all ${
                  active
                    ? "bg-[#344956] text-[#FFF3E5] shadow-xs"
                    : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                }`}
              >
                {f.label}
              </button>
            );
          })}
          <span className="hidden h-4 w-px bg-[#344956] sm:inline-block" />
          <span className="hidden px-2 text-[11px] font-medium text-[#8295A2] sm:inline-block">
            {stats.files} files · {stats.packages} pkgs · {stats.edges} edges
          </span>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <div className="mo-glass-hud flex items-center gap-1.5 px-2 py-1">
            <button
              type="button"
              onClick={() => setHideExternal((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-colors ${
                hideExternal
                  ? "bg-[#344956] text-[#FFF3E5]"
                  : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
              }`}
              title="Hide external package dependencies"
            >
              <EyeOff className="h-3 w-3" />
              Hide Ext.
            </button>

            <select
              value={importanceFilter}
              onChange={(e) => setImportanceFilter(e.target.value)}
              aria-label="Filter by connectivity"
              className="cursor-pointer rounded-[6px] bg-[#071721]/80 px-2 py-1 text-[11px] font-medium text-[#FFF3E5] focus:outline-none"
            >
              <option value="all">All Importance</option>
              <option value="moderate_plus">Moderate+ Conn.</option>
              <option value="high_only">High Connectivity</option>
            </select>

            <select
              value={relationshipFilter}
              onChange={(e) => setRelationshipFilter(e.target.value)}
              aria-label="Filter by dependency direction"
              className="cursor-pointer rounded-[6px] bg-[#071721]/80 px-2 py-1 text-[11px] font-medium text-[#FFF3E5] focus:outline-none"
            >
              <option value="all">All Links</option>
              <option value="imports">Imports</option>
              <option value="direct" disabled={!selectedNodeId}>Direct (Selected)</option>
              <option value="indirect" disabled={!selectedNodeId}>Indirect (Selected)</option>
              <option value="incoming" disabled={!selectedNodeId}>Incoming (Selected)</option>
              <option value="outgoing" disabled={!selectedNodeId}>Outgoing (Selected)</option>
            </select>

            {selectedNodeId && (
              <button
                type="button"
                onClick={() => setFocusSelected((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] font-semibold transition-colors ${
                  focusSelected
                    ? "bg-[#344956] text-[#FFF3E5]"
                    : "text-[#A9B8C2] hover:bg-[#263744] hover:text-[#FFF3E5]"
                }`}
                title="Focus on selected node dependencies"
              >
                <Crosshair className="h-3 w-3" />
                Focus
              </button>
            )}
          </div>

          <div className="mo-glass-hud relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#8295A2]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter files or packages…"
              className="w-48 rounded-[10px] bg-transparent py-1.5 pr-7 pl-8 text-xs text-[#FFF3E5] placeholder:text-[#8295A2] focus:outline-none sm:w-56"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-2 cursor-pointer rounded p-0.5 text-[#8295A2] hover:text-[#FFF3E5]"
                aria-label="Clear dependency filter"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mo-glass-hud flex items-center gap-0.5 p-1">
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
              title="Fit to view"
              aria-label="Fit to view"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controlsRef.current?.reheat()}
              className="cursor-pointer rounded-[8px] p-1.5 text-[#A9B8C2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
              title="Re-layout graph"
              aria-label="Re-layout graph"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          <ExportMenu
            getSvg={() => containerRef.current?.querySelector("svg")}
            getGraphData={() => ({ nodes: filteredNodes, edges: filteredEdges })}
            visualizationName="Dependency Graph"
            vizSlug="dependency-graph"
            title="Dependency Graph"
            subtitle={`${stats.files} files · ${stats.packages} external packages · ${stats.edges} edges`}
            disabled={filteredNodes.length === 0}
          />
        </div>
      </div>

      {filteredNodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="mo-glass-card pointer-events-auto px-5 py-4 text-center">
            <div className="text-xs font-semibold text-[#FFF3E5]">
              No dependency nodes match this filter
            </div>
            <button
              type="button"
              onClick={() => {
                setFilter("");
                setKindFilter("all");
              }}
              className="mt-2 cursor-pointer text-xs font-semibold text-[#A9B8C2] underline hover:text-[#FFF3E5]"
            >
              Reset filters
            </button>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute right-4 bottom-4 z-10 hidden rounded-[10px] border border-[#344956] bg-[#0C1E2A]/85 px-3 py-1.5 text-[11px] text-[#8295A2] backdrop-blur-sm sm:block">
        Scroll to zoom · Drag nodes · Hover to trace imports
      </div>

      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
