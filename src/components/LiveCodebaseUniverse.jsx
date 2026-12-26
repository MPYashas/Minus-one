import React, { useMemo, useState } from "react";

const NODE_COLORS = {
  file: { fill: "rgba(96, 165, 250, 0.14)", stroke: "#60A5FA", text: "#E6EDF3" },
  class: { fill: "rgba(167, 139, 250, 0.14)", stroke: "#A78BFA", text: "#E6EDF3" },
  function: { fill: "rgba(45, 212, 191, 0.12)", stroke: "rgba(45, 212, 191, 0.7)", text: "#E6EDF3" },
};

function computeDeterministicLayout(nodes, width, height) {
  if (!nodes.length) return [];
  const cx = width / 2;
  const cy = height / 2;
  const files = nodes.filter((n) => n.kind === "file");
  const symbols = nodes.filter((n) => n.kind !== "file");

  const posMap = new Map();
  const fileRadius = Math.min(width, height) * 0.31;
  files.forEach((f, idx) => {
    const angle = (idx / Math.max(1, files.length)) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * fileRadius;
    const y = cy + Math.sin(angle) * fileRadius;
    posMap.set(f.id, { ...f, x, y, r: f.is_entry_point ? 8.5 : 6.5 });
  });

  // Place symbols near their parent file (or inner ring if parent not in view)
  const symByFile = new Map();
  symbols.forEach((s) => {
    const key = s.file || "__root__";
    if (!symByFile.has(key)) symByFile.set(key, []);
    symByFile.get(key).push(s);
  });

  let orphanIdx = 0;
  symByFile.forEach((list, fileKey) => {
    const parent = posMap.get(fileKey);
    list.forEach((s, i) => {
      if (parent) {
        const spread = ((i - (list.length - 1) / 2) * 0.45) + (parent.y > cy ? 0.6 : -0.6);
        const angle = Math.atan2(parent.y - cy, parent.x - cx) + spread;
        const dist = 34 + (i % 2) * 14;
        const x = Math.max(18, Math.min(width - 18, parent.x + Math.cos(angle) * dist));
        const y = Math.max(18, Math.min(height - 18, parent.y + Math.sin(angle) * dist));
        posMap.set(s.id, { ...s, x, y, r: s.kind === "class" ? 5.5 : 4.2 });
      } else {
        const angle = (orphanIdx++ / Math.max(1, symbols.length)) * Math.PI * 2;
        const rInner = Math.min(width, height) * 0.16;
        posMap.set(s.id, {
          ...s,
          x: cx + Math.cos(angle) * rInner,
          y: cy + Math.sin(angle) * rInner,
          r: s.kind === "class" ? 5.5 : 4.2,
        });
      }
    });
  });

  return Array.from(posMap.values());
}

export default function LiveCodebaseUniverse({
  nodes = [],
  edges = [],
  onNodeClick,
  interactive = false,
}) {
  const [hovered, setHovered] = useState(null);
  const width = 420;
  const height = 220;

  const positioned = useMemo(
    () => computeDeterministicLayout(nodes, width, height),
    [nodes]
  );

  const posById = useMemo(() => {
    const m = new Map();
    positioned.forEach((n) => m.set(n.id, n));
    return m;
  }, [positioned]);

  if (!nodes.length) {
    return (
      <div className="flex h-[220px] flex-col items-center justify-center rounded-[12px] border border-[#232D3A] bg-[#0B0F14] px-4 text-center">
        <div className="h-2.5 w-2.5 animate-pulse rounded-full bg-cyan-300/80 shadow-[0_0_12px_rgba(103,232,249,0.7)]" />
        <p className="mt-2.5 text-xs font-medium text-[#8B949E]">
          Awaiting real file &amp; symbol discoveries…
        </p>
        <p className="mt-0.5 text-[10.5px] text-[#6E7681]">
          Nodes appear progressively as parsing completes
        </p>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-[12px] border border-[#232D3A] bg-[#0B0F14]">
      <div className="flex items-center justify-between border-b border-[#232D3A] px-3 py-1.5 text-[10.5px]">
        <span className="font-semibold tracking-wide text-[#8B949E] uppercase">
          Live Codebase Universe
        </span>
        <div className="flex items-center gap-2.5 text-[10px] text-[#6E7681]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#67E8F9]" />
            Files
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#FCD34D]" />
            Classes
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#2EA09E]" />
            Functions
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[196px] w-full select-none"
        role="img"
        aria-label="Live Codebase Universe visualization"
      >
        {/* Edges */}
        <g>
          {edges.map((e, idx) => {
            const src = posById.get(e.source);
            const tgt = posById.get(e.target);
            if (!src || !tgt) return null;
            const isCall = e.kind === "calls";
            return (
              <line
                key={`${e.source}-${e.target}-${idx}`}
                x1={src.x}
                y1={src.y}
                x2={tgt.x}
                y2={tgt.y}
                stroke={isCall ? "rgba(45, 212, 191, 0.42)" : "rgba(103, 232, 249, 0.25)"}
                strokeWidth={isCall ? 1.15 : 0.9}
                strokeDasharray={e.kind === "defines" ? "2,2" : undefined}
              />
            );
          })}
        </g>

        {/* Nodes */}
        <g>
          {positioned.map((n) => {
            const palette = NODE_COLORS[n.kind] || NODE_COLORS.file;
            const isHover = hovered?.id === n.id;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x}, ${n.y})`}
                onMouseEnter={() => setHovered(n)}
                onMouseLeave={() => setHovered((cur) => (cur?.id === n.id ? null : cur))}
                onClick={(e) => {
                  e.stopPropagation();
                  if (interactive && onNodeClick) onNodeClick(n);
                }}
                style={{ cursor: interactive ? "pointer" : "default" }}
              >
                {n.is_entry_point && (
                  <circle
                    r={n.r + 3.5}
                    fill="none"
                    stroke="rgba(103, 232, 249, 0.45)"
                    strokeWidth={1}
                  />
                )}
                <circle
                  r={isHover ? n.r + 2 : n.r}
                  fill={palette.fill}
                  stroke={palette.stroke}
                  strokeWidth={isHover ? 1.8 : 1.25}
                />
                {(n.kind === "file" || isHover) && (
                  <text
                    y={n.r + 9}
                    textAnchor="middle"
                    fontFamily="JetBrains Mono, monospace"
                    fontSize="7.5"
                    fill={palette.text}
                    opacity={isHover ? 1 : 0.78}
                  >
                    {n.label.slice(0, 16)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {hovered && (
        <div className="pointer-events-none absolute right-2.5 bottom-2.5 max-w-[240px] rounded-[8px] border border-[#232D3A] bg-[#11161D] px-2.5 py-1.5 text-[10.5px] shadow-lg">
          <div className="mo-code truncate font-semibold text-white">{hovered.label}</div>
          <div className="mt-0.5 truncate text-[#8B949E]">
            {hovered.kind}
            {hovered.language ? ` · ${hovered.language}` : ""}
            {hovered.line_start ? ` · L${hovered.line_start}` : ""}
            {hovered.degree ? ` · ${hovered.degree} links` : ""}
          </div>
          {hovered.file && hovered.file !== hovered.label && (
            <div className="mo-code truncate text-[9.5px] text-[#6E7681]">{hovered.file}</div>
          )}
        </div>
      )}
    </div>
  );
}
