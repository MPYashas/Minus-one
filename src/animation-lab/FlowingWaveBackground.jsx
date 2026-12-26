import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

/**
 * Builds a smooth quadratic-midpoint SVG path across [0..100] width.
 * Closes along the bottom edge (y = 100) to form a layered atmospheric wave.
 */
function buildWavePath(points) {
  const n = points.length;
  if (n < 2) return "";
  const step = 100 / (n - 1);

  let d = `M 0 ${points[0].toFixed(2)}`;
  for (let i = 1; i < n - 1; i++) {
    const xi = i * step;
    const yi = points[i];
    const xNext = (i + 1) * step;
    const yNext = points[i + 1];
    const mx = (xi + xNext) / 2;
    const my = (yi + yNext) / 2;
    d += ` Q ${xi.toFixed(2)} ${yi.toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const lastX = (n - 1) * step;
  const lastY = points[n - 1];
  d += ` Q ${lastX.toFixed(2)} ${lastY.toFixed(2)} 100 ${lastY.toFixed(2)}`;
  d += " L 100 100 L 0 100 Z";
  return d;
}

const WAVE_LAYERS = [
  {
    id: "wave-deep",
    gradientId: "mo-grad-deep",
    basePoints: [62, 57, 54, 59, 63, 58, 53, 56, 61],
    amplitude: 5.5,
    duration: 9.5,
    stagger: 0.55,
    opacity: 0.92,
  },
  {
    id: "wave-slate",
    gradientId: "mo-grad-slate",
    basePoints: [68, 63, 66, 71, 65, 60, 64, 69, 66],
    amplitude: 6.2,
    duration: 8.2,
    stagger: 0.48,
    opacity: 0.72,
  },
  {
    id: "wave-luminous",
    gradientId: "mo-grad-luminous",
    basePoints: [74, 69, 65, 70, 75, 69, 64, 68, 73],
    amplitude: 7.0,
    duration: 7.4,
    stagger: 0.42,
    opacity: 0.55,
  },
  {
    id: "wave-shimmer",
    gradientId: "mo-grad-shimmer",
    basePoints: [79, 75, 78, 82, 76, 72, 75, 80, 77],
    amplitude: 5.0,
    duration: 6.6,
    stagger: 0.36,
    opacity: 0.42,
  },
];

/**
 * FlowingWaveBackground
 *
 * Isolated GSAP-driven SVG shape-overlay background.
 * Preserves the exact MinusOne midnight (#071721) & cyan-slate palette.
 */
export default function FlowingWaveBackground({
  reducedMotion = false,
  entranceDelay = 0,
  replayKey = 0,
}) {
  const containerRef = useRef(null);
  const pathRefs = useRef([]);
  const glowRef = useRef(null);
  const [systemReduced, setSystemReduced] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setSystemReduced(mq.matches);
    const handler = (e) => setSystemReduced(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const isReduced = reducedMotion || systemReduced;

  useGSAP(
    () => {
      const paths = pathRefs.current;

      // Always render crisp initial wave geometry
      WAVE_LAYERS.forEach((layer, idx) => {
        const el = paths[idx];
        if (el) {
          el.setAttribute("d", buildWavePath(layer.basePoints));
        }
      });

      if (isReduced) {
        gsap.set(paths, { opacity: (i) => WAVE_LAYERS[i]?.opacity ?? 0.6 });
        if (glowRef.current) {
          gsap.set(glowRef.current, { opacity: 0.75 });
        }
        return;
      }

      // Subtle atmospheric entrance from complete darkness
      gsap.fromTo(
        paths,
        { opacity: 0 },
        {
          opacity: (i) => WAVE_LAYERS[i]?.opacity ?? 0.6,
          duration: 2.0,
          delay: entranceDelay,
          stagger: 0.16,
          ease: "power2.out",
        }
      );

      if (glowRef.current) {
        gsap.fromTo(
          glowRef.current,
          { opacity: 0, scale: 0.94 },
          {
            opacity: 0.85,
            scale: 1,
            duration: 2.4,
            delay: entranceDelay,
            ease: "power2.out",
          }
        );

        // Slow, breathing atmospheric drift on the ambient glow
        gsap.to(glowRef.current, {
          xPercent: 4,
          yPercent: -3,
          duration: 11,
          repeat: -1,
          yoyo: true,
          ease: "sine.inOut",
        });
      }

      // Continuous flowing point-by-point SVG wave timelines
      const updaters = [];

      WAVE_LAYERS.forEach((layer, layerIdx) => {
        const el = paths[layerIdx];
        if (!el) return;

        const livePoints = [...layer.basePoints];

        const updatePath = () => {
          el.setAttribute("d", buildWavePath(livePoints));
        };
        updaters.push(updatePath);

        layer.basePoints.forEach((baseY, ptIdx) => {
          const direction = ptIdx % 2 === 0 ? -1 : 1;
          const phaseOffset = (ptIdx * layer.stagger + layerIdx * 0.9) % layer.duration;

          const tl = gsap.timeline({
            repeat: -1,
            yoyo: true,
            delay: -phaseOffset,
          });

          tl.to(livePoints, {
            [ptIdx]: baseY + direction * layer.amplitude,
            duration: layer.duration / 2,
            ease: "sine.inOut",
          }).to(livePoints, {
            [ptIdx]: baseY - direction * (layer.amplitude * 0.85),
            duration: layer.duration / 2,
            ease: "sine.inOut",
          });
        });
      });

      const updateAllPaths = () => {
        for (let i = 0; i < updaters.length; i++) {
          updaters[i]();
        }
      };

      gsap.ticker.add(updateAllPaths);

      return () => {
        gsap.ticker.remove(updateAllPaths);
      };
    },
    { scope: containerRef, dependencies: [isReduced, replayKey, entranceDelay] }
  );

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#071721]"
    >
      {/* Subtle deep-midnight radial vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 85% 70% at 50% 42%, rgba(12, 30, 42, 0.55) 0%, rgba(7, 23, 33, 0.94) 72%, #050f17 100%)",
        }}
      />

      {/* Atmospheric drifting cyan-slate glow */}
      <div
        ref={glowRef}
        className="absolute -inset-[10%] will-change-transform"
        style={{
          background:
            "radial-gradient(circle at 50% 56%, rgba(34, 211, 238, 0.085) 0%, rgba(56, 189, 248, 0.045) 32%, rgba(13, 26, 47, 0.25) 60%, transparent 78%)",
          filter: "blur(42px)",
        }}
      />

      {/* Flowing SVG shape-overlay waves */}
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="mo-grad-deep" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#091d2b" stopOpacity="0.9" />
            <stop offset="50%" stopColor="#0d2637" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#071721" stopOpacity="0.95" />
          </linearGradient>

          <linearGradient id="mo-grad-slate" x1="0%" y1="0%" x2="100%" y2="80%">
            <stop offset="0%" stopColor="#0e2c3e" stopOpacity="0.7" />
            <stop offset="50%" stopColor="#143a4f" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#0a202e" stopOpacity="0.8" />
          </linearGradient>

          <linearGradient id="mo-grad-luminous" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.03" />
            <stop offset="35%" stopColor="#38bdf8" stopOpacity="0.11" />
            <stop offset="65%" stopColor="#67e8f9" stopOpacity="0.13" />
            <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.04" />
          </linearGradient>

          <linearGradient id="mo-grad-shimmer" x1="15%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.02" />
            <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#0c1e2a" stopOpacity="0.35" />
          </linearGradient>

          <filter id="mo-wave-soft" x="-5%" y="-10%" width="110%" height="120%">
            <feGaussianBlur stdDeviation="0.9" />
          </filter>
        </defs>

        {WAVE_LAYERS.map((layer, idx) => (
          <path
            key={layer.id}
            ref={(el) => {
              pathRefs.current[idx] = el;
            }}
            fill={`url(#${layer.gradientId})`}
            filter={idx >= 2 ? "url(#mo-wave-soft)" : undefined}
            style={{ opacity: isReduced ? layer.opacity : 0 }}
          />
        ))}
      </svg>
    </div>
  );
}
