import React from "react";

export function Card({ className = "", children, ...props }) {
  return (
    <div className={`mo-glass-card ${className}`} {...props}>
      {children}
    </div>
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}) {
  const sizes = {
    sm: "px-3 py-1.5 text-xs rounded-[10px]",
    md: "px-4 py-2.5 text-xs sm:text-sm rounded-[10px]",
    lg: "px-5 py-3 text-sm rounded-[12px]",
  };

  const variants = {
    primary:
      "mo-btn-sheen bg-[#344956] text-[#FFF3E5] border border-[#496373] hover:bg-[#3F5766] hover:border-[#A9B8C2]/45 active:scale-[0.98] shadow-sm disabled:opacity-45 disabled:pointer-events-none",
    secondary:
      "bg-[#0C1E2A] text-[#FFF3E5] border border-[#344956] hover:bg-[#263744] hover:border-[#A9B8C2]/45 active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
    ghost:
      "bg-transparent text-[#A9B8C2] border border-[#344956]/70 hover:bg-[#263744] hover:text-[#FFF3E5] hover:border-[#344956] active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
    subtle:
      "bg-[#071721] text-[#A9B8C2] border border-[#344956] hover:bg-[#263744] hover:text-[#FFF3E5] active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
  };

  return (
    <button
      className={`inline-flex cursor-pointer items-center justify-center gap-2 font-semibold transition-all duration-150 ${sizes[size]} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Badge({ tone = "neutral", className = "", children }) {
  const tones = {
    neutral: "bg-[#071721] text-[#A9B8C2] border-[#344956]",
    ui: "bg-[#344956] text-[#FFF3E5] border-[#496373]",
    amber: "bg-amber-950/50 text-amber-200 border-amber-700/60",
    emerald: "bg-emerald-950/50 text-emerald-200 border-emerald-700/60",
    rose: "bg-rose-950/50 text-rose-200 border-rose-700/60",
    sky: "bg-[#263744] text-[#FFF3E5] border-[#344956]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[10px] border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight whitespace-nowrap ${
        tones[tone] || tones.neutral
      } ${className}`}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className = "" }) {
  return <div className={`mo-skeleton ${className}`} />;
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="mo-glass-card flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {Icon && (
        <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[#344956] bg-[#071721] text-[#FFF3E5]">
          <Icon className="h-5 w-5" strokeWidth={1.75} />
        </div>
      )}
      <div className="text-sm font-semibold text-[#FFF3E5]">{title}</div>
      {description && (
        <p className="max-w-md text-xs leading-relaxed text-[#A9B8C2]">{description}</p>
      )}
      {action}
    </div>
  );
}

export function PageHeader({ icon: Icon, title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3.5">
        {Icon && (
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-[#344956] bg-[#0C1E2A] text-[#FFF3E5] shadow-sm">
            <Icon className="h-5 w-5" strokeWidth={1.8} />
          </div>
        )}
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#FFF3E5] sm:text-2xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm leading-relaxed text-[#A9B8C2]">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}
