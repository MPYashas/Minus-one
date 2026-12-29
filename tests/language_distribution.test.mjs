import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { computeLanguageDistribution } from "../src/utils/languageStats.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("computeLanguageDistribution handles 1, 2, 3, and 6+ languages with exact 100% bar sum", () => {
  // 1 language
  const one = computeLanguageDistribution({
    language_breakdown: [{ id: "python", name: "Python", files: 42 }],
  });
  assert.equal(one.totalFiles, 42);
  assert.equal(one.segments.length, 1);
  assert.equal(one.segments[0].pctLabel, "100.0%");
  assert.equal(one.segments[0].barWidthPct, 100);

  // 2 languages
  const two = computeLanguageDistribution({
    language_breakdown: [
      { id: "python", name: "Python", files: 30 },
      { id: "js", name: "JavaScript", files: 70 },
    ],
  });
  assert.equal(two.totalFiles, 100);
  assert.equal(two.segments[0].name, "JavaScript");
  assert.equal(two.segments[0].pctLabel, "70.0%");
  assert.equal(two.segments[1].pctLabel, "30.0%");

  // 3 languages
  const three = computeLanguageDistribution({
    language_breakdown: [
      { id: "python", name: "Python", files: 113 },
      { id: "jsx", name: "JSX", files: 44 },
      { id: "js", name: "JavaScript", files: 27 },
    ],
  });
  assert.equal(three.totalFiles, 184);
  assert.equal(three.segments[0].pctLabel, "61.4%");
  assert.equal(three.segments[1].pctLabel, "23.9%");
  assert.equal(three.segments[2].pctLabel, "14.7%");
  const sum3 = three.segments.reduce((a, s) => a + s.barWidthPct, 0);
  assert.ok(Math.abs(sum3 - 100) < 1e-6);

  // 7 languages
  const seven = computeLanguageDistribution({
    language_breakdown: [
      { id: "py", name: "Python", files: 50 },
      { id: "ts", name: "TypeScript", files: 35 },
      { id: "js", name: "JavaScript", files: 20 },
      { id: "go", name: "Go", files: 15 },
      { id: "rs", name: "Rust", files: 10 },
      { id: "java", name: "Java", files: 7 },
      { id: "md", name: "Markdown", files: 3 },
    ],
  });
  assert.equal(seven.segments.length, 7);
  const sum7 = seven.segments.reduce((a, s) => a + s.barWidthPct, 0);
  assert.ok(Math.abs(sum7 - 100) < 1e-6);
});

test("computeLanguageDistribution handles empty, zero, and missing file counts gracefully", () => {
  const empty = computeLanguageDistribution({});
  assert.equal(empty.totalFiles, 0);
  assert.deepEqual(empty.segments, []);

  const zero = computeLanguageDistribution({
    language_breakdown: [{ id: "py", name: "Python", files: 0 }],
  });
  assert.equal(zero.totalFiles, 0);
  assert.equal(zero.segments[0].pctLabel, "0.0%");

  const legacy = computeLanguageDistribution({ languages: ["Python", "Go"] });
  assert.equal(legacy.totalFiles, 0);
  assert.equal(legacy.segments.length, 2);
  assert.equal(legacy.segments[0].files, null);
});

test("LanguageDistribution keeps fixed right-side width, fixed-width bar, and moves counts into (i) popover", () => {
  const comp = fs.readFileSync(
    path.join(rootDir, "src/components/LanguageDistribution.jsx"),
    "utf8"
  );
  assert.match(comp, /w-\[280px\]/);
  assert.match(comp, /language-distribution-bar/);
  assert.match(comp, /language-info-popover/);
  assert.match(comp, /Partial Analysis/);
  assert.match(comp, /Analysis Complete/);
  assert.match(comp, /Escape/);
  assert.match(comp, /overflow-y-auto/);

  // Inline list renders Language (pct) without file counts
  const inlineSection = comp.slice(
    comp.indexOf("language-inline-list"),
    comp.indexOf("language-distribution-bar")
  );
  assert.doesNotMatch(inlineSection, /seg\.files\.toLocaleString/);

  // Synchronized rAF ease-out animation + reduced-motion + cleanup
  assert.match(comp, /requestAnimationFrame/);
  assert.match(comp, /cancelAnimationFrame/);
  assert.match(comp, /prefers-reduced-motion: reduce/);
  assert.match(comp, /barWidthPct \* progress/);
  assert.match(comp, /seg\.pct \* progress/);

  // PageHeader prevents wrapping actions below header on desktop/tablet
  const prim = fs.readFileSync(
    path.join(rootDir, "src/components/ui/Primitives.jsx"),
    "utf8"
  );
  assert.match(prim, /sm:flex-row sm:items-start sm:justify-between/);
  assert.match(prim, /min-w-0 flex-1/);
  assert.match(prim, /shrink-0 items-center justify-end/);
});
