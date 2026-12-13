import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("MinusOneWordmark renders clean '− one' lockup with no particle or canvas code", () => {
  const source = fs.readFileSync(
    new URL("../src/components/MinusOneWordmark.jsx", import.meta.url),
    "utf8",
  );

  // Must render the minus bar and "one" text
  assert.match(source, /mo-ref-bar/);
  assert.match(source, /mo-ref-word/);
  assert.match(source, />[\s\n]*one[\s\n]*</);

  // Must NOT contain any particle, canvas, or frame-loop code
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /particle/i);
  assert.doesNotMatch(source, /getImageData/);
  assert.doesNotMatch(source, /requestAnimationFrame/);

  // Must NOT contain old per-element animation classes (bar-animated, word-animated)
  assert.doesNotMatch(source, /mo-ref-bar-animated/);
  assert.doesNotMatch(source, /mo-ref-word-animated/);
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

test("styles.css defines fade-in/hold/fade-out logo keyframes and preserves dark navy theme", () => {
  const css = fs.readFileSync(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );

  // Core logo classes
  assert.match(css, /\.mo-ref-logo-hero\s*\{/);
  assert.match(css, /\.mo-ref-bar\s*\{/);
  assert.match(css, /\.mo-ref-word\s*\{/);

  // New unified reveal keyframe (fade-in + hold + fade-out in one timeline)
  assert.match(css, /@keyframes mo-ref-logo-reveal/);

  // Breathing glow keyframe for the hold phase
  assert.match(css, /@keyframes mo-ref-breathe/);

  // Minus bar must be a solid rectangle: no border-radius other than 0
  assert.match(css, /border-radius:\s*0/);

  // Dark navy background preserved
  assert.match(css, /background-color:\s*#071721/);

  // Legacy keyframe stubs kept (no broken references)
  assert.match(css, /@keyframes mo-ref-bar-expand/);
  assert.match(css, /@keyframes mo-ref-word-reveal/);
  assert.match(css, /@keyframes mo-ref-bar-sweep/);
});

test("UploadForm intro overlay includes background radial glow and no logo flight transform", () => {
  const source = fs.readFileSync(
    new URL("../src/components/UploadForm.jsx", import.meta.url),
    "utf8",
  );

  // Background radial glow must be present in the overlay
  assert.match(source, /radial-gradient/);

  // No particle/canvas/pixel intro code
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /particle/i);
  assert.doesNotMatch(source, /getImageData/);

  // Logo flight state variables must be gone
  assert.doesNotMatch(source, /logoFlightStyle/);
  assert.doesNotMatch(source, /headerLogoRef/);
});
