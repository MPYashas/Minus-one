import React from "react";

export default function Logo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="13.5" stroke="#344956" strokeWidth="1.4" />
      <circle
        cx="16"
        cy="16"
        r="10.2"
        stroke="#A9B8C2"
        strokeWidth="1.1"
        strokeDasharray="3 3"
        strokeOpacity="0.45"
      />
      <line x1="16" y1="8.5" x2="16" y2="13.5" stroke="#A9B8C2" strokeWidth="1.35" strokeOpacity="0.85" />
      <line x1="21.5" y1="20.5" x2="17.8" y2="17.5" stroke="#A9B8C2" strokeWidth="1.35" strokeOpacity="0.85" />
      <line x1="10.5" y1="20.5" x2="14.2" y2="17.5" stroke="#A9B8C2" strokeWidth="1.35" strokeOpacity="0.85" />
      <circle cx="16" cy="16" r="2.8" fill="#FFF3E5" />
      <circle cx="16" cy="7.5" r="2.1" fill="#344956" stroke="#FFF3E5" strokeWidth="1" />
      <circle cx="22.8" cy="21.5" r="2.1" fill="#344956" stroke="#FFF3E5" strokeWidth="1" />
      <circle cx="9.2" cy="21.5" r="2.1" fill="#344956" stroke="#FFF3E5" strokeWidth="1" />
    </svg>
  );
}
