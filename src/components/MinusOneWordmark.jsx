import React, { useEffect, useRef } from "react";

/**
 * Minimalist "− one" brand mark:
 *   1. Solid rectangular horizontal minus bar
 *   2. Lowercase geometric sans-serif "one"
 *
 * When `animated` is true, plays the 3-stage sequence:
 *   Stage 1: Minus symbol expands symmetrically from center
 *   Stage 2: Particles converge left-to-right to form "one" alongside a light sweep
 *   Stage 3: Crisp pure-white "− one" with subtle breathing halo
 */
export default function MinusOneWordmark({
  size = "hero",
  animated = false,
  compact = false,
  className = "",
}) {
  const wordRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!animated || compact) return;
    const wordEl = wordRef.current;
    const canvas = canvasRef.current;
    if (!wordEl || !canvas) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) return;

    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let disposed = false;
    let animId = null;

    const padX = 56;
    const padY = 44;
    let boxW = 0;
    let boxH = 0;
    let canvasW = 0;
    let canvasH = 0;
    let dpr = 1;
    let particles = [];

    const buildParticles = () => {
      const rect = wordEl.getBoundingClientRect();
      boxW = Math.max(40, Math.round(rect.width));
      boxH = Math.max(24, Math.round(rect.height));
      canvasW = boxW + padX * 2;
      canvasH = boxH + padY * 2;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      canvas.width = Math.floor(canvasW * dpr);
      canvas.height = Math.floor(canvasH * dpr);
      canvas.style.width = `${canvasW}px`;
      canvas.style.height = `${canvasH}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const style = window.getComputedStyle(wordEl);
      const off = document.createElement("canvas");
      off.width = boxW;
      off.height = boxH;
      const octx = off.getContext("2d");
      if (!octx) return;

      octx.clearRect(0, 0, boxW, boxH);
      octx.fillStyle = "#ffffff";
      octx.textAlign = "left";
      octx.textBaseline = "alphabetic";
      octx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

      const metrics = octx.measureText("one");
      const ascent = metrics.actualBoundingBoxAscent || boxH * 0.72;
      const descent = metrics.actualBoundingBoxDescent || boxH * 0.14;
      const baselineY = (boxH + ascent - descent) * 0.5;
      octx.fillText("one", 0, baselineY);

      const img = octx.getImageData(0, 0, boxW, boxH).data;
      const step = Math.max(3, Math.round(boxW / 58));
      const sampled = [];

      for (let y = 0; y < boxH; y += step) {
        for (let x = 0; x < boxW; x += step) {
          const alpha = img[(y * boxW + x) * 4 + 3];
          if (alpha > 85) {
            const tx = padX + x + (Math.random() - 0.5) * 1.4;
            const ty = padY + y + (Math.random() - 0.5) * 1.4;
            const normX = x / Math.max(1, boxW);
            const angle = Math.random() * Math.PI * 2;
            const spread = 24 + Math.random() * 44;
            sampled.push({
              sx: tx - 26 + Math.cos(angle) * spread * 0.85,
              sy: ty + Math.sin(angle) * spread,
              tx,
              ty,
              normX,
              r: 0.9 + Math.random() * 1.25,
              phase: Math.random() * Math.PI * 2,
              cyanTint: Math.random() < 0.24,
            });
          }
        }
      }

      // Cap particle count for consistent 60fps
      if (sampled.length > 220) {
        const stride = sampled.length / 220;
        const trimmed = [];
        for (let i = 0; i < 220; i++) {
          trimmed.push(sampled[Math.floor(i * stride)]);
        }
        particles = trimmed;
      } else {
        particles = sampled;
      }
    };

    const startTime = performance.now();
    const initTimer = window.setTimeout(() => {
      if (disposed) return;
      buildParticles();
      if (document.fonts && typeof document.fonts.ready?.then === "function") {
        document.fonts.ready.then(() => {
          if (!disposed) buildParticles();
        });
      }
    }, 30);

    const render = (now) => {
      animId = null;
      if (disposed) return;

      const elapsed = now - startTime;
      // Stop cleanly once Stage 3 solidifies (~2750ms)
      if (elapsed > 2750) {
        ctx.clearRect(0, 0, canvasW, canvasH);
        return;
      }

      if (particles.length > 0 && canvasW > 0) {
        ctx.clearRect(0, 0, canvasW, canvasH);

        // Overall particle envelope: gentle swirl in Stage 1, peak in Stage 2, dissolve in Stage 3
        let envAlpha = 1;
        if (elapsed < 450) {
          envAlpha = elapsed / 450;
        } else if (elapsed > 2100) {
          envAlpha = Math.max(0, 1 - (elapsed - 2100) / 650);
        }

        if (envAlpha > 0.01) {
          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            // Left-to-right staggered convergence (Stage 2: ~850ms to ~2200ms)
            const pStart = 780 + p.normX * 420;
            const pDur = 980;
            let rawT = 0;
            if (elapsed > pStart) {
              rawT = Math.min(1, (elapsed - pStart) / pDur);
            }

            // Smooth ease-out-cubic convergence
            const eased = 1 - Math.pow(1 - rawT, 3);
            const driftAmt = (1 - eased) * 5.5;
            const swirlX = Math.cos(p.phase + elapsed * 0.0028) * driftAmt;
            const swirlY = Math.sin(p.phase + elapsed * 0.0024) * driftAmt;

            const x = p.sx + (p.tx - p.sx) * eased + swirlX;
            const y = p.sy + (p.ty - p.sy) * eased + swirlY;

            // Brighten as particles lock onto the letterforms, then fade out cleanly
            const stagePresence =
              elapsed < 780
                ? 0.22 + (elapsed / 780) * 0.28
                : 0.5 + 0.5 * Math.sin(Math.min(1, rawT) * Math.PI * 0.85);
            const alpha = Math.min(0.92, envAlpha * stagePresence);

            ctx.fillStyle = p.cyanTint
              ? `rgba(186, 230, 253, ${alpha.toFixed(3)})`
              : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(x, y, p.r * (1.15 - eased * 0.2), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (!disposed) {
        animId = window.requestAnimationFrame(render);
      }
    };

    animId = window.requestAnimationFrame(render);

    return () => {
      disposed = true;
      window.clearTimeout(initTimer);
      if (animId !== null) {
        window.cancelAnimationFrame(animId);
        animId = null;
      }
    };
  }, [animated, compact]);

  const sizeClass =
    size === "hero" || size === "lg"
      ? "mo-ref-logo-hero"
      : size === "xs"
      ? "mo-ref-logo-xs"
      : "mo-ref-logo-sm";

  return (
    <span
      className={`mo-ref-logo ${animated ? "mo-ref-logo-animated" : ""} ${sizeClass} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`mo-ref-bar ${animated ? "mo-ref-bar-animated" : ""}`}
      />
      {!compact && (
        <span className="relative inline-block">
          <span
            ref={wordRef}
            className={`mo-ref-word ${animated ? "mo-ref-word-animated" : ""}`}
          >
            one
          </span>
          {animated && (
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute -top-[44px] -left-[56px] z-10"
            />
          )}
        </span>
      )}
    </span>
  );
}
