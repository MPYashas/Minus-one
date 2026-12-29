import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("QuickWorkspaceShortcuts renders collapsed trigger and upward hover-activated drop-up menu", () => {
  const src = fs.readFileSync(
    path.join(rootDir, "src/components/QuickWorkspaceShortcuts.jsx"),
    "utf8"
  );

  // Compact trigger with Quick Workspace label + upward chevron + foggy glass
  assert.match(src, /Quick Workspace/);
  assert.match(src, /ChevronUp/);
  assert.match(src, /mo-foggy-glass-trigger/);
  assert.match(src, /mo-foggy-glass-panel/);
  assert.match(src, /aria-haspopup="menu"/);
  assert.match(src, /aria-expanded=\{isExpanded\}/);

  const css = fs.readFileSync(path.join(rootDir, "src/styles.css"), "utf8");
  assert.match(css, /\.mo-foggy-glass-trigger/);
  assert.match(css, /\.mo-foggy-glass-panel/);
  assert.match(css, /\.mo-sidebar-glass/);
  assert.match(css, /backdrop-filter:\s*blur\(32px\)/);

  // Upward drop-up positioning + hover bridge + high z-index
  assert.match(src, /bottom-full/);
  assert.match(src, /z-\[85\]/);
  assert.match(src, /pb-1\.5/);

  // Hover open/close with anti-flicker delay + workspace change reset
  assert.match(src, /onMouseEnter=\{handleMouseEnter\}/);
  assert.match(src, /onMouseLeave=\{handleMouseLeave\}/);
  assert.match(src, /clearCloseTimer/);
  assert.match(src, /setTimeout\([\s\S]*?160\)/);
  assert.match(src, /\[currentSessionId,\s*clearCloseTimer\]/);

  // Touch and keyboard accessibility
  assert.match(src, /isCoarsePointer/);
  assert.match(src, /e\.key === "Enter" \|\| e\.key === " "/);
  assert.match(src, /e\.key === "Escape"/);

  // All 4 existing actions preserved
  for (const label of [
    "Recent Workspaces",
    "Open Workspace",
    "Switch Workspace",
    "Analyze Repository",
  ]) {
    assert.match(src, new RegExp(label), `Missing action ${label}`);
  }
});
