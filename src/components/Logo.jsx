import React from "react";

export default function Logo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <circle cx="16" cy="16" r="14" stroke="url(#m1grad)" strokeWidth="1.5" />
      {/* Central node */}
      <circle cx="16" cy="16" r="2.5" fill="#38bdf8" />
      {/* Orbital nodes */}
      <circle cx="16" cy="7"  r="2" fill="#818cf8" />
      <circle cx="23" cy="22" r="2" fill="#e879f9" />
      <circle cx="9"  cy="22" r="2" fill="#34d399" />
      {/* Connecting lines */}
      <line x1="16" y1="9"  x2="16" y2="13.5" stroke="#38bdf8" strokeWidth="1.2" strokeOpacity="0.7" />
      <line x1="21.5" y1="20.5" x2="17.8" y2="17.5" stroke="#818cf8" strokeWidth="1.2" strokeOpacity="0.7" />
      <line x1="10.5" y1="20.5" x2="14.2" y2="17.5" stroke="#e879f9" strokeWidth="1.2" strokeOpacity="0.7" />
      <defs>
        <linearGradient id="m1grad" x1="0" y1="0" x2="32" y2="32">
          <stop offset="0%"   stopColor="#38bdf8" />
          <stop offset="50%"  stopColor="#818cf8" />
          <stop offset="100%" stopColor="#e879f9" />
        </linearGradient>
      </defs>
    </svg>
  );
}
