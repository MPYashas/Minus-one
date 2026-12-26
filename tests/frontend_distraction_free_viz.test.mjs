import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("mo-graph-canvas uses opaque flat static surface with no gradient", () => {
  const css = fs.readFileSync(path.resolve("src/styles.css"), "utf8");
  const match = css.match(/\.mo-graph-canvas\s*\{[^}]*\}/);
  assert.ok(match, ".mo-graph-canvas rule must exist");
  assert.match(match[0], /background-color:\s*(?:var\(--bg-app\)|#0B0F14)/);
  assert.match(match[0], /background-image:\s*none/);
  assert.doesNotMatch(match[0], /radial-gradient/);
});

test("InteractiveMesh remains active for surrounding UI while graph canvases stay opaque", () => {
  const meshSrc = fs.readFileSync(path.resolve("src/components/InteractiveMesh.jsx"), "utf8");
  assert.doesNotMatch(meshSrc, /style\.opacity = performanceMode === "graph" \? "0" : "1"/);
});
