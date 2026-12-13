import React from "react";

/**
 * "− one" brand lockup.
 *
 * Elements
 *   .mo-wm-bar   — solid white rectangular minus bar, border-radius: 0
 *   .mo-wm-word  — lowercase "one", Outfit 300 (thin geometric sans-serif)
 *
 * Animated 3-stage sequence (hero intro only):
 *   Stage 1 (0 – 1.1 s)   Bar fades/scales in; word is barely visible, blurred
 *   Stage 2 (1.1 – 2.2 s) Light sweep travels across bar; word sharpens to full opacity
 *   Stage 3 (2.2 s →)     Full crisp "− one"; subtle breathing glow on the lockup
 *
 * GPU-composited only: opacity, transform, filter.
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
      ? "mo-wm-hero"
      : size === "xs"
      ? "mo-wm-xs"
      : "mo-wm-sm";

  return (
    <span
      className={`mo-wm ${isAnimated ? "mo-wm-animated" : ""} ${sizeClass} ${className}`}
    >
      {/* Solid rectangular minus bar — border-radius: 0, ~4.5:1 width-to-height */}
      <span
        aria-hidden="true"
        className={`mo-wm-bar${isAnimated ? " mo-wm-bar-animated" : ""}`}
      >
        {/* Light sweep pseudo-element is driven by CSS on mo-wm-bar-animated */}
      </span>

      {!compact && (
        <span className={`mo-wm-word${isAnimated ? " mo-wm-word-animated" : ""}`}>
          one
        </span>
      )}
    </span>
  );
}
