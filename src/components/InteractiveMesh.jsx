import React, { useEffect, useRef } from "react";

// Precomputed quantized RGBA palettes to avoid per-frame string allocations
const BASE_EDGE_STEPS = 6;
const BASE_EDGE_COLORS = Array.from({ length: BASE_EDGE_STEPS }, (_, i) => {
  const alpha = (0.12 + (i / (BASE_EDGE_STEPS - 1)) * 0.34).toFixed(3);
  return `rgba(79, 104, 120, ${alpha})`;
});

const BOOST_EDGE_STEPS = 6;
const BOOST_EDGE_COLORS = Array.from({ length: BOOST_EDGE_STEPS }, (_, i) => {
  const alpha = (0.14 + (i / (BOOST_EDGE_STEPS - 1)) * 0.34).toFixed(3);
  return `rgba(169, 184, 194, ${alpha})`;
});

const SPOKE_STEPS = 5;
const SPOKE_COLORS = Array.from({ length: SPOKE_STEPS }, (_, i) => {
  const alpha = (0.08 + (i / (SPOKE_STEPS - 1)) * 0.28).toFixed(3);
  return `rgba(103, 232, 249, ${alpha})`;
});

const HALO_STEPS = 4;
const HALO_COLORS = Array.from({ length: HALO_STEPS }, (_, i) => {
  const alpha = (0.06 + (i / (HALO_STEPS - 1)) * 0.14).toFixed(3);
  return `rgba(45, 212, 191, ${alpha})`;
});

const CORE_STEPS = 5;
const CORE_COLORS = Array.from({ length: CORE_STEPS }, (_, i) => {
  const alpha = (0.18 + (i / (CORE_STEPS - 1)) * 0.38).toFixed(3);
  return `rgba(169, 184, 194, ${alpha})`;
});

const WARM_STEPS = 4;
const WARM_COLORS = Array.from({ length: WARM_STEPS }, (_, i) => {
  const alpha = (0.32 + (i / (WARM_STEPS - 1)) * 0.34).toFixed(3);
  return `rgba(165, 243, 252, ${alpha})`;
});

const INTRO_BOOST_COLORS = Array.from({ length: BOOST_EDGE_STEPS }, (_, i) => {
  const alpha = (0.08 + (i / (BOOST_EDGE_STEPS - 1)) * 0.26).toFixed(3);
  return `rgba(56, 189, 248, ${alpha})`;
});

function createBucketBuffers(count) {
  return Array.from({ length: count }, () => []);
}

