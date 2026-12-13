import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("MinusOneWordmark renders '− one' lockup with separate animated bar and word — no canvas or rAF code", () => {
  const source = fs.readFileSync(
    new URL("../src/components/MinusOneWordmark.jsx", import.meta.url),
    "utf8",
  );

  // Must render the minus bar and "one" text
  assert.match(source, /mo-wm-bar/);
  assert.match(source, /mo-wm-word/);
  assert.match(source, />[\s\n]*one[\s\n]*</);

  // Animated classes must be on the individual bar and word (3-stage requires separate timing)
  assert.match(source, /mo-wm-bar-animated/);
  assert.match(source, /mo-wm-word-animated/);

  // Must NOT contain any canvas, pixel, or rAF code
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /getImageData/);
  assert.doesNotMatch(source, /requestAnimationFrame/);
});

test("legacy circular Logo component is removed and unused", () => {
  const legacyLogoPath = new URL("../src/components/Logo.jsx", import.meta.url);
  assert.equal(fs.existsSync(legacyLogoPath), false);

  const uploadForm = fs.readFileSync(
    new URL("../src/components/UploadForm.jsx", import.meta.url),
    "utf8",
  );
  const mainLayout = fs.readFileSync(
    new URL("../src/components/MainLayout.jsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(uploadForm, /components\/Logo|from\s+["']\.\/Logo["']/);
  assert.doesNotMatch(mainLayout, /components\/Logo|from\s+["']\.\/Logo["']/);
});

test("styles.css defines 3-stage logo keyframes, correct bar proportions and dark navy theme", () => {
  const css = fs.readFileSync(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );

  // Core logo classes present
  assert.match(css, /\.mo-wm-hero\s*\{/);
  assert.match(css, /\.mo-wm-bar\s*\{/);
  assert.match(css, /\.mo-wm-word\s*\{/);

  // 3-stage keyframes
  assert.match(css, /@keyframes mo-wm-bar-expand/);   // Stage 1: bar expands
  assert.match(css, /@keyframes mo-wm-bar-sweep/);    // Stage 2: light sweep
  assert.match(css, /@keyframes mo-wm-word-reveal/);  // Stage 2: word sharpens
  assert.match(css, /@keyframes mo-wm-breathe/);      // Stage 3: breathing glow

  // Minus bar must be a solid rectangle: border-radius: 0
  assert.match(css, /border-radius:\s*0/);

  // Dark navy background preserved
  assert.match(css, /background-color:\s*#071721/);

  // Legacy keyframe stubs kept (no broken old references)
  assert.match(css, /@keyframes mo-ref-bar-expand/);
  assert.match(css, /@keyframes mo-ref-word-reveal/);
  assert.match(css, /@keyframes mo-ref-bar-sweep/);
});

test("UploadForm intro overlay is fixed-positioned and has teal atmospheric glow", () => {
  const source = fs.readFileSync(
    new URL("../src/components/UploadForm.jsx", import.meta.url),
    "utf8",
  );

  // Overlay must use fixed inset-0 for true viewport fill
  assert.match(source, /fixed inset-0/);

  // Atmospheric teal/cyan radial glow must be present
  assert.match(source, /radial-gradient/);
  // Must reference a cyan/teal color for the atmospheric halo
  assert.match(source, /34,211,238|13,59,76|0d3b4c/i);

  // No canvas or pixel-formation code
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /getImageData/);

  // No leftover flight state from old FLIP approach
  assert.doesNotMatch(source, /logoFlightStyle/);
  assert.doesNotMatch(source, /headerLogoRef/);
});
