import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Sparkles, X } from "lucide-react";
import {
  NOVA_EMOTIONS,
  computeCursorLook,
  isRapidMovement,
  nextPokeReaction,
  normalizeEmotion,
} from "../../utils/novaEmotionEngine";

/**
 * Original MinusOne geometric robot companion (NOVA 2.0).
 * Supports all 12 emotions + idle, smooth cursor pupil tracking,
 * natural blinking, and subtle head tilt.
 */
export function NovaAvatar({
  state = "idle",
  size = 34,
  eyeX = 0,
  eyeY = 0,
  tiltDeg = 0,
  blinking = false,
  className = "",
}) {
  const uid = useId().replace(/:/g, "");
  const emotion = normalizeEmotion(state);
  const meta = NOVA_EMOTIONS[emotion] || NOVA_EMOTIONS.idle;

  const animClass =
    emotion === "excited"
      ? "nova-bounce"
      : emotion === "sleeping"
      ? "nova-breathe"
      : emotion === "idle" || emotion === "happy" || emotion === "curious"
      ? "nova-float"
      : "";

  const headTilt = emotion === "curious" ? tiltDeg || 5 : emotion === "shy" ? -5 : tiltDeg;
  const pupilTransform = `translate(${eyeX}, ${eyeY})`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ transform: `rotate(${headTilt}deg)` }}
      className={`shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-150 ease-out ${animClass} ${className}`}
    >
      <defs>
        <linearGradient id={`nova-body-${uid}`} x1="6" y1="8" x2="34" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#16202B" />
          <stop offset="100%" stopColor="#0E141B" />
        </linearGradient>
        <linearGradient id={`nova-visor-${uid}`} x1="10" y1="12" x2="30" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#090D12" />
          <stop offset="100%" stopColor="#0D141C" />
        </linearGradient>
      </defs>

      {/* Antenna / Sensor Crest */}
      <line x1="20" y1="3.5" x2="20" y2="8" stroke={meta.accent} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="20" cy="3" r="2" fill={meta.accent} />

      {/* Geometric Head Shell */}
      <rect
        x="6.5"
        y="8"
        width="27"
        height="22"
        rx="7.5"
        fill={`url(#nova-body-${uid})`}
        stroke={meta.accent}
        strokeOpacity={emotion === "idle" ? "0.55" : "0.88"}
        strokeWidth="1.5"
      />

      {/* Side Ear Nodes */}
      <rect x="4" y="15" width="2.5" height="8" rx="1.2" fill="#232D3A" />
      <rect x="33.5" y="15" width="2.5" height="8" rx="1.2" fill="#232D3A" />

      {/* Visor Screen */}
      <rect
        x="10"
        y="12"
        width="20"
        height="12"
        rx="4"
        fill={`url(#nova-visor-${uid})`}
        stroke="#232D3A"
        strokeWidth="1"
      />

      {/* Shy Blush Cheeks */}
      {emotion === "shy" && (
        <>
          <ellipse cx="12.5" cy="21" rx="2.1" ry="1.1" fill="#E08A9B" fillOpacity="0.45" />
          <ellipse cx="27.5" cy="21" rx="2.1" ry="1.1" fill="#E08A9B" fillOpacity="0.45" />
        </>
      )}

      {/* Visor Expressions */}
      {blinking && emotion !== "sleeping" && emotion !== "crying" ? (
        <>
          <line x1="13" y1="18" x2="17.2" y2="18" stroke={meta.accent} strokeWidth="1.8" strokeLinecap="round" />
          <line x1="22.8" y1="18" x2="27" y2="18" stroke={meta.accent} strokeWidth="1.8" strokeLinecap="round" />
        </>
      ) : (
        <g transform={pupilTransform} className="transition-transform duration-100 ease-out">
          {emotion === "idle" && (
            <>
              <rect x="13.5" y="15.8" width="3.5" height="4.4" rx="1.75" fill="#2EA09E" />
              <rect x="23" y="15.8" width="3.5" height="4.4" rx="1.75" fill="#2EA09E" />
            </>
          )}

          {emotion === "listening" && (
            <>
              <rect x="13.4" y="15.4" width="3.8" height="4.6" rx="1.8" fill="#38B5B3" />
              <rect x="22.8" y="15.4" width="3.8" height="4.6" rx="1.8" fill="#38B5B3" />
              <rect x="17.5" y="21" width="1.4" height="1.8" rx="0.7" fill="#2EA09E" className="nova-speak-1" />
              <rect x="19.3" y="20.6" width="1.4" height="2.4" rx="0.7" fill="#38B5B3" className="nova-speak-2" />
              <rect x="21.1" y="21" width="1.4" height="1.8" rx="0.7" fill="#2EA09E" className="nova-speak-3" />
            </>
          )}

          {emotion === "curious" && (
            <>
              <circle cx="15.2" cy="17.8" r="2.3" fill="#38B5B3" />
              <circle cx="24.8" cy="17.8" r="2.6" fill="#38B5B3" />
              <circle cx="15.7" cy="17.2" r="0.75" fill="#E6EDF3" />
              <circle cx="25.3" cy="17.2" r="0.85" fill="#E6EDF3" />
            </>
          )}

          {emotion === "happy" && (
            <>
              <path d="M12.8 18.6 Q15.2 15.2 17.6 18.6" stroke="#84B59A" strokeWidth="2" strokeLinecap="round" fill="none" />
              <path d="M22.4 18.6 Q24.8 15.2 27.2 18.6" stroke="#84B59A" strokeWidth="2" strokeLinecap="round" fill="none" />
              <path d="M18 20.8 Q20 22.3 22 20.8" stroke="#84B59A" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            </>
          )}

          {emotion === "excited" && (
            <>
              <circle cx="15.2" cy="17.4" r="2.3" fill="#38B5B3" />
              <circle cx="24.8" cy="17.4" r="2.3" fill="#38B5B3" />
              <circle cx="15.8" cy="16.6" r="0.9" fill="#E6EDF3" />
              <circle cx="25.4" cy="16.6" r="0.9" fill="#E6EDF3" />
              <path d="M17.5 21 Q20 22.8 22.5 21" stroke="#38B5B3" strokeWidth="1.4" strokeLinecap="round" fill="none" />
            </>
          )}

          {emotion === "thinking" && (
            <>
              <circle cx="14.5" cy="18" r="1.6" fill="#6EA8C7" className="nova-think-1" />
              <circle cx="20" cy="18" r="1.6" fill="#38B5B3" className="nova-think-2" />
              <circle cx="25.5" cy="18" r="1.6" fill="#6EA8C7" className="nova-think-3" />
            </>
          )}

          {emotion === "surprised" && (
            <>
              <circle cx="15.2" cy="17.2" r="2.4" stroke="#38B5B3" strokeWidth="1.6" fill="#0B0F14" />
              <circle cx="24.8" cy="17.2" r="2.4" stroke="#38B5B3" strokeWidth="1.6" fill="#0B0F14" />
              <circle cx="15.2" cy="17.2" r="0.9" fill="#E6EDF3" />
              <circle cx="24.8" cy="17.2" r="0.9" fill="#E6EDF3" />
              <circle cx="20" cy="21.4" r="1.1" fill="#38B5B3" />
            </>
          )}

          {emotion === "sad" && (
            <>
              <path d="M13 17.2 Q15.2 18.8 17.4 17.8" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              <path d="M22.6 17.8 Q24.8 18.8 27 17.2" stroke="#E09B6B" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              <path d="M18 21.8 Q20 20.4 22 21.8" stroke="#E09B6B" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            </>
          )}

          {emotion === "crying" && (
            <>
              <path d="M13 17.2 Q15.2 19 17.4 17.6" stroke="#6EA8C7" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              <path d="M22.6 17.6 Q24.8 19 27 17.2" stroke="#6EA8C7" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              <path d="M18 21.8 Q20 20.3 22 21.8" stroke="#6EA8C7" strokeWidth="1.3" strokeLinecap="round" fill="none" />
              {/* Animated rolling tears */}
              <circle cx="14.5" cy="19.5" r="1.15" fill="#6EA8C7" className="nova-tear-1" />
              <circle cx="25.5" cy="19.5" r="1.15" fill="#6EA8C7" className="nova-tear-2" />
            </>
          )}

          {emotion === "sleeping" && (
            <>
              <path d="M13 18.2 Q15.2 19.6 17.4 18.2" stroke="#6E7681" strokeWidth="1.7" strokeLinecap="round" fill="none" />
              <path d="M22.6 18.2 Q24.8 19.6 27 18.2" stroke="#6E7681" strokeWidth="1.7" strokeLinecap="round" fill="none" />
              <text x="27.2" y="15.2" fill="#8B949E" fontSize="4.5" fontWeight="700">z</text>
            </>
          )}

          {emotion === "loving" && (
            <>
              <path
                d="M15.2 19.6 C13.2 18.2 12.6 16.4 13.8 15.6 C14.6 15.1 15.2 15.9 15.2 16.2 C15.2 15.9 15.8 15.1 16.6 15.6 C17.8 16.4 17.2 18.2 15.2 19.6 Z"
                fill="#E08A9B"
              />
              <path
                d="M24.8 19.6 C22.8 18.2 22.2 16.4 23.4 15.6 C24.2 15.1 24.8 15.9 24.8 16.2 C24.8 15.9 25.4 15.1 26.2 15.6 C27.4 16.4 26.8 18.2 24.8 19.6 Z"
                fill="#E08A9B"
              />
              <path d="M18.2 21.2 Q20 22.5 21.8 21.2" stroke="#E08A9B" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            </>
          )}

          {emotion === "shy" && (
            <>
              <rect x="12.6" y="16.4" width="2.8" height="3.2" rx="1.4" fill="#38B5B3" />
              <rect x="22.1" y="16.4" width="2.8" height="3.2" rx="1.4" fill="#38B5B3" />
              <path d="M18.4 21.2 Q20 21.9 21.6 21.2" stroke="#E08A9B" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            </>
          )}

          {emotion === "mischievous" && (
            <>
              <path d="M13 17.2 L17.2 18.2" stroke="#38B5B3" strokeWidth="1.8" strokeLinecap="round" />
              <rect x="13.8" y="18.2" width="2.6" height="2" rx="1" fill="#38B5B3" />
              <path d="M22.8 18.2 L27 17.2" stroke="#38B5B3" strokeWidth="1.8" strokeLinecap="round" />
              <rect x="23.6" y="18.2" width="2.6" height="2" rx="1" fill="#38B5B3" />
              <path d="M18 21.3 Q20.8 22.4 22.5 20.5" stroke="#38B5B3" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            </>
          )}
        </g>
      )}

      {/* Compact Geometric Collar */}
      <path d="M14 31.5 H26 L24.5 35.5 H15.5 Z" fill="#171E27" stroke="#232D3A" strokeWidth="1" />
    </svg>
  );
}