export default function InteractiveMesh({ performanceMode = "normal" }) {
  const canvasRef = useRef(null);
  const modeRef = useRef(performanceMode);
  const modeChangedRef = useRef(false);

  useEffect(() => {
    if (modeRef.current !== performanceMode) {
      modeRef.current = performanceMode;
      modeChangedRef.current = true;
    }
  }, [performanceMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;

    let disposed = false;
    let animId = null;
    let resizeTimer = null;
    let lastTimestamp = 0;
    let lastDrawTimestamp = 0;
    let graphBusyUntil = 0;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = 1;
    let graphBlend = modeRef.current === "graph" ? 1 : 0;
    let introReveal = modeRef.current === "intro" ? 0.04 : 1;
    let wavePhase = 0;
    let parallaxX = 0;
    let parallaxY = 0;

    const cursor = {
      x: -9999,
      y: -9999,
      targetX: -9999,
      targetY: -9999,
      active: false,
      rippleRadius: 0,
      rippleAlpha: 0,
      rippleX: -9999,
      rippleY: -9999,
    };

    const computeBaseCount = (w, h) => {
      const area = w * h;
      const base = Math.round(area / 23000);
      const cores = navigator.hardwareConcurrency || 4;
      const mem = navigator.deviceMemory || 8;
      let cap = cores <= 4 ? 48 : cores <= 8 ? 64 : 74;
      if (mem <= 4) cap = Math.min(cap, 44);
      return Math.max(24, Math.min(cap, base));
    };

    const makeNode = (w, h) => {
      const depth = 0.45 + Math.random() * 0.55;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.36 * depth,
        vy: (Math.random() - 0.5) * 0.36 * depth,
        baseRadius: 1.2 + depth * 1.4,
        depth,
        phase: Math.random() * Math.PI * 2,
        near: 0,
        linkCount: 0,
      };
    };

    let nodes = [];
    const syncNodeCount = (targetCount, w, h, prevW, prevH) => {
      if (nodes.length === 0) {
        nodes = Array.from({ length: targetCount }, () => makeNode(w, h));
        return;
      }
      const scaleX = prevW > 0 ? w / prevW : 1;
      const scaleY = prevH > 0 ? h / prevH : 1;
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].x = Math.max(-18, Math.min(w + 18, nodes[i].x * scaleX));
        nodes[i].y = Math.max(-18, Math.min(h + 18, nodes[i].y * scaleY));
      }
      while (nodes.length < targetCount) {
        nodes.push(makeNode(w, h));
      }
      if (nodes.length > targetCount) {
        nodes.length = targetCount;
      }
    };

    const applyCanvasSize = (forceNodeSync = false) => {
      const nextW = document.documentElement?.clientWidth || window.innerWidth;
      const nextH = document.documentElement?.clientHeight || window.innerHeight;
      const isGraph = modeRef.current === "graph";
      const targetDpr = isGraph ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const pixelW = Math.max(1, Math.round(nextW * targetDpr));
      const pixelH = Math.max(1, Math.round(nextH * targetDpr));

      const sizeChanged =
        pixelW !== canvas.width ||
        pixelH !== canvas.height ||
        nextW !== width ||
        nextH !== height ||
        targetDpr !== dpr;

      if (!sizeChanged && !forceNodeSync) return false;

      const prevW = width;
      const prevH = height;
      width = nextW;
      height = nextH;
      dpr = targetDpr;

      if (canvas.width !== pixelW) canvas.width = pixelW;
      if (canvas.height !== pixelH) canvas.height = pixelH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      syncNodeCount(computeBaseCount(width, height), width, height, prevW, prevH);
      return true;
    };

    // Preallocated bucket buffers (stores flat [x1, y1, x2, y2] or [x, y, r])
    const baseBuckets = createBucketBuffers(BASE_EDGE_STEPS);
    const boostBuckets = createBucketBuffers(BOOST_EDGE_STEPS);
    const spokeBuckets = createBucketBuffers(SPOKE_STEPS);
    const haloBuckets = createBucketBuffers(HALO_STEPS);
    const coreBuckets = createBucketBuffers(CORE_STEPS);
    const warmBuckets = createBucketBuffers(WARM_STEPS);

    const clearBuckets = () => {
      for (let i = 0; i < BASE_EDGE_STEPS; i++) baseBuckets[i].length = 0;
      for (let i = 0; i < BOOST_EDGE_STEPS; i++) boostBuckets[i].length = 0;
      for (let i = 0; i < SPOKE_STEPS; i++) spokeBuckets[i].length = 0;
      for (let i = 0; i < HALO_STEPS; i++) haloBuckets[i].length = 0;
      for (let i = 0; i < CORE_STEPS; i++) coreBuckets[i].length = 0;
      for (let i = 0; i < WARM_STEPS; i++) warmBuckets[i].length = 0;
    };

    const drawFrame = (dtSec) => {
      const currentMode = modeRef.current;
      const targetBlend = currentMode === "graph" ? 1 : 0;
      if (Math.abs(targetBlend - graphBlend) < 0.01) {
        graphBlend = targetBlend;
      } else {
        const blendRate = 1 - Math.exp(-8 * dtSec);
        graphBlend += (targetBlend - graphBlend) * blendRate;
      }

      const targetReveal = currentMode === "intro" ? 0.72 : 1;
      if (Math.abs(targetReveal - introReveal) < 0.01) {
        introReveal = targetReveal;
      } else {
        const revealSpeed = currentMode === "intro" ? 1.55 : 3.2;
        introReveal += (targetReveal - introReveal) * (1 - Math.exp(-revealSpeed * dtSec));
      }

      const isGraphActive = graphBlend > 0.5;
      const totalNodes = nodes.length;
      const minGraphNodes = Math.max(14, Math.round(totalNodes * 0.42));
      const activeCount = Math.round(totalNodes - (totalNodes - minGraphNodes) * graphBlend);

      const dragBoost = currentMode === "drag" ? 1.45 : currentMode === "complete" ? 1.25 : 1;
      const motionScale = (1 - graphBlend * 0.55) * (currentMode === "intro" ? 0.78 : dragBoost);
      const dtFrames = Math.min(2.4, Math.max(0.4, dtSec * 60));

      // Smooth, responsive cursor & parallax interpolation
      if (cursor.active && !isCoarsePointer && !reducedMotion) {
        const follow = 1 - Math.exp(-22 * dtSec);
        cursor.x += (cursor.targetX - cursor.x) * follow;
        cursor.y += (cursor.targetY - cursor.y) * follow;
        const targetPx = ((cursor.x - width * 0.5) / Math.max(1, width)) * 22 * (1 - graphBlend * 0.7);
        const targetPy = ((cursor.y - height * 0.5) / Math.max(1, height)) * 22 * (1 - graphBlend * 0.7);
        parallaxX += (targetPx - parallaxX) * follow;
        parallaxY += (targetPy - parallaxY) * follow;
      } else if (!reducedMotion) {
        const decay = 1 - Math.exp(-4 * dtSec);
        parallaxX *= 1 - decay;
        parallaxY *= 1 - decay;
      }

      if (!reducedMotion) {
        wavePhase = (wavePhase + dtSec * 1.15) % (Math.PI * 2);
      }

      const maxDist = (172 - graphBlend * 44) * (currentMode === "drag" || currentMode === "complete" ? 1.14 : 1);
      const maxDistSq = maxDist * maxDist;
      const invMaxDist = 1 / maxDist;
      const maxLinksPerNode = isGraphActive ? 2 : 5;

      const cursorRadius = (230 - graphBlend * 85) * (currentMode === "drag" ? 1.2 : 1);
      const cursorRadiusSq = cursorRadius * cursorRadius;
      const invCursorRadius = 1 / cursorRadius;
      const repelRadius = 56;
      const cursorActive = cursor.active && !isCoarsePointer && !reducedMotion;
      const cx = cursor.x;
      const cy = cursor.y;
      const forceScale = (0.042 - graphBlend * 0.028) * dtFrames;

      // 1. Update particles (ambient drift + wave + gentle attraction / close repulsion)
      for (let i = 0; i < activeCount; i++) {
        const p = nodes[i];
        p.linkCount = 0;
        p.near = 0;

        if (!reducedMotion) {
          p.phase += 0.01 * p.depth * motionScale * dtFrames;
          p.x += (p.vx + Math.cos(p.phase) * 0.1 * p.depth) * motionScale * dtFrames;
          p.y += (p.vy + Math.sin(p.phase) * 0.1 * p.depth) * motionScale * dtFrames;

          if (cursorActive) {
            const px = p.x + parallaxX * p.depth;
            const py = p.y + parallaxY * p.depth;
            const dx = cx - px;
            const dy = cy - py;
            if (Math.abs(dx) < cursorRadius && Math.abs(dy) < cursorRadius) {
              const distSq = dx * dx + dy * dy;
              if (distSq > 1 && distSq < cursorRadiusSq) {
                const dist = Math.sqrt(distSq);
                const near = 1 - dist * invCursorRadius;
                p.near = near;
                if (dist < repelRadius) {
                  // Gentle close-range repulsion so particles orbit instead of clumping
                  const repel = ((repelRadius - dist) / repelRadius) * forceScale * 1.45 * p.depth;
                  p.x -= dx * repel;
                  p.y -= dy * repel;
                } else {
                  const force = near * forceScale * p.depth;
                  p.x += dx * force;
                  p.y += dy * force;
                }
              }
            }
          }

          if (p.x < -18) p.x = width + 18;
          else if (p.x > width + 18) p.x = -18;
          if (p.y < -18) p.y = height + 18;
          else if (p.y > height + 18) p.y = -18;
        }
      }

      clearBuckets();

      // 2. Collect edges into quantized style buckets (early bbox + squared dist + degree cap)
      const spokeRadius = cursorRadius * 0.84;
      const spokeRadiusSq = spokeRadius * spokeRadius;
      const invSpokeRadius = 1 / spokeRadius;
      const showSpokes = cursorActive && graphBlend < 0.85;

      for (let i = 0; i < activeCount; i++) {
        const a = nodes[i];

        if (showSpokes && a.near > 0) {
          const dx = cx - a.x;
          const dy = cy - a.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < spokeRadiusSq) {
            const closeness = 1 - Math.sqrt(distSq) * invSpokeRadius;
            const weight = closeness * (1 - graphBlend * 0.85);
            const idx = Math.min(SPOKE_STEPS - 1, Math.floor(weight * SPOKE_STEPS));
            spokeBuckets[idx].push(cx, cy, a.x, a.y);
          }
        }

        if (a.linkCount >= maxLinksPerNode) continue;

        for (let j = i + 1; j < activeCount; j++) {
          const b = nodes[j];
          if (b.linkCount >= maxLinksPerNode) continue;

          const dx = a.x - b.x;
          if (dx > maxDist || dx < -maxDist) continue;
          const dy = a.y - b.y;
          if (dy > maxDist || dy < -maxDist) continue;

          const distSq = dx * dx + dy * dy;
          if (distSq >= maxDistSq) continue;

          a.linkCount++;
          b.linkCount++;

          const closeness = 1 - Math.sqrt(distSq) * invMaxDist;
          let boost = 0;

          if (cursorActive && graphBlend < 0.9) {
            const midX = (a.x + b.x) * 0.5;
            const midY = (a.y + b.y) * 0.5;
            const cdx = cx - midX;
            const cdy = cy - midY;
            if (Math.abs(cdx) < cursorRadius && Math.abs(cdy) < cursorRadius) {
              const cDistSq = cdx * cdx + cdy * cdy;
              if (cDistSq < cursorRadiusSq) {
                boost = (1 - Math.sqrt(cDistSq) * invCursorRadius) * (1 - graphBlend * 0.8);
              }
            }
          }

          const depthAvg = (a.depth + b.depth) * 0.5;
          const wavePulse = reducedMotion
            ? 0
            : Math.max(0, Math.sin(wavePhase - (a.x + a.y) * 0.004)) * 0.18 * (1 - graphBlend);
          const intensity = Math.min(1, closeness * depthAvg * (1 - graphBlend * 0.25) + wavePulse);
          const ax = a.x + parallaxX * a.depth;
          const ay = a.y + parallaxY * a.depth;
          const bx = b.x + parallaxX * b.depth;
          const by = b.y + parallaxY * b.depth;

          if (boost > 0.14) {
            const combined = Math.min(0.99, intensity * 0.55 + boost * 0.65);
            const idx = Math.min(BOOST_EDGE_STEPS - 1, Math.floor(combined * BOOST_EDGE_STEPS));
            boostBuckets[idx].push(ax, ay, bx, by);
          } else {
            const idx = Math.min(BASE_EDGE_STEPS - 1, Math.floor(intensity * BASE_EDGE_STEPS));
            baseBuckets[idx].push(ax, ay, bx, by);
          }

          if (a.linkCount >= maxLinksPerNode) break;
        }
      }

      // 3. Collect particle fills into quantized buckets (with depth parallax)
      const drawHalos = graphBlend < 0.7;
      for (let i = 0; i < activeCount; i++) {
        const p = nodes[i];
        const near = p.near;
        const radius = p.baseRadius + near * (1.15 - graphBlend * 0.6);
        const px = p.x + parallaxX * p.depth;
        const py = p.y + parallaxY * p.depth;

        if (drawHalos && (near > 0.18 || p.depth > 0.82)) {
          const haloWeight = Math.min(0.99, (p.depth * 0.35 + near * 0.65) * (1 - graphBlend));
          const hIdx = Math.min(HALO_STEPS - 1, Math.floor(haloWeight * HALO_STEPS));
          haloBuckets[hIdx].push(px, py, radius * 2.45);
        }

        if (near > 0.2 && graphBlend < 0.9) {
          const wIdx = Math.min(WARM_STEPS - 1, Math.floor(near * WARM_STEPS));
          warmBuckets[wIdx].push(px, py, radius);
        } else {
          const coreWeight = Math.min(0.99, p.depth * (1 - graphBlend * 0.28) + near * 0.35);
          const cIdx = Math.min(CORE_STEPS - 1, Math.floor(coreWeight * CORE_STEPS));
          coreBuckets[cIdx].push(px, py, radius);
        }
      }

      // 4. Batched Canvas Rendering (clear full pixel buffer cleanly)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = introReveal;
      ctx.lineWidth = isGraphActive ? 0.75 : 0.9;

      for (let b = 0; b < BASE_EDGE_STEPS; b++) {
        const coords = baseBuckets[b];
        if (coords.length === 0) continue;
        ctx.strokeStyle = BASE_EDGE_COLORS[b];
        ctx.beginPath();
        for (let k = 0; k < coords.length; k += 4) {
          ctx.moveTo(coords[k], coords[k + 1]);
          ctx.lineTo(coords[k + 2], coords[k + 3]);
        }
        ctx.stroke();
      }

      for (let b = 0; b < BOOST_EDGE_STEPS; b++) {
        const coords = boostBuckets[b];
        if (coords.length === 0) continue;
        ctx.strokeStyle = currentMode === "intro" ? INTRO_BOOST_COLORS[b] : BOOST_EDGE_COLORS[b];
        ctx.beginPath();
        for (let k = 0; k < coords.length; k += 4) {
          ctx.moveTo(coords[k], coords[k + 1]);
          ctx.lineTo(coords[k + 2], coords[k + 3]);
        }
        ctx.stroke();
      }

      if (showSpokes) {
        for (let b = 0; b < SPOKE_STEPS; b++) {
          const coords = spokeBuckets[b];
          if (coords.length === 0) continue;
          ctx.strokeStyle = SPOKE_COLORS[b];
          ctx.beginPath();
          for (let k = 0; k < coords.length; k += 4) {
            ctx.moveTo(coords[k], coords[k + 1]);
            ctx.lineTo(coords[k + 2], coords[k + 3]);
          }
          ctx.stroke();
        }
      }

      // Subtle ripple only in normal mode
      if (cursorActive && graphBlend < 0.4 && cursor.rippleAlpha > 0.015) {
        cursor.rippleRadius += 2.2 * dtFrames;
        cursor.rippleAlpha *= Math.pow(0.94, dtFrames);
        ctx.strokeStyle = `rgba(169, 184, 194, ${(cursor.rippleAlpha * (1 - graphBlend * 2)).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cursor.rippleX, cursor.rippleY, cursor.rippleRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (drawHalos) {
        for (let b = 0; b < HALO_STEPS; b++) {
          const items = haloBuckets[b];
          if (items.length === 0) continue;
          ctx.fillStyle = HALO_COLORS[b];
          ctx.beginPath();
          for (let k = 0; k < items.length; k += 3) {
            const x = items[k];
            const y = items[k + 1];
            const r = items[k + 2];
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }

      for (let b = 0; b < CORE_STEPS; b++) {
        const items = coreBuckets[b];
        if (items.length === 0) continue;
        ctx.fillStyle = CORE_COLORS[b];
        ctx.beginPath();
        for (let k = 0; k < items.length; k += 3) {
          const x = items[k];
          const y = items[k + 1];
          const r = items[k + 2];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }

      for (let b = 0; b < WARM_STEPS; b++) {
        const items = warmBuckets[b];
        if (items.length === 0) continue;
        ctx.fillStyle = WARM_COLORS[b];
        ctx.beginPath();
        for (let k = 0; k < items.length; k += 3) {
          const x = items[k];
          const y = items[k + 1];
          const r = items[k + 2];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }

      ctx.restore();
    };

    const scheduleNext = () => {
      if (disposed || reducedMotion || document.hidden || animId !== null) return;
      animId = window.requestAnimationFrame(tick);
    };

    const tick = (now) => {
      animId = null;
      if (disposed || document.hidden) return;

      if (modeChangedRef.current) {
        modeChangedRef.current = false;
        applyCanvasSize(false);
      }

      if (!lastTimestamp) {
        lastTimestamp = now;
        lastDrawTimestamp = now;
        drawFrame(1 / 60);
        scheduleNext();
        return;
      }

      // Adaptive frame pacing: ~60fps on normal pages, ~30fps on graph pages,
      // and ~20fps briefly during active graph zoom/drag bursts so D3 gets priority.
      const isGraph = modeRef.current === "graph";
      let minInterval = 0;
      if (isGraph) {
        minInterval = now < graphBusyUntil ? 46 : 31;
      }

      const sinceDraw = now - lastDrawTimestamp;
      if (minInterval > 0 && sinceDraw < minInterval) {
        scheduleNext();
        return;
      }

      const dtSec = Math.min(0.05, Math.max(0.004, sinceDraw / 1000));
      lastTimestamp = now;
      lastDrawTimestamp = now;

      drawFrame(dtSec);
      scheduleNext();
    };

    applyCanvasSize(true);

    const onResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        if (!disposed && applyCanvasSize(false) && reducedMotion) {
          drawFrame(1 / 60);
        }
      }, 120);
    };

    const onMouseMove = (e) => {
      if (isCoarsePointer || reducedMotion) return;
      if (!cursor.active) {
        cursor.x = e.clientX;
        cursor.y = e.clientY;
        cursor.targetX = e.clientX;
        cursor.targetY = e.clientY;
        cursor.active = true;
        return;
      }

      const dx = e.clientX - cursor.targetX;
      const dy = e.clientY - cursor.targetY;
      if (modeRef.current !== "graph" && dx * dx + dy * dy > 2400 && cursor.rippleAlpha <= 0.08) {
        cursor.rippleRadius = 12;
        cursor.rippleAlpha = 0.24;
        cursor.rippleX = e.clientX;
        cursor.rippleY = e.clientY;
      }

      cursor.targetX = e.clientX;
      cursor.targetY = e.clientY;
    };

    const onCursorLeave = () => {
      cursor.active = false;
    };

    // Detect active wheel/pointer gestures inside graph canvases to yield frame budget
    const onGraphGesture = (e) => {
      if (modeRef.current !== "graph") return;
      if (e.target && typeof e.target.closest === "function" && e.target.closest(".mo-graph-canvas")) {
        graphBusyUntil = performance.now() + 260;
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (animId !== null) {
          window.cancelAnimationFrame(animId);
          animId = null;
        }
      } else if (!reducedMotion) {
        lastTimestamp = 0;
        lastDrawTimestamp = 0;
        scheduleNext();
      }
    };

    const onPointerDown = (e) => {
      if (isCoarsePointer || reducedMotion || modeRef.current === "graph") return;
      cursor.rippleRadius = 10;
      cursor.rippleAlpha = 0.32;
      cursor.rippleX = e.clientX;
      cursor.rippleY = e.clientY;
    };

    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("wheel", onGraphGesture, { passive: true });
    window.addEventListener("pointerdown", onGraphGesture, { passive: true });
    document.addEventListener("mouseleave", onCursorLeave, { passive: true });
    window.addEventListener("blur", onCursorLeave, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    if (reducedMotion) {
      drawFrame(1 / 60);
    } else {
      scheduleNext();
    }

    return () => {
      disposed = true;
      if (animId !== null) {
        window.cancelAnimationFrame(animId);
        animId = null;
      }
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      window.removeEventListener("resize", onResize);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("wheel", onGraphGesture);
      window.removeEventListener("pointerdown", onGraphGesture);
      document.removeEventListener("mouseleave", onCursorLeave);
      window.removeEventListener("blur", onCursorLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 block h-full w-full"
      style={{ willChange: "transform" }}
    />
  );
}
