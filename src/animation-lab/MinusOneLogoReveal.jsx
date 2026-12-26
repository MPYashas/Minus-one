import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import minusOneLogo from "./minusone-logo.png";

gsap.registerPlugin(useGSAP);

/**
 * MinusOneLogoReveal
 *
 * Pure GPU-transform 3-slice "Material Flow" entrance (—o | n | e)
 * with subtle idle float loop. Zero CSS filters/blurs/shadows to prevent
 * rectangular bounding-box artifacts over the dark SVG wave background.
 */
export default function MinusOneLogoReveal({
  replayKey = 0,
  reducedMotion = false,
  sizeClassName = "w-[min(78vw,500px)]",
  onComplete,
}) {
  const rootRef = useRef(null);
  const logoWrapRef = useRef(null);
  const baseImgRef = useRef(null);
  const slice1Ref = useRef(null);
  const slice2Ref = useRef(null);
  const slice3Ref = useRef(null);
  const idleTlRef = useRef(null);
  const [systemReduced, setSystemReduced] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setSystemReduced(mq.matches);
    const handler = (e) => setSystemReduced(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const isReduced = reducedMotion || systemReduced;

  useGSAP(
    () => {
      idleTlRef.current?.kill();
      idleTlRef.current = null;

      const slices = [slice1Ref.current, slice2Ref.current, slice3Ref.current];

      gsap.set(logoWrapRef.current, { y: 0 });
      gsap.set(baseImgRef.current, { opacity: 0 });
      gsap.set(slices, {
        y: 0,
        rotation: 0,
        scale: 1,
        opacity: 1,
      });

      if (isReduced) {
        gsap.set(slices, { opacity: 0 });
        gsap.fromTo(
          baseImgRef.current,
          { opacity: 0 },
          {
            opacity: 1,
            duration: 0.2,
            ease: "power1.out",
            onComplete: () => onComplete?.(),
          }
        );
        return;
      }

      gsap.set(slices, {
        y: 38,
        rotation: -2,
        scale: 0.9,
        opacity: 0,
      });

      const startIdleLoop = () => {
        const idle = gsap.timeline({ repeat: -1, yoyo: true });
        idle
          .to(logoWrapRef.current, {
            y: -4,
            duration: 2.1,
            ease: "sine.inOut",
          })
          .to(logoWrapRef.current, {
            y: 4,
            duration: 4.2,
            ease: "sine.inOut",
            yoyo: true,
            repeat: -1,
          });
        idleTlRef.current = idle;
      };

      const tl = gsap.timeline({
        onComplete: () => {
          onComplete?.();
          startIdleLoop();
        },
      });

      // Staggered physical entrance across the 3 slices (pure transforms + opacity)
      tl.to(slices, {
        y: 0,
        rotation: 0,
        scale: 1,
        opacity: 1,
        duration: 0.75,
        stagger: 0.085,
        ease: "back.out(1.35)",
      }).to(
        baseImgRef.current,
        {
          opacity: 1,
          duration: 0.15,
          ease: "none",
        },
        "-=0.2"
      );
    },
    { scope: rootRef, dependencies: [replayKey, isReduced] }
  );

  return (
    <div
      ref={rootRef}
      className="relative flex items-center justify-center select-none"
      style={{ backgroundColor: "transparent", boxShadow: "none" }}
      aria-label="MinusOne logo"
    >
      <div
        ref={logoWrapRef}
        className={`relative z-10 ${sizeClassName}`}
        style={{ backgroundColor: "transparent", boxShadow: "none" }}
      >
        {/* Full un-clipped base image */}
        <img
          ref={baseImgRef}
          src={minusOneLogo}
          alt="MinusOne"
          draggable={false}
          className="block h-auto w-full object-contain"
          style={{ backgroundColor: "transparent", boxShadow: "none" }}
        />

        {/* Slice 1: "—o" */}
        <img
          ref={slice1Ref}
          src={minusOneLogo}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 block h-full w-full object-contain"
          style={{
            backgroundColor: "transparent",
            boxShadow: "none",
            clipPath: "inset(0 46% 0 0)",
          }}
        />

        {/* Slice 2: "n" */}
        <img
          ref={slice2Ref}
          src={minusOneLogo}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 block h-full w-full object-contain"
          style={{
            backgroundColor: "transparent",
            boxShadow: "none",
            clipPath: "inset(0 25% 0 54%)",
          }}
        />

        {/* Slice 3: "e" */}
        <img
          ref={slice3Ref}
          src={minusOneLogo}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 block h-full w-full object-contain"
          style={{
            backgroundColor: "transparent",
            boxShadow: "none",
            clipPath: "inset(0 0 0 75%)",
          }}
        />
      </div>
    </div>
  );
}
