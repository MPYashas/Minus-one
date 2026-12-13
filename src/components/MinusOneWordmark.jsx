import React from "react";

/**
 * "− one" brand lockup — static, no intro animation.
 *
 * Elements
 *   .mo-wm-bar   — solid white rectangular minus bar, border-radius: 0
 *   .mo-wm-word  — lowercase "one", Outfit 300 (thin geometric sans-serif)
 *
 * The `animated` prop is accepted but ignored; the logo always renders
 * immediately as a fully visible static element.
 */
export default function MinusOneWordmark({
  size = "hero",
  animated = false,   // kept for API compatibility — has no effect
  compact = false,
  className = "",
}) {
  const sizeClass =
    size === "hero" || size === "lg"
      ? "mo-wm-hero"
      : size === "xs"
      ? "mo-wm-xs"
      : "mo-wm-sm";

  return (
    <span className={`mo-wm ${sizeClass} ${className}`}>
      {/* Solid rectangular minus bar — border-radius: 0, ~5.5:1 width-to-height */}
      <span aria-hidden="true" className="mo-wm-bar" />

      {!compact && (
        <span className="mo-wm-word">one</span>
      )}
    </span>
  );
}
