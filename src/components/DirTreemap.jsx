import React, { useEffect, useMemo, useRef, useState } from "react";
import { hierarchy, treemap } from "d3";
import { buildTree } from "./DirectoryTree";

const PALETTE = [
  "#232D3A",
  "#171E27",
  "#1D313F",
  "#2D4351",
  "#182936",
  "#3D5463",
];

// Interactive treemap of directory file distribution (d3-hierarchy)
export default function DirTreemap({ files, onSelectDir, height = 220 }) {
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(0);
  const containerRef = useRef(null);

  useEffect(() => {
    const update = () => setWidth(containerRef.current?.clientWidth || 600);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const { leaves, maxCount } = useMemo(() => {
    const root = buildTree(files);
    const h = hierarchy(root, (d) => [...d.dirs.values()])
      .sum(() => 1)
      .each((d) => {
        d.value = d.data.count;
      });
    const dirNodes = [];
    h.each((d) => {
      if (d.depth === 1) dirNodes.push(d);
    });
    return {
      leaves: dirNodes.map((d) => ({
        path: d.data.path,
        name: d.data.name || "root",
        count: d.data.count,
      })),
      maxCount: Math.max(1, ...dirNodes.map((d) => d.data.count)),
    };
  }, [files]);

  const cells = useMemo(() => {
    if (leaves.length === 0 || width === 0) return [];
    const h = hierarchy({ children: leaves }, (d) => d.children).sum((d) =>
      Math.max(1, d.count)
    );
    treemap().size([width, height]).paddingInner(4).round(true)(h);
    return h.leaves().map((d) => ({
      x: d.x0,
      y: d.y0,
      w: d.x1 - d.x0,
      h: d.y1 - d.y0,
      name: d.data.name,
      count: d.data.count,
      path: d.data.path,
    }));
  }, [leaves, height, width]);

  if (leaves.length === 0) {
    return (
      <div className="px-1 py-4 text-xs text-[#6E7681]">
        No subdirectories to visualize.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block"
      >
        {cells.map((c, i) => {
          const intensity = 0.7 + 0.3 * (c.count / maxCount);
          const color = PALETTE[i % PALETTE.length];
          const showLabel = c.w > 72 && c.h > 36;
          const showCount = c.w > 48 && c.h > 20;
          const isHovered = hover === c;
          return (
            <g
              key={c.path}
              data-export-node-id={c.path}
              onMouseEnter={() => setHover(c)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelectDir?.(c.path)}
              style={{ cursor: "pointer" }}
            >
              <rect
                x={c.x}
                y={c.y}
                width={c.w}
                height={c.h}
                rx={10}
                fill={isHovered ? "#232D3A" : color}
                fillOpacity={isHovered ? 1 : intensity}
                stroke={isHovered ? "#E6EDF3" : "#232D3A"}
                strokeWidth={isHovered ? 1.5 : 1}
                style={{ transition: "fill 0.16s ease, fill-opacity 0.16s ease" }}
              />
              {showLabel && (
                <text
                  x={c.x + 12}
                  y={c.y + 22}
                  fill="#E6EDF3"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Inter, sans-serif"
                  style={{ pointerEvents: "none" }}
                >
                  {c.name.length > 16 ? c.name.slice(0, 15) + "…" : c.name}
                </text>
              )}
              {showCount && (
                <text
                  x={c.x + 12}
                  y={c.y + 39}
                  fill="#8B949E"
                  fontSize="11"
                  fontFamily="Inter, sans-serif"
                  style={{ pointerEvents: "none" }}
                >
                  {c.count} file{c.count === 1 ? "" : "s"}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover && (
        <div className="mo-glass-l3 pointer-events-none absolute top-2 right-2 px-3 py-1.5 text-xs text-[#8B949E]">
          <strong className="font-semibold text-[#E6EDF3]">{hover.name}</strong> —{" "}
          {hover.count} file{hover.count === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
}
