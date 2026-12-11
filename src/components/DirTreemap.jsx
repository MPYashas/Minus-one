import React, { useEffect, useMemo, useRef, useState } from "react";
import { hierarchy, treemap } from "d3";
import { buildTree } from "./DirectoryTree";

const PALETTE = ["#38bdf8", "#818cf8", "#34d399", "#fbbf24", "#f472b6", "#fb923c", "#22d3ee", "#a78bfa"];

// Interactive treemap of directory file distribution (d3-hierarchy)
export default function DirTreemap({ files, onSelectDir, height = 240 }) {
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
      .each((d) => { d.value = d.data.count; });
    // Only directory nodes
    const dirNodes = [];
    h.each((d) => {
      if (d.depth === 1) dirNodes.push(d);
    });
    return {
      leaves: dirNodes.map((d) => ({ path: d.data.path, name: d.data.name || "root", count: d.data.count })),
      maxCount: Math.max(1, ...dirNodes.map((d) => d.data.count)),
    };
  }, [files]);

  const cells = useMemo(() => {
    if (leaves.length === 0 || width === 0) return [];
    const h = hierarchy({ children: leaves }, (d) => d.children)
      .sum((d) => Math.max(1, d.count));
    treemap().size([width, height]).paddingInner(3).round(true)(h);
    return h.leaves().map((d) => ({
      x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0,
      name: d.data.name, count: d.data.count, path: d.data.path,
    }));
  }, [leaves, height, width]);

  if (leaves.length === 0) {
    return (
      <div style={{ color: "#475569", fontSize: "12.5px", padding: "16px 4px" }}>
        No subdirectories to visualize.
      </div>
    );
  }

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%" }}>
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block" }}>
        {cells.map((c, i) => {
          const intensity = 0.18 + 0.5 * (c.count / maxCount);
          const color = PALETTE[i % PALETTE.length];
          const showLabel = c.w > 70 && c.h > 34;
          const showCount = c.w > 44 && c.h > 18;
          return (
            <g
              key={c.path}
              onMouseEnter={() => setHover(c)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelectDir?.(c.path)}
              style={{ cursor: "pointer" }}
            >
              <rect
                x={c.x} y={c.y} width={c.w} height={c.h}
                rx={6}
                fill={color}
                fillOpacity={hover === c ? 0.55 : intensity}
                stroke={hover === c ? color : "transparent"}
                strokeWidth={2}
                style={{ transition: "fill-opacity 0.15s ease" }}
              />
              {showLabel && (
                <text x={c.x + 8} y={c.y + 17} fill="#e2e8f0" fontSize="12" fontWeight="600" style={{ pointerEvents: "none" }}>
                  {c.name.length > 14 ? c.name.slice(0, 13) + "…" : c.name}
                </text>
              )}
              {showCount && (
                <text x={c.x + 8} y={c.y + 32} fill="#94a3b8" fontSize="11" style={{ pointerEvents: "none" }}>
                  {c.count} files
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover && (
        <div style={{
          position: "absolute", top: 4, right: 4,
          background: "#0a1220", border: "1px solid #1e2d45", borderRadius: "8px",
          padding: "6px 12px", fontSize: "12px", color: "#94a3b8", pointerEvents: "none",
        }}>
          <strong style={{ color: "#e2e8f0" }}>{hover.name}</strong> — {hover.count} files
        </div>
      )}
    </div>
  );
}
