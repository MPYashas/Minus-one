import React, { useMemo } from "react";

// Deterministic Mulberry32 PRNG so dots never shift between renders
function createSeededRandom(seed) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const StaticDotBackground = () => {
  const dots = useMemo(() => {
    const rand = createSeededRandom(42107);
    const count = 400; // Dense preset
    const width = 1440;
    const height = 900;

    return Array.from({ length: count }, (_, i) => {
      const isTeal = rand() < 0.15;
      return {
        id: i,
        cx: Number((rand() * width).toFixed(1)),
        cy: Number((rand() * height).toFixed(1)),
        r: Number((0.7 + rand() * 1.1).toFixed(2)), // 0.7px - 1.8px
        fill: isTeal ? "#2EA09E" : "#CBD5E1",
        opacity: Number((0.04 + rand() * 0.18).toFixed(2)), // 0.04 - 0.22
      };
    });
  }, []);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 h-screen w-screen overflow-hidden pointer-events-none select-none bg-[#0B0F14]"
    >
      {/* Subtle static ambient radial glow */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 42%, rgba(46, 160, 158, 0.07) 0%, rgba(16, 24, 32, 0.18) 42%, rgba(11, 15, 20, 0) 72%)",
        }}
      />

      {/* Deterministic random dot field (non-grid) */}
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        {dots.map((dot) => (
          <circle
            key={dot.id}
            cx={dot.cx}
            cy={dot.cy}
            r={dot.r}
            fill={dot.fill}
            opacity={dot.opacity}
          />
        ))}
      </svg>

      {/* Ultra-subtle static noise grain */}
      <svg
        className="absolute inset-0 h-full w-full opacity-[0.03]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <filter id="minusone-noise">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.85"
            numOctaves="2"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#minusone-noise)" />
      </svg>

      {/* Soft radial edge vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at center, rgba(11, 15, 20, 0) 45%, rgba(11, 15, 20, 0.72) 100%)",
        }}
      />
    </div>
  );
};

export default StaticDotBackground;
