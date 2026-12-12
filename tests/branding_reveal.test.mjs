import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("MinusOneWordmark uses clean 3-stage DOM reveal with no particle or canvas code", () => {
  const source = fs.readFileSync(
    new URL("../src/components/MinusOneWordmark.jsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /mo-ref-bar/);
  assert.match(source, /mo-ref-word/);
  assert.match(source, />[\s\n]*one[\s\n]*</);
  assert.doesNotMatch(source, /<canvas/i);
  assert.doesNotMatch(source, /particle/i);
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

test("styles.css defines prominent 3-stage logo reveal keyframes and keeps dark navy theme", () => {
  const css = fs.readFileSync(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );
  assert.match(css, /\.mo-ref-logo-hero\s*\{/);
  assert.match(css, /@keyframes mo-ref-bar-expand/);
  assert.match(css, /@keyframes mo-ref-word-reveal/);
  assert.match(css, /@keyframes mo-ref-bar-sweep/);
  assert.match(css, /@keyframes mo-ref-breathe/);
  assert.match(css, /background-color:\s*#071721/);
});
