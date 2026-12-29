import { useEffect, useRef } from "react";
import gsap from "gsap";

export default function WaveOverlayBackground({ triggerKey }) {
  const path1Ref = useRef(null);
  const path2Ref = useRef(null);
  const isOpenedRef = useRef(false);
  const tlRef = useRef(null);

  useEffect(() => {
    const paths = [path1Ref.current, path2Ref.current].filter(Boolean);
    if (paths.length === 0) return;

    const numPoints = 10;
    const numPaths = paths.length;
    const delayPointsMax = 0.3;
    const delayPerPath = 0.25;
    const pointsDelay = [];
    const allPoints = Array.from({ length: numPaths }, () =>
      Array(numPoints).fill(100)
    );

    const render = () => {
      for (let i = 0; i < numPaths; i++) {
        const path = paths[i];
        const points = allPoints[i];
        const isOpened = isOpenedRef.current;

        let d = isOpened ? `M 0 0 V ${points[0]} C` : `M 0 ${points[0]} C`;
        for (let j = 0; j < numPoints - 1; j++) {
          const p = ((j + 1) / (numPoints - 1)) * 100;
          const cp = p - (1 / (numPoints - 1)) * 100 / 2;
          d += ` ${cp} ${points[j]} ${cp} ${points[j + 1]} ${p} ${points[j + 1]}`;
        }
        d += isOpened ? " V 100 H 0" : " V 0 H 0";
        path.setAttribute("d", d);
      }
    };

    const tl = gsap.timeline({
      onUpdate: render,
      defaults: {
        ease: "power2.inOut",
        duration: 1.4,
      },
    });
    tlRef.current = tl;

    const runToggle = () => {
      tl.progress(0).clear();
      for (let i = 0; i < numPoints; i++) {
        pointsDelay[i] = Math.random() * delayPointsMax;
      }
      for (let i = 0; i < numPaths; i++) {
        const points = allPoints[i];
        const pathDelay =
          delayPerPath * (isOpenedRef.current ? i : numPaths - i - 1);
        for (let j = 0; j < numPoints; j++) {
          const target = isOpenedRef.current ? 100 : 0;
          tl.to(points, { [j]: target }, pointsDelay[j] + pathDelay);
        }
      }
    };

    // Initial gentle sweep on mount
    runToggle();

    // Subtle ambient breathing loop every 14 seconds so it stays alive behind glass islands
    const interval = setInterval(() => {
      if (!tl.isActive()) {
        isOpenedRef.current = !isOpenedRef.current;
        runToggle();
      }
    }, 14000);

    return () => {
      clearInterval(interval);
      tl.kill();
    };
  }, []);

  // Trigger a smooth wave transition whenever the user switches views/pages
  useEffect(() => {
    if (!triggerKey || !tlRef.current || tlRef.current.isActive()) return;
    isOpenedRef.current = !isOpenedRef.current;
  }, [triggerKey]);

  return (
    <svg
      className="shape-overlays"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="minusone-wave-grad-1" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="rgba(46, 160, 158, 0.14)" />
          <stop offset="100%" stopColor="rgba(17, 22, 29, 0.04)" />
        </linearGradient>
        <linearGradient id="minusone-wave-grad-2" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="rgba(23, 30, 39, 0.35)" />
          <stop offset="100%" stopColor="rgba(46, 160, 158, 0.08)" />
        </linearGradient>
      </defs>
      <path ref={path1Ref} className="shape-overlays__path" fill="url(#minusone-wave-grad-2)" />
      <path ref={path2Ref} className="shape-overlays__path" fill="url(#minusone-wave-grad-1)" />
    </svg>
  );
}
