import React, { useEffect, useRef } from "react";

export default function InteractiveMesh() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let animId = null;

    const cursor = {
      x: -9999,
      y: -9999,
      active: false,
      rippleRadius: 0,
      rippleAlpha: 0,
    };

    const computeCount = () => {
      const area = width * height;
      const base = Math.round(area / 21000);
      const cores = navigator.hardwareConcurrency || 4;
      const cap = cores <= 4 ? 54 : 78;
      return Math.max(28, Math.min(cap, base));
    };

    let nodes = [];
    const initNodes = () => {
      const count = computeCount();
      nodes = Array.from({ length: count }, () => {
        const depth = 0.45 + Math.random() * 0.55;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.38 * depth,
          vy: (Math.random() - 0.5) * 0.38 * depth,
          baseRadius: 1.2 + depth * 1.45,
          depth,
          phase: Math.random() * Math.PI * 2,
        };
      });
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initNodes();
    };

    resize();

    const onMouseMove = (e) => {
      if (isCoarsePointer || reducedMotion) return;
      const dx = e.clientX - cursor.x;
      const dy = e.clientY - cursor.y;
      if (Math.hypot(dx, dy) > 42 && cursor.active) {
        cursor.rippleRadius = 12;
        cursor.rippleAlpha = 0.28;
      }
      cursor.x = e.clientX;
      cursor.y = e.clientY;
      cursor.active = true;
    };

    const onMouseLeave = () => {
      cursor.active = false;
    };

    const maxDist = 170;
    const cursorRadius = 210;

    const renderFrame = () => {
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i];
        if (!reducedMotion) {
          p.phase += 0.009 * p.depth;
          p.x += p.vx + Math.cos(p.phase) * 0.09 * p.depth;
          p.y += p.vy + Math.sin(p.phase) * 0.09 * p.depth;

          if (cursor.active && !isCoarsePointer) {
            const dx = cursor.x - p.x;
            const dy = cursor.y - p.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < cursorRadius) {
              const force = (1 - dist / cursorRadius) * 0.026 * p.depth;
              p.x += dx * force;
              p.y += dy * force;
            }
          }

          if (p.x < -20) p.x = width + 20;
          else if (p.x > width + 20) p.x = -20;
          if (p.y < -20) p.y = height + 20;
          else if (p.y > height + 20) p.y = -20;
        }
      }

      ctx.lineWidth = 0.9;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const closeness = 1 - dist / maxDist;
            let boost = 0;
            if (cursor.active && !isCoarsePointer) {
              const midX = (a.x + b.x) * 0.5;
              const midY = (a.y + b.y) * 0.5;
              const cDist = Math.hypot(cursor.x - midX, cursor.y - midY);
              if (cDist < cursorRadius) {
                boost = (1 - cDist / cursorRadius) * 0.3;
              }
            }
            const alpha = closeness * 0.24 * ((a.depth + b.depth) * 0.5) + boost;
            ctx.strokeStyle = boost > 0.05
              ? `rgba(169, 184, 194, ${Math.min(0.45, alpha)})`
              : `rgba(52, 73, 86, ${Math.min(0.42, alpha * 1.65)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      if (cursor.active && !isCoarsePointer && !reducedMotion) {
        for (let i = 0; i < nodes.length; i++) {
          const p = nodes[i];
          const d = Math.hypot(cursor.x - p.x, cursor.y - p.y);
          if (d < cursorRadius * 0.85) {
            const alpha = (1 - d / (cursorRadius * 0.85)) * 0.28;
            ctx.strokeStyle = `rgba(169, 184, 194, ${alpha})`;
            ctx.beginPath();
            ctx.moveTo(cursor.x, cursor.y);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
          }
        }

        if (cursor.rippleAlpha > 0.01) {
          cursor.rippleRadius += 2.3;
          cursor.rippleAlpha *= 0.94;
          ctx.strokeStyle = `rgba(169, 184, 194, ${cursor.rippleAlpha})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cursor.x, cursor.y, cursor.rippleRadius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i];
        let near = 0;
        if (cursor.active && !isCoarsePointer) {
          const d = Math.hypot(cursor.x - p.x, cursor.y - p.y);
          if (d < cursorRadius) near = 1 - d / cursorRadius;
        }
        const radius = p.baseRadius + near * 1.1;
        const alpha = 0.24 * p.depth + near * 0.4;

        if (near > 0.15 || p.depth > 0.8) {
          ctx.fillStyle = `rgba(169, 184, 194, ${Math.min(0.16, alpha * 0.25)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = near > 0.2
          ? `rgba(255, 243, 229, ${Math.min(0.65, alpha)})`
          : `rgba(169, 184, 194, ${Math.min(0.46, alpha)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reducedMotion && !document.hidden) {
        animId = window.requestAnimationFrame(renderFrame);
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !reducedMotion && !animId) {
        animId = window.requestAnimationFrame(renderFrame);
      } else if (document.hidden && animId) {
        window.cancelAnimationFrame(animId);
        animId = null;
      }
    };

    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("mouseleave", onMouseLeave);
    document.addEventListener("visibilitychange", onVisibility);

    if (reducedMotion) {
      renderFrame();
    } else {
      animId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      if (animId) window.cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseleave", onMouseLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}
