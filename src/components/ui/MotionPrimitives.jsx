import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { useMotion } from "../../utils/motionSystem";

/**
 * 4.3 Crossfade icons with scale and blur.
 * Pass a distinct `stateKey` whenever the icon changes state.
 */
export function CrossfadeIcon({ stateKey, children, className = "" }) {
  return (
    <span key={stateKey} className={`mo-icon-crossfade ${className}`}>
      {children}
    </span>
  );
}

function easeLead(t) {
  // Fast front-edge acceleration with subtle elastic settle (~1.5% overshoot)
  const c1 = 0.65;
  const c3 = c1 + 1;
  const x = Math.min(1, Math.max(0, t));
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function easeTrail(t) {
  // Delayed rear-edge catch-up with smooth cubic settling
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 2.4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * 4.8 Liquid Tap-pill glide segmented control.
 * Leading edge accelerates ahead (160–200ms) while trailing edge follows with
 * a slight delay (210–270ms), stretching the capsule before settling elastically.
 */
export function SegmentedPillControl({
  options,
  value,
  onChange,
  className = "",
  interactionKey = "segmented_pill",
  size = "sm",
}) {
  const containerRef = useRef(null);
  const pillRef = useRef(null);
  const itemRefs = useRef({});
  const animRef = useRef({
    initialized: false,
    curLeft: 0,
    curRight: 0,
    startLeft: 0,
    startRight: 0,
    targetLeft: 0,
    targetRight: 0,
    startTime: 0,
    movingRight: true,
    rafId: null,
  });
  const { track, getDuration, prefersReducedMotion, intensity } = useMotion(interactionKey);

  const applyPillStyle = useCallback((left, right, opacity = 1) => {
    const pill = pillRef.current;
    if (!pill) return;
    pill.style.transform = `translate3d(${left.toFixed(2)}px, 0, 0)`;
    pill.style.width = `${Math.max(0, right - left).toFixed(2)}px`;
    pill.style.opacity = String(opacity);
  }, []);

  const animateToTarget = useCallback(
    (targetLeft, targetRight, immediate = false) => {
      const state = animRef.current;
      if (state.rafId) {
        window.cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }

      if (
        immediate ||
        !state.initialized ||
        prefersReducedMotion ||
        intensity === "minimal"
      ) {
        state.initialized = true;
        state.curLeft = targetLeft;
        state.curRight = targetRight;
        state.targetLeft = targetLeft;
        state.targetRight = targetRight;
        applyPillStyle(targetLeft, targetRight, 1);
        return;
      }

      state.startLeft = state.curLeft;
      state.startRight = state.curRight;
      state.targetLeft = targetLeft;
      state.targetRight = targetRight;
      state.movingRight = targetLeft >= state.curLeft;
      state.startTime = performance.now();

      const leadDur = Math.max(80, getDuration(175));
      const trailDelay = Math.max(18, getDuration(48));
      const trailDur = Math.max(110, getDuration(235));

      const tick = (now) => {
        const elapsed = now - state.startTime;
        const pLead = Math.min(1, elapsed / leadDur);
        const pTrail = Math.min(1, Math.max(0, elapsed - trailDelay) / trailDur);

        const eLead = easeLead(pLead);
        const eTrail = easeTrail(pTrail);

        if (state.movingRight) {
          state.curRight = state.startRight + (state.targetRight - state.startRight) * eLead;
          state.curLeft = state.startLeft + (state.targetLeft - state.startLeft) * eTrail;
        } else {
          state.curLeft = state.startLeft + (state.targetLeft - state.startLeft) * eLead;
          state.curRight = state.startRight + (state.targetRight - state.startRight) * eTrail;
        }

        // Prevent inverted width during elastic overshoot
        if (state.curRight < state.curLeft + 8) {
          state.curRight = state.curLeft + 8;
        }

        applyPillStyle(state.curLeft, state.curRight, 1);

        if (pLead < 1 || pTrail < 1) {
          state.rafId = window.requestAnimationFrame(tick);
        } else {
          state.curLeft = state.targetLeft;
          state.curRight = state.targetRight;
          state.rafId = null;
          applyPillStyle(state.curLeft, state.curRight, 1);
        }
      };

      state.rafId = window.requestAnimationFrame(tick);
    },
    [applyPillStyle, getDuration, prefersReducedMotion, intensity]
  );

  useLayoutEffect(() => {
    const activeEl = itemRefs.current[value];
    if (!activeEl) return;
    const targetLeft = activeEl.offsetLeft;
    const targetRight = targetLeft + activeEl.offsetWidth;
    animateToTarget(targetLeft, targetRight, !animRef.current.initialized);
  }, [value, options, animateToTarget]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const activeEl = itemRefs.current[value];
      if (!activeEl) return;
      const targetLeft = activeEl.offsetLeft;
      const targetRight = targetLeft + activeEl.offsetWidth;
      animateToTarget(targetLeft, targetRight, true);
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (animRef.current.rafId) {
        window.cancelAnimationFrame(animRef.current.rafId);
      }
    };
  }, [value, animateToTarget]);

  const padClass = size === "md" ? "px-3.5 py-2 text-xs" : "px-3 py-1.5 text-xs";

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative inline-flex flex-wrap items-center gap-1 rounded-[12px] border border-[#232D3A]/70 bg-[#0B0F14]/75 p-1 ${className}`}
    >
      <div
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 left-0 rounded-[9px] border border-[#2EA09E]/65 bg-[#1F2A37] shadow-[0_2px_10px_rgba(2,8,14,0.45)]"
        style={{ opacity: 0, willChange: "transform, width" }}
      />
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              if (el) itemRefs.current[opt.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (opt.id !== value) {
                track();
                onChange?.(opt.id);
              }
            }}
            className={`relative z-10 inline-flex cursor-pointer items-center gap-2 rounded-[9px] font-semibold transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${padClass} ${
              active ? "text-[#E6EDF3]" : "text-[#8B949E] hover:text-[#E6EDF3]"
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={active ? 2.1 : 1.8} />}
            <span>{opt.label}</span>
            {opt.badge != null && (
              <span className="rounded-md bg-[#0B0F14]/65 px-1.5 py-0.5 text-[10px] text-[#8B949E]">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 4.7 Toggle squash switch.
 * Compresses slightly on toggle, animates thumb and track color.
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
  className = "",
  interactionKey = "toggle_switch",
}) {
  const [squashing, setSquashing] = useState(false);
  const { track } = useMotion(interactionKey);

  const handleToggle = () => {
    if (disabled) return;
    track();
    setSquashing(true);
    window.setTimeout(() => setSquashing(false), 210);
    onChange?.(!checked);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={handleToggle}
      className={`inline-flex cursor-pointer items-center gap-2.5 text-left select-none disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-200 ${
          squashing ? "mo-toggle-squash" : ""
        } ${
          checked
            ? "border-cyan-300/55 bg-cyan-500/30 shadow-[0_0_12px_rgba(34,211,238,0.2)]"
            : "border-[#232D3A]/80 bg-[#0B0F14]/90"
        }`}
      >
        <span
          className={`h-3.5 w-3.5 rounded-full transition-transform duration-200 ease-[cubic-bezier(0.34,1.38,0.64,1)] ${
            checked
              ? "translate-x-4 bg-cyan-200 shadow-[0_0_8px_rgba(103,232,249,0.7)]"
              : "translate-x-0 bg-[#8B949E]"
          }`}
        />
      </span>
      {label && <span className="text-xs font-medium text-[#8B949E]">{label}</span>}
    </button>
  );
}

/**
 * 5.3 Hold to confirm for genuinely destructive actions.
 * Supports pointer press-and-hold and keyboard Space/Enter hold.
 */
export function HoldToConfirmButton({
  onConfirm,
  holdDurationMs = 950,
  label = "Hold to Confirm",
  holdingLabel = "Keep holding…",
  confirmedLabel = "Confirmed",
  icon: Icon,
  disabled = false,
  className = "",
}) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const rafRef = useRef(null);
  const startRef = useRef(0);

  const cancelHold = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    setProgress(0);
  }, []);

  const startHold = useCallback(() => {
    if (disabled || holding || confirmed) return;
    setHolding(true);
    startRef.current = performance.now();

    const tick = (now) => {
      const elapsed = now - startRef.current;
      const pct = Math.min(1, elapsed / holdDurationMs);
      setProgress(pct);
      if (pct >= 1) {
        rafRef.current = null;
        setHolding(false);
        setConfirmed(true);
        onConfirm?.();
        window.setTimeout(() => {
          setConfirmed(false);
          setProgress(0);
        }, 700);
      } else {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [disabled, holding, confirmed, holdDurationMs, onConfirm]);

  useEffect(() => {
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          cancelHold();
        }
      }}
      className={`relative inline-flex cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-[10px] border border-rose-500/45 bg-rose-950/45 px-3.5 py-2 text-xs font-semibold text-rose-100 transition-colors hover:border-rose-400/70 hover:bg-rose-950/65 disabled:pointer-events-none disabled:opacity-45 ${
        confirmed ? "mo-success-pulse border-teal-400/70 bg-teal-950/50 text-teal-100" : ""
      } ${className}`}
      aria-label={`${label} (press and hold)`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 bg-rose-500/35 transition-none"
        style={{ width: `${Math.round(progress * 100)}%` }}
      />
      <span className="relative z-10 inline-flex items-center gap-1.5">
        <CrossfadeIcon stateKey={confirmed ? "done" : holding ? "hold" : "idle"}>
          {confirmed ? (
            <Check className="h-3.5 w-3.5 text-teal-300" />
          ) : holding ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-200" />
          ) : (
            Icon && <Icon className="h-3.5 w-3.5" />
          )}
        </CrossfadeIcon>
        <span>{confirmed ? confirmedLabel : holding ? holdingLabel : label}</span>
      </span>
    </button>
  );
}

/**
 * 4.2 Expand-in-place container using CSS grid-template-rows interpolation.
 * Preserves the originating element while smoothly revealing/hiding inner content.
 */
export function ExpandInPlace({ expanded, children, className = "" }) {
  const { getDuration } = useMotion("expand_in_place");
  const dur = getDuration(280);

  return (
    <div
      aria-hidden={!expanded}
      className={`grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        expanded ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"
      } ${className}`}
      style={{ transitionDuration: `${dur}ms` }}
    >
      <div className="overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * 4.5 Mask reveal container.
 */
export function MaskReveal({ children, className = "", delayMs = 0 }) {
  return (
    <div
      className={`mo-mask-reveal ${className}`}
      style={delayMs ? { animationDelay: `${delayMs}ms` } : undefined}
    >
      {children}
    </div>
  );
}

/**
 * Phase 10: Origin-aware floating menu.
 * Sets transform-origin based on `origin` ("top-right", "top-left", "bottom-left", etc.)
 */
export function OriginMenu({
  open,
  closing = false,
  origin = "top right",
  className = "",
  role = "menu",
  ariaLabel,
  children,
}) {
  if (!open) return null;
  return (
    <div
      role={role}
      aria-label={ariaLabel}
      style={{ transformOrigin: origin }}
      className={`${
        closing ? "mo-origin-exit" : "mo-origin-enter"
      } mo-glass-l3 ${className}`}
    >
      {children}
    </div>
  );
}
