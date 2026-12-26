import React, { useEffect, useState } from "react";
import { RotateCcw, Sparkles, Layers, Eye, Accessibility } from "lucide-react";
import FlowingWaveBackground from "./FlowingWaveBackground";
import MinusOneLogoReveal from "./MinusOneLogoReveal";

/**
 * AnimationLab (/animation-lab)
 *
 * Isolated full-screen GSAP preview playground for MinusOne.
 * Does not modify or interfere with the production homepage.
 */
export default function AnimationLab() {
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const [forceReducedMotion, setForceReducedMotion] = useState(false);
  const [viewMode, setViewMode] = useState("combined"); // "combined" | "background"
  const [bgReplayKey, setBgReplayKey] = useState(0);
  const [logoReplayKey, setLogoReplayKey] = useState(0);
  const [isRevealing, setIsRevealing] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setSystemReducedMotion(mq.matches);
    const handler = (e) => setSystemReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const reducedMotion = systemReducedMotion || forceReducedMotion;

  const handleReplayFull = () => {
    setViewMode("combined");
    setIsRevealing(true);
    setBgReplayKey((k) => k + 1);
    setLogoReplayKey((k) => k + 1);
  };

  const handleReplayLogo = () => {
    setViewMode("combined");
    setIsRevealing(true);
    setLogoReplayKey((k) => k + 1);
  };

  const handleToggleBackgroundOnly = () => {
    setViewMode((prev) => (prev === "background" ? "combined" : "background"));
  };

  return (
    <div className="relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-[#071721] text-[#FFF3E5]">
      {/* Layer 0: Flowing GSAP SVG wave background */}
      <FlowingWaveBackground
        replayKey={bgReplayKey}
        reducedMotion={reducedMotion}
        entranceDelay={0.05}
      />

      {/* Top subtle lab badge */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-20 flex items-center justify-between px-5 py-4 sm:px-8 sm:py-6">
        <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-[#344956]/70 bg-[#0c1e2a]/70 px-3.5 py-1.5 text-[11px] font-medium tracking-widest text-[#A9B8C2] uppercase backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400/80 shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
          Animation Lab · Preview
        </div>

        <a
          href="/"
          className="pointer-events-auto rounded-full border border-[#344956]/70 bg-[#0c1e2a]/65 px-3.5 py-1.5 text-xs font-medium text-[#A9B8C2] backdrop-blur-md transition-colors hover:border-cyan-400/40 hover:text-[#FFF3E5]"
        >
          Back to App
        </a>
      </header>

      {/* Layer 10: Centered foreground logo stage */}
      <main className="relative z-10 flex w-full flex-1 flex-col items-center justify-center px-6">
        {viewMode === "combined" ? (
          <div className="flex flex-col items-center">
            <MinusOneLogoReveal
              replayKey={logoReplayKey}
              reducedMotion={reducedMotion}
              onComplete={() => setIsRevealing(false)}
            />
          </div>
        ) : (
          <div className="pointer-events-none rounded-full border border-[#344956]/40 bg-[#071721]/40 px-4 py-1.5 text-xs tracking-wide text-[#8295A2] backdrop-blur-sm">
            Background Wave Layer Only
          </div>
        )}
      </main>

      {/* Bottom floating control bar */}
      <footer className="fixed bottom-5 left-1/2 z-20 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 sm:bottom-7">
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#344956]/80 bg-[#0c1e2a]/80 p-2 shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:gap-2.5 sm:px-3 sm:py-2.5">
          <button
            type="button"
            onClick={handleReplayFull}
            className="inline-flex items-center gap-2 rounded-xl bg-[#263744]/90 px-3.5 py-2 text-xs font-medium text-[#FFF3E5] transition-all hover:bg-[#344956] active:scale-[0.98]"
          >
            <RotateCcw className="h-3.5 w-3.5 text-cyan-300" />
            <span>Replay Full Sequence</span>
          </button>

          <button
            type="button"
            onClick={handleReplayLogo}
            className="inline-flex items-center gap-2 rounded-xl border border-[#344956]/80 bg-[#071721]/70 px-3.5 py-2 text-xs font-medium text-[#A9B8C2] transition-all hover:border-cyan-400/40 hover:text-[#FFF3E5] active:scale-[0.98]"
          >
            <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
            <span>Replay Logo Entrance</span>
          </button>

          <button
            type="button"
            onClick={handleToggleBackgroundOnly}
            aria-pressed={viewMode === "background"}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all active:scale-[0.98] ${
              viewMode === "background"
                ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                : "border-[#344956]/80 bg-[#071721]/70 text-[#A9B8C2] hover:border-cyan-400/40 hover:text-[#FFF3E5]"
            }`}
          >
            {viewMode === "background" ? (
              <Eye className="h-3.5 w-3.5 text-cyan-300" />
            ) : (
              <Layers className="h-3.5 w-3.5 text-[#8295A2]" />
            )}
            <span>{viewMode === "background" ? "Show Logo" : "Background Only"}</span>
          </button>

          <button
            type="button"
            onClick={() => setForceReducedMotion((v) => !v)}
            aria-pressed={reducedMotion}
            title="Toggle reduced-motion fallback preview"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-all active:scale-[0.98] ${
              reducedMotion
                ? "border-amber-400/45 bg-amber-500/10 text-amber-200"
                : "border-[#344956]/80 bg-[#071721]/70 text-[#8295A2] hover:border-[#344956] hover:text-[#A9B8C2]"
            }`}
          >
            <Accessibility className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {reducedMotion ? "Reduced Motion: On" : "Reduced Motion"}
            </span>
          </button>
        </div>

        <div className="mt-2 text-center text-[11px] text-[#8295A2]/80">
          {reducedMotion
            ? "Reduced-motion fallback active — static atmospheric composition"
            : isRevealing
            ? "Playing GSAP timeline..."
            : "Settled · Continuous ambient wave active"}
        </div>
      </footer>
    </div>
  );
}
