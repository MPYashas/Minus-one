import React from "react";

/**
 * Minimalist "− one" wordmark matching the 3-stage reference animation:
 *   1. Solid rectangular horizontal minus bar
 *   2. Lowercase geometric sans-serif "one"
 *
 * When `animated` is true, plays the 3-stage monochrome sequence:
 *   Stage 1 (Fade In) -> Stage 2 (Light Sweep) -> Stage 3 (Final State)
 */
export default function MinusOneWordmark({
  size = "lg",
  animated = false,
  className = "",
}) {
  const isLarge = size === "lg";

  return (
    <span
      className={`mo-ref-logo ${animated ? "mo-ref-logo-animated" : ""} ${
        isLarge ? "mo-ref-logo-lg" : "mo-ref-logo-sm"
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`mo-ref-bar ${animated ? "mo-ref-bar-animated" : ""}`}
      />
      <span className={`mo-ref-word ${animated ? "mo-ref-word-animated" : ""}`}>
        one
      </span>
    </span>
  );
}
