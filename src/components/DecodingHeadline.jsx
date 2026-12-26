import React, { useEffect, useRef } from "react";
import gsap from "gsap";
import { useMotion } from "../utils/motionSystem";

const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz";

const LINE_ONE = "Your codebase.";
const LINE_TWO = "Decoded.";

function isAlpha(ch) {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z");
}

function buildCharSpecs(text, offset, totalAlphaCount) {
  let alphaIdx = offset;
  return Array.from(text).map((ch, i) => {
    if (!isAlpha(ch)) {
      return { key: `${offset}-${i}`, target: ch, alpha: false, settleAt: 0 };
    }
    const idx = alphaIdx++;
    // Staggered left-to-right settle fraction between 0.22 and 1.0
    const settleAt = 0.22 + (idx / Math.max(1, totalAlphaCount - 1)) * 0.78;
    const isUpper = ch >= "A" && ch <= "Z";
    const alphabet = isUpper ? UPPER : LOWER;
    const targetPos = alphabet.indexOf(ch);
    return {
      key: `${offset}-${i}`,
      target: ch,
      alpha: true,
      isUpper,
      alphabet,
      targetPos,
      settleAt,
      seed: (idx * 7 + 3) % alphabet.length,
    };
  });
}

const TOTAL_ALPHA =
  Array.from(LINE_ONE).filter(isAlpha).length +
  Array.from(LINE_TWO).filter(isAlpha).length;

const LINE_ONE_SPECS = buildCharSpecs(LINE_ONE, 0, TOTAL_ALPHA);
const LINE_TWO_SPECS = buildCharSpecs(
  LINE_TWO,
  Array.from(LINE_ONE).filter(isAlpha).length,
  TOTAL_ALPHA
);
const ALL_SPECS = [...LINE_ONE_SPECS, ...LINE_TWO_SPECS];

/**
 * Rolling alphabet-only character decoding headline for "Your codebase. Decoded."
 * Uses direct DOM textContent updates via GSAP to avoid per-frame React re-renders
 * and reserves exact character widths to prevent layout shift.
 */
export default function DecodingHeadline() {
  const charRefs = useRef([]);
  const { prefersReducedMotion, intensity } = useMotion("hero_decode");

  useEffect(() => {
    const nodes = charRefs.current;
    const setFinal = () => {
      ALL_SPECS.forEach((spec, i) => {
        const el = nodes[i];
        if (el) el.textContent = spec.target;
      });
    };

    if (prefersReducedMotion || intensity === "minimal") {
      setFinal();
      return undefined;
    }

    let activeTween = null;
    let repeatTimer = null;

    const runDecode = () => {
      if (activeTween) activeTween.kill();
      const proxy = { progress: 0 };
      let lastTick = -1;

      activeTween = gsap.to(proxy, {
        progress: 1,
        duration: 1.75,
        ease: "power2.out",
        onUpdate: () => {
          const p = proxy.progress;
          // ~24fps character roll cadence for readable, calm letter transitions
          const step = Math.floor(p * 42);
          if (step === lastTick && p < 1) return;
          lastTick = step;

          for (let i = 0; i < ALL_SPECS.length; i++) {
            const spec = ALL_SPECS[i];
            const el = nodes[i];
            if (!el || !spec.alpha) continue;
            if (p >= spec.settleAt || p >= 0.999) {
              if (el.textContent !== spec.target) el.textContent = spec.target;
            } else {
              const localRatio = p / spec.settleAt;
              const offset = Math.floor((1 - localRatio) * 14) + spec.seed;
              const ch = spec.alphabet[(spec.targetPos + offset) % spec.alphabet.length];
              if (el.textContent !== ch) el.textContent = ch;
            }
          }
        },
        onComplete: () => {
          setFinal();
          repeatTimer = window.setTimeout(runDecode, 9500);
        },
      });
    };

    runDecode();

    return () => {
      if (activeTween) activeTween.kill();
      if (repeatTimer) window.clearTimeout(repeatTimer);
    };
  }, [prefersReducedMotion, intensity]);

  const renderLine = (specs, startIndex, isGradient = false) =>
    specs.map((spec, idx) => {
      const refIndex = startIndex + idx;
      if (spec.target === " ") {
        return (
          <span key={spec.key} aria-hidden="true">
            {" "}
          </span>
        );
      }
      return (
        <span
          key={spec.key}
          aria-hidden="true"
          className="relative inline-block align-baseline"
        >
          <span className="invisible select-none">{spec.target}</span>
          <span
            ref={(el) => {
              charRefs.current[refIndex] = el;
            }}
            className={`absolute inset-0 flex items-center justify-center ${
              isGradient
                ? "bg-gradient-to-r from-white via-cyan-100 to-teal-200 bg-clip-text text-transparent"
                : ""
            }`}
          >
            {spec.target}
          </span>
        </span>
      );
    });

  return (
    <h1
      aria-label="Your codebase. Decoded."
      className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl sm:whitespace-nowrap"
    >
      <span className="block whitespace-nowrap sm:inline">
        {renderLine(LINE_ONE_SPECS, 0, false)}
      </span>{" "}
      <span className="block whitespace-nowrap sm:inline">
        {renderLine(LINE_TWO_SPECS, LINE_ONE_SPECS.length, true)}
      </span>
    </h1>
  );
}
