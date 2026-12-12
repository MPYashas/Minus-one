import React from "react";

/**
 * Minimalist "− one" brand mark:
 *   1. Solid rectangular horizontal white minus symbol
 *   2. Thin modern sans-serif lowercase word "one"
 *
 * When `animated` is true (and not `compact`), plays the 3-stage reveal:
 *   Stage 1: Thin horizontal white line expands symmetrically from center into the minus bar
 *   Stage 2: "one" reveals smoothly left-to-right from low-opacity blur to sharp clarity alongside a single light sweep across the bar
 *   Stage 3: Sharp white "− one" with subtle illumination and gentle breathing glow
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
      <span
        aria-hidden="true"
        className={`mo-ref-bar ${isAnimated ? "mo-ref-bar-animated" : ""}`}
      />
      {!compact && (
        <span
          className={`mo-ref-word ${isAnimated ? "mo-ref-word-animated" : ""}`}
        >
          one
        </span>
      )}
    </span>
  );
}