const NOVA_QUICK_PROMPTS = [
  "Explain this repository.",
  "Where are the main entry points?",
  "Identify potential architectural issues.",
];

/**
 * Interactive NOVA 2.0 header companion:
 * - Tracks cursor smoothly with natural blinking
 * - Click-to-cry + comforting recovery + playful escalation
 * - Displays non-obstructive speech bubbles and quick-prompt panel
 */
export default function NovaMascot({
  state = "idle",
  speechBubble = null,
  repoName = "",
  open = false,
  onTogglePanel,
  onClosePanel,
  onDismissBubble,
  onSelectPrompt,
}) {
  const triggerRef = useRef(null);
  const rafRef = useRef(null);
  const lastMoveRef = useRef({ x: 0, y: 0, t: 0 });
  const timersRef = useRef([]);

  const [look, setLook] = useState({ eyeX: 0, eyeY: 0, tiltDeg: 0, isNear: false });
  const [blinking, setBlinking] = useState(false);
  const [overrideEmotion, setOverrideEmotion] = useState(null);
  const [pokeBubble, setPokeBubble] = useState(null);
  const [pokeCount, setPokeCount] = useState(0);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // Natural periodic blinking
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;

    let blinkTimer = null;
    const scheduleBlink = () => {
      const delay = 3200 + Math.floor(Math.random() * 2400);
      blinkTimer = window.setTimeout(() => {
        setBlinking(true);
        window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };
    scheduleBlink();
    return () => {
      if (blinkTimer) window.clearTimeout(blinkTimer);
    };
  }, []);

  // Optimized cursor awareness (throttled via requestAnimationFrame)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;

    const handlePointerMove = (e) => {
      const clientX = e.clientX ?? e.touches?.[0]?.clientX;
      const clientY = e.clientY ?? e.touches?.[0]?.clientY;
      if (clientX == null || clientY == null) return;

      const now = performance.now();
      const prev = lastMoveRef.current;
      const rapid = prev.t > 0 && isRapidMovement(clientX - prev.x, clientY - prev.y, now - prev.t);
      lastMoveRef.current = { x: clientX, y: clientY, t: now };

      if (rapid && !overrideEmotion) {
        setOverrideEmotion("surprised");
        const tid = window.setTimeout(() => {
          setOverrideEmotion((curr) => (curr === "surprised" ? null : curr));
        }, 550);
        timersRef.current.push(tid);
      }

      if (rafRef.current) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const rect = triggerRef.current?.getBoundingClientRect();
        if (rect) {
          setLook(computeCursorLook(rect, clientX, clientY));
        }
      });
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("touchstart", handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("touchstart", handlePointerMove);
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [overrideEmotion]);

  const effectiveEmotion = normalizeEmotion(
    overrideEmotion || (look.isNear && normalizeEmotion(state) === "idle" ? "curious" : state)
  );
  const meta = NOVA_EMOTIONS[effectiveEmotion] || NOVA_EMOTIONS.idle;
  const activeBubble = pokeBubble || speechBubble;

  const handlePoke = useCallback(() => {
    clearTimers();
    const reaction = nextPokeReaction(effectiveEmotion, pokeCount);
    setPokeCount(reaction.nextPokeCount);
    setOverrideEmotion(reaction.immediateEmotion);
    setPokeBubble(reaction.bubble);

    if (reaction.followUpEmotion && reaction.followUpDelayMs > 0) {
      const t1 = window.setTimeout(() => {
        setOverrideEmotion(reaction.followUpEmotion);
      }, reaction.followUpDelayMs);
      timersRef.current.push(t1);
    }

    const t2 = window.setTimeout(() => {
      setOverrideEmotion(null);
      setPokeBubble(null);
    }, reaction.recoverDelayMs);
    timersRef.current.push(t2);
  }, [clearTimers, effectiveEmotion, pokeCount]);

  return (
    <div className="relative flex items-center gap-1" ref={triggerRef}>
      <button
        type="button"
        onClick={handlePoke}
        aria-label={`NOVA Assistant (${meta.label}) — click to interact`}
        title={`NOVA · ${meta.label} — Click to interact`}
        className="group inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-[#232D3A] bg-[#11161D] px-2 py-1 text-left transition-colors hover:border-[#2EA09E]/65 hover:bg-[#171E27] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
      >
        <NovaAvatar
          state={effectiveEmotion}
          size={28}
          eyeX={look.eyeX}
          eyeY={look.eyeY}
          tiltDeg={look.tiltDeg}
          blinking={blinking}
          className="group-hover:scale-105"
        />
        <div className="hidden pr-0.5 sm:block">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E6EDF3]">
            <span>NOVA</span>
            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
          </div>
          <div className="text-[10px] leading-tight text-[#6E7681]">{meta.label}</div>
        </div>
      </button>

      <button
        type="button"
        onClick={onTogglePanel}
        aria-expanded={open}
        aria-label="Toggle NOVA quick prompts"
        title="Quick repository questions"
        className="inline-flex h-8 w-6 cursor-pointer items-center justify-center rounded-[8px] border border-[#232D3A] bg-[#11161D] text-[#6E7681] transition-colors hover:border-[#2EA09E]/65 hover:bg-[#171E27] hover:text-[#E6EDF3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {/* Non-obstructive Speech Bubble */}
      {activeBubble && !open && (
        <div
          role="status"
          aria-live="polite"
          className="mo-view-enter absolute top-full left-0 z-30 mt-2 flex max-w-[260px] items-center gap-2 rounded-[10px] border border-[#2EA09E]/45 bg-[#11161D] px-3 py-1.5 text-[11.5px] text-[#E6EDF3] shadow-xl"
        >
          <span className="leading-snug">{activeBubble}</span>
          <button
            type="button"
            onClick={() => {
              setPokeBubble(null);
              onDismissBubble?.();
            }}
            className="shrink-0 cursor-pointer rounded p-0.5 text-[#6E7681] hover:text-[#E6EDF3]"
            aria-label="Dismiss NOVA message"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Contextual Quick-Prompt Panel */}
      {open && (
        <div
          role="dialog"
          aria-label="NOVA Repository Companion"
          className="mo-view-enter absolute top-full left-0 z-40 mt-2 w-72 rounded-[12px] border border-[#232D3A] bg-[#11161D] p-3.5 shadow-2xl sm:w-80"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <NovaAvatar
                state={effectiveEmotion}
                size={34}
                eyeX={look.eyeX}
                eyeY={look.eyeY}
                tiltDeg={look.tiltDeg}
                blinking={blinking}
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#E6EDF3]">
                  <span>NOVA</span>
                  <span className="rounded bg-[#2EA09E]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#2EA09E]">
                    {meta.label}
                  </span>
                </div>
                <p className="text-[11px] text-[#8B949E]">
                  {repoName ? `Grounded in ${repoName}` : "Repository intelligence companion"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClosePanel}
              className="cursor-pointer rounded p-1 text-[#6E7681] transition-colors hover:bg-[#171E27] hover:text-[#E6EDF3]"
              aria-label="Minimize NOVA panel"
              title="Minimize"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-2.5 text-[11.5px] leading-relaxed text-[#8B949E]">
            I analyze your static call graph, dependencies, and data flows. Click any file or symbol in my answers to jump straight to source.
          </p>

          <div className="mt-3 space-y-1.5">
            <div className="text-[10px] font-semibold tracking-wider text-[#6E7681] uppercase">
              Quick Questions
            </div>
            {NOVA_QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  onClosePanel?.();
                  onSelectPrompt?.(q);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[#232D3A]/80 bg-[#0B0F14] px-2.5 py-1.5 text-left text-[11.5px] text-[#8B949E] transition-colors hover:border-[#2EA09E]/50 hover:bg-[#171E27] hover:text-[#E6EDF3]"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[#2EA09E]" />
                <span className="truncate">{q}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
