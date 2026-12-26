import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("MinusOneWordmark renders static '− one' lockup with no animation classes, canvas, or rAF code", () => {
  const source = fs.readFileSync(
    new URL("../src/components/MinusOneWordmark.jsx", import.meta.url),
    "utf8",
  );

  // Must render the minus bar and "one" text
  assert.match(source, /mo-wm-bar/);
  assert.match(source, /mo-wm-word/);
  assert.match(source, />[\s\n]*one[\s\n]*</);

  // No intro animation classes — logo is fully static
  assert.doesNotMatch(source, /mo-wm-bar-animated/);
  assert.doesNotMatch(source, /mo-wm-word-animated/);
  assert.doesNotMatch(source, /mo-wm-animated/);

  // No canvas, pixel-formation, or rAF code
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

test("styles.css retains logo geometry and dark navy theme, with no intro animation classes", () => {
  const css = fs.readFileSync(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );

  // Core static logo classes still present
  assert.match(css, /\.mo-wm-hero\s*\{/);
  assert.match(css, /\.mo-wm-bar\s*\{/);
  assert.match(css, /\.mo-wm-word\s*\{/);

  // Minus bar is a solid rectangle: border-radius: 0
  assert.match(css, /border-radius:\s*0/);

  // Carbon & Muted Teal background preserved
  assert.match(css, /background-color:\s*#0B0F14/);

  // Intro animation classes removed
  assert.doesNotMatch(css, /\.mo-wm-animated\s*\{/);
  assert.doesNotMatch(css, /\.mo-wm-bar-animated\s*\{/);
  assert.doesNotMatch(css, /\.mo-wm-word-animated\s*\{/);

  // Intro animation keyframes removed
  assert.doesNotMatch(css, /@keyframes mo-wm-bar-expand/);
  assert.doesNotMatch(css, /@keyframes mo-wm-bar-sweep/);
  assert.doesNotMatch(css, /@keyframes mo-wm-word-reveal/);
  assert.doesNotMatch(css, /@keyframes mo-wm-breathe/);
});

test("UploadForm has no intro overlay, no scene state, and no animation timers", () => {
  const source = fs.readFileSync(
    new URL("../src/components/UploadForm.jsx", import.meta.url),
    "utf8",
  );

  // No scene state machine
  assert.doesNotMatch(source, /scene.*reveal/);
  assert.doesNotMatch(source, /setScene/);
  assert.doesNotMatch(source, /getInitialScene/);

  // No intro overlay elements
  assert.doesNotMatch(source, /showIntroOverlay/);
  assert.doesNotMatch(source, /Skip Intro/);
  assert.doesNotMatch(source, /SkipForward/);
  assert.doesNotMatch(source, /introLogoRef/);

  // No animation timers driving the intro
  assert.doesNotMatch(source, /3[0-9]{3}.*clearTimeout|clearTimeout.*3[0-9]{3}/);

  // No canvas or pixel-formation code
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /getImageData/);

  // Logo reveal component used (branding preserved)
  assert.match(source, /MinusOneLogoReveal/);
});
