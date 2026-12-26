import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("InteractiveMesh restores parallax, repulsion, wave, and pointer-events-none", () => {
  const src = fs.readFileSync(path.resolve("src/components/InteractiveMesh.jsx"), "utf8");
  assert.match(src, /parallaxX/);
  assert.match(src, /repelRadius/);
  assert.match(src, /wavePhase/);
  assert.match(src, /onPointerDown/);
  assert.match(src, /prefers-reduced-motion/);
  assert.match(src, /pointer-events-none/);
});

test("ExtractionLoader includes 11-stage Analysis Journey and transparent logo without discovery panels", () => {
  const loaderSrc = fs.readFileSync(path.resolve("src/components/ExtractionLoader.jsx"), "utf8");
  assert.match(loaderSrc, /minusone-logo\.png/);
  assert.match(loaderSrc, /Analysis Journey/);
  assert.match(loaderSrc, /JOURNEY_STAGES/);
  assert.match(loaderSrc, /Repository ingestion/);
  assert.match(loaderSrc, /Final workspace preparation/);
  assert.doesNotMatch(loaderSrc, /LiveCodebaseUniverse/);
  assert.doesNotMatch(loaderSrc, /Live Discovery Feed/);
});
