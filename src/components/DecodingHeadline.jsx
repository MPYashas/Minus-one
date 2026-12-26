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

function buildCharSpecs(text) {
  let alphaIdx = 0;
  const totalAlphaCount = Array.from(text).filter(isAlpha).length;
  return Array.from(text).map((ch, i) => {
    if (!isAlpha(ch)) {
      return { key: `decoded-${i}`, target: ch, alpha: false, settleAt: 0 };
    }
    const idx = alphaIdx++;
    // Staggered left-to-right settle fraction between 0.22 and 1.0
    const settleAt = 0.22 + (idx / Math.max(1, totalAlphaCount - 1)) * 0.78;
    const isUpper = ch >= "A" && ch <= "Z";
    const alphabet = isUpper ? UPPER : LOWER;
    const targetPos = alphabet.indexOf(ch);
    return {
      key: `decoded-${i}`,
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

const DECODED_SPECS = buildCharSpecs(LINE_TWO);

/**
 * Rolling alphabet-only character decoding headline for "Your codebase. Decoded."
 * Keeps "Your codebase." completely static and animates only "Decoded." via direct
 * DOM textContent updates to avoid React re-renders and layout shift.
 */
export default function DecodingHeadline() {
  const charRefs = useRef([]);
  const { prefersReducedMotion, intensity } = useMotion("hero_decode");

  useEffect(() => {
    const nodes = charRefs.current;
    const setFinal = () => {
      DECODED_SPECS.forEach((spec, i) => {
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

          for (let i = 0; i < DECODED_SPECS.length; i++) {
            const spec = DECODED_SPECS[i];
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

  const renderDecodedLine = () =>
    DECODED_SPECS.map((spec, idx) => {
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
              charRefs.current[idx] = el;
            }}
            className="absolute inset-0 flex items-center justify-center bg-gradient-to-r from-white via-cyan-100 to-teal-200 bg-clip-text text-transparent"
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
      <span className="block whitespace-nowrap sm:inline">{LINE_ONE}</span>{" "}
      <span className="block whitespace-nowrap sm:inline">
        {renderDecodedLine()}
      </span>
    </h1>
  );
}
