import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export const MOTION_TOKENS = {
  iconCrossfade: 150,
  buttonFeedback: 120,
  toggleTransition: 200,
  hoverMagnify: 220,
  cardExpansion: 300,
  panelTransition: 350,
  maskReveal: 450,
  successPulse: 500,
};

const FAMILIARITY_STORAGE_KEY = "mo_familiarity_v1";
const INTENSITY_STORAGE_KEY = "mo_motion_intensity_v1";

// Tier thresholds per interaction key
const REGULAR_THRESHOLD = 3;
const FREQUENT_THRESHOLD = 10;

function safeReadJson(key, fallback) {
  if (typeof window === "undefined" || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getMotionTierForCount(count) {
  if (count >= FREQUENT_THRESHOLD) return "frequent";
  if (count >= REGULAR_THRESHOLD) return "regular";
  return "first-time";
}

export function computeDurationScale({ tier, intensity, prefersReducedMotion }) {
  if (prefersReducedMotion || intensity === "minimal") return 0.15;
  if (intensity === "reduced") return 0.55;
  if (intensity === "full") return 1;
  // "auto": adapt by familiarity tier
  if (tier === "frequent") return 0.4;
  if (tier === "regular") return 0.72;
  return 1;
}

export function getScaledMs(baseMs, scale) {
  return Math.max(0, Math.round(baseMs * scale));
}

const MotionContext = createContext({
  intensity: "auto",
  setIntensity: () => {},
  prefersReducedMotion: false,
  isCoarsePointer: false,
  familiarity: {},
  recordInteraction: () => {},
  getTier: () => "first-time",
  getScale: () => 1,
  getDuration: (baseMs) => baseMs,
});

export function MotionProvider({ children }) {
  const [intensity, setIntensityState] = useState(() => {
    const stored = safeReadJson(INTENSITY_STORAGE_KEY, "auto");
    return ["auto", "full", "reduced", "minimal"].includes(stored) ? stored : "auto";
  });

  const [familiarity, setFamiliarity] = useState(() =>
    safeReadJson(FAMILIARITY_STORAGE_KEY, {})
  );

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const [isCoarsePointer, setIsCoarsePointer] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(pointer: coarse)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pointerMq = window.matchMedia("(pointer: coarse)");

    const onMotionChange = (e) => setPrefersReducedMotion(e.matches);
    const onPointerChange = (e) => setIsCoarsePointer(e.matches);

    motionMq.addEventListener?.("change", onMotionChange);
    pointerMq.addEventListener?.("change", onPointerChange);
    return () => {
      motionMq.removeEventListener?.("change", onMotionChange);
      pointerMq.removeEventListener?.("change", onPointerChange);
    };
  }, []);

  // Sync CSS root attribute & motion scale variable
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const globalScale = computeDurationScale({
      tier: "first-time",
      intensity,
      prefersReducedMotion,
    });
    root.style.setProperty("--mo-motion-scale", String(globalScale));
    root.dataset.moMotion = prefersReducedMotion ? "reduced" : intensity;
  }, [intensity, prefersReducedMotion]);

  const setIntensity = useCallback((next) => {
    const valid = ["auto", "full", "reduced", "minimal"].includes(next) ? next : "auto";
    setIntensityState(valid);
    safeWriteJson(INTENSITY_STORAGE_KEY, valid);
  }, []);

  const recordInteraction = useCallback((key) => {
    if (!key) return;
    setFamiliarity((prev) => {
      const nextCount = Math.min(999, (prev[key] || 0) + 1);
      const next = { ...prev, [key]: nextCount };
      safeWriteJson(FAMILIARITY_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const getTier = useCallback(
    (key) => {
      if (!key) return "first-time";
      return getMotionTierForCount(familiarity[key] || 0);
    },
    [familiarity]
  );

  const getScale = useCallback(
    (key) =>
      computeDurationScale({
        tier: getTier(key),
        intensity,
        prefersReducedMotion,
      }),
    [getTier, intensity, prefersReducedMotion]
  );

  const getDuration = useCallback(
    (baseMs, key) => getScaledMs(baseMs, getScale(key)),
    [getScale]
  );

  const value = useMemo(
    () => ({
      intensity,
      setIntensity,
      prefersReducedMotion,
      isCoarsePointer,
      familiarity,
      recordInteraction,
      getTier,
      getScale,
      getDuration,
    }),
    [
      intensity,
      setIntensity,
      prefersReducedMotion,
      isCoarsePointer,
      familiarity,
      recordInteraction,
      getTier,
      getScale,
      getDuration,
    ]
  );

  return React.createElement(MotionContext.Provider, { value }, children);
}

export function useMotion(interactionKey) {
  const ctx = useContext(MotionContext);
  const tier = interactionKey ? ctx.getTier(interactionKey) : "first-time";
  const scale = interactionKey ? ctx.getScale(interactionKey) : ctx.getScale();
  const track = useCallback(() => {
    if (interactionKey) ctx.recordInteraction(interactionKey);
  }, [ctx, interactionKey]);

  return {
    ...ctx,
    tier,
    scale,
    track,
    isDecorativeEnabled: !ctx.prefersReducedMotion && ctx.intensity !== "minimal" && scale > 0.3,
  };
}

/**
 * Restrained magnetic cursor attraction for primary CTAs & action buttons.
 * Disabled automatically on touch devices and reduced-motion mode.
 */
export function useMagnetic({ enabled = true, strength = 0.22, maxOffset = 6 } = {}) {
  const ref = useRef(null);
  const { prefersReducedMotion, isCoarsePointer, intensity } = useMotion();
  const active = enabled && !prefersReducedMotion && !isCoarsePointer && intensity !== "minimal";

  const onMouseMove = useCallback(
    (e) => {
      if (!active || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-maxOffset, Math.min(maxOffset, (e.clientX - cx) * strength));
      const dy = Math.max(-maxOffset, Math.min(maxOffset, (e.clientY - cy) * strength));
      ref.current.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
    },
    [active, strength, maxOffset]
  );

  const onMouseLeave = useCallback(() => {
    if (!ref.current) return;
    ref.current.style.transform = "";
  }, []);

  return {
    ref,
    magneticProps: active ? { onMouseMove, onMouseLeave } : {},
  };
}

/**
 * Subtle cursor-relative + velocity-aware tilt & spotlight coordinates for showcase/overview cards.
 */
export function useVelocityTilt({ enabled = true, maxDeg = 2.8 } = {}) {
  const ref = useRef(null);
  const lastRef = useRef({ x: 0, y: 0, t: 0 });
  const { prefersReducedMotion, isCoarsePointer, intensity } = useMotion();
  const active = enabled && !prefersReducedMotion && !isCoarsePointer && intensity !== "minimal";

  const onMouseMove = useCallback(
    (e) => {
      if (!active || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const now = performance.now();
      const dt = Math.max(8, now - (lastRef.current.t || now));
      const vx = lastRef.current.t ? (e.clientX - lastRef.current.x) / dt : 0;
      const vy = lastRef.current.t ? (e.clientY - lastRef.current.y) / dt : 0;
      lastRef.current = { x: e.clientX, y: e.clientY, t: now };

      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      const velBoostX = Math.max(-0.8, Math.min(0.8, -vy * 0.45));
      const velBoostY = Math.max(-0.8, Math.min(0.8, vx * 0.45));
      const rx = Math.max(-maxDeg, Math.min(maxDeg, (0.5 - py) * 2 * (maxDeg * 0.78) + velBoostX)).toFixed(2);
      const ry = Math.max(-maxDeg, Math.min(maxDeg, (px - 0.5) * 2 * (maxDeg * 0.78) + velBoostY)).toFixed(2);

      ref.current.style.setProperty("--mo-tilt-rx", `${rx}deg`);
      ref.current.style.setProperty("--mo-tilt-ry", `${ry}deg`);
      ref.current.style.setProperty("--mo-spot-x", `${(px * 100).toFixed(1)}%`);
      ref.current.style.setProperty("--mo-spot-y", `${(py * 100).toFixed(1)}%`);
    },
    [active, maxDeg]
  );

  const onMouseLeave = useCallback(() => {
    lastRef.current = { x: 0, y: 0, t: 0 };
    if (!ref.current) return;
    ref.current.style.setProperty("--mo-tilt-rx", "0deg");
    ref.current.style.setProperty("--mo-tilt-ry", "0deg");
  }, []);

  return {
    ref,
    tiltProps: active ? { onMouseMove, onMouseLeave } : {},
  };
}

/**
 * Triggers a 500ms outward confirmation pulse on an originating element.
 */
export function useSuccessPulse(durationMs = MOTION_TOKENS.successPulse) {
  const [pulsing, setPulsing] = useState(false);
  const timerRef = useRef(null);

  const trigger = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setPulsing(true);
    timerRef.current = window.setTimeout(() => {
      setPulsing(false);
      timerRef.current = null;
    }, durationMs);
  }, [durationMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return { pulsing, trigger };
}
