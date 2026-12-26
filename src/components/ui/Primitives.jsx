import React from "react";
import { Check, Loader2 } from "lucide-react";
import { useMagnetic, useVelocityTilt } from "../../utils/motionSystem";
import { CrossfadeIcon } from "./MotionPrimitives";
import { InfoButton } from "./ContextualHelp";

export function Card({
  className = "",
  glassLevel = 2,
  elevate = false,
  tilt = false,
  pulseSuccess = false,
  children,
  ...props
}) {
  const { ref, tiltProps } = useVelocityTilt({ enabled: tilt });
  const levelClass =
    glassLevel === 1
      ? "mo-glass-l1 rounded-[12px]"
      : glassLevel === 3
      ? "mo-glass-l3"
      : glassLevel === 4
      ? "mo-glass-l4"
      : "mo-glass-l2";

  return (
    <div
      ref={tilt ? ref : undefined}
      {...(tilt ? tiltProps : {})}
      className={`${levelClass} ${elevate ? "mo-card-elevate" : ""} ${
        pulseSuccess ? "mo-success-pulse" : ""
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function Button({
  ref: externalRef,
  variant = "primary",
  size = "md",
  magnetic = false,
  loading = false,
  loadingLabel,
  success = false,
  successLabel,
  className = "",
  disabled = false,
  children,
  ...props
}) {
  const { ref: magRef, magneticProps } = useMagnetic({ enabled: magnetic && !disabled && !loading });
  const setRef = (node) => {
    magRef.current = node;
    if (typeof externalRef === "function") externalRef(node);
    else if (externalRef && typeof externalRef === "object") externalRef.current = node;
  };

  const sizes = {
    icon: "p-1.5 text-xs rounded-[8px]",
    sm: "px-3 py-1.5 text-xs rounded-[10px]",
    md: "px-4 py-2 text-xs sm:text-sm rounded-[10px]",
    lg: "px-5 py-3 text-sm rounded-[12px]",
  };

  const variants = {
    primary:
      "mo-btn-sheen bg-[#2EA09E] text-[#0B0F14] border border-[#2EA09E] hover:bg-[#38B5B3] hover:border-[#38B5B3] active:scale-[0.98] shadow-sm disabled:opacity-45 disabled:pointer-events-none",
    secondary:
      "bg-[#171E27] text-[#E6EDF3] border border-[#232D3A] hover:bg-[#1F2936] hover:border-[#8B949E]/45 active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
    ghost:
      "bg-transparent text-[#8B949E] border border-[#232D3A] hover:bg-[#171E27] hover:text-[#E6EDF3] hover:border-[#232D3A] active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
    subtle:
      "bg-[#0B0F14] text-[#8B949E] border border-[#232D3A] hover:bg-[#171E27] hover:text-[#E6EDF3] active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none",
  };

  return (
    <button
      ref={setRef}
      {...(magnetic ? magneticProps : {})}
      disabled={disabled || loading}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${
        sizes[size] || sizes.md
      } ${variants[variant]} ${success ? "mo-success-pulse border-[#2EA09E]" : ""} ${className}`}
      {...props}
    >
      {loading ? (
        <>
          <CrossfadeIcon stateKey="btn-loading">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E6EDF3]" />
          </CrossfadeIcon>
          <span>{loadingLabel || "Processing…"}</span>
        </>
      ) : success ? (
        <>
          <CrossfadeIcon stateKey="btn-success">
            <Check className="h-3.5 w-3.5 text-[#10B981]" />
          </CrossfadeIcon>
          <span>{successLabel || children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function Badge({ tone = "neutral", className = "", children }) {
  const tones = {
    neutral: "bg-[#171E27] text-[#8B949E] border-[#232D3A]",
    ui: "bg-[#171E27] text-[#E6EDF3] border-[#232D3A]",
    amber: "bg-amber-950/50 text-amber-300 border-amber-700/45",
    emerald: "bg-emerald-950/50 text-emerald-300 border-emerald-700/45",
    rose: "bg-rose-950/50 text-rose-300 border-rose-700/45",
    sky: "bg-[#2EA09E]/15 text-[#2EA09E] border-[#2EA09E]/35",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium tracking-tight whitespace-nowrap select-text ${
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
    <div className="mo-glass-l2 flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {Icon && (
        <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[#232D3A] bg-[#171E27] text-[#E6EDF3]">
          <Icon className="h-5 w-5" strokeWidth={1.75} />
        </div>
      )}
      <div className="text-sm font-semibold text-[#E6EDF3]">{title}</div>
      {description && (
        <p className="max-w-md text-xs leading-relaxed text-[#8B949E]">{description}</p>
      )}
      {action}
    </div>
  );
}

export function PageHeader({ icon: Icon, title, subtitle, actions, helpId, helpContext }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3.5">
        {Icon && (
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-[#232D3A] bg-[#11161D] text-[#E6EDF3] shadow-sm">
            <Icon className="h-5 w-5" strokeWidth={1.8} />
          </div>
        )}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-[#E6EDF3] sm:text-2xl">
              {title}
            </h1>
            {helpId && <InfoButton helpId={helpId} context={helpContext} size="sm" />}
          </div>
          {subtitle && (
            <p className="mt-1 text-sm leading-relaxed text-[#8B949E]">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}
