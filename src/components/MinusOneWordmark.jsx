import React from "react";

/**
 * Minimalist "− one" brand mark:
 *   Left:  Solid rectangular horizontal white minus bar (border-radius: 0, ~4.5:1 aspect).
 *   Right: Lowercase "one" in 300-weight modern sans-serif, tight tracking.
 *
 * When `animated` is true (and not `compact`), plays a smooth fade-in → hold → fade-out
 * sequence entirely via GPU-composited CSS (opacity + transform + filter):
 *   • Fade-in:  opacity 0→1, scale 0.97→1, edge glow emerges  (~0.85 s)
 *   • Hold:     gentle breathing glow                          (~1.6 s)
 *   • Fade-out: opacity 1→0, scale 1→0.98, glow dissolves     (~0.75 s)
 *
 * No canvas, no rAF, no pixel-formation code.
 */
export default function MinusOneWordmark({
  size = "hero",
  animated = false,
  compact = false,
  className = "",
}) {
  const isAnimated = animated && !compact;

  const sizeClass =
    size === "hero" || size === "lg"
      ? "mo-ref-logo-hero"
      : size === "xs"
      ? "mo-ref-logo-xs"
      : "mo-ref-logo-sm";

  return (
    <span
      className={`mo-ref-logo ${isAnimated ? "mo-ref-logo-animated" : ""} ${sizeClass} ${className}`}
    >
      {/* Solid rectangular minus bar — no border-radius, ~4.5:1 width-to-height */}
      <span
        aria-hidden="true"
        className="mo-ref-bar"
      />
      {!compact && (
        <span className="mo-ref-word">
          one
        </span>
      )}
    </span>
  );
}
