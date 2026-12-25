import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const codeHealthPath = path.resolve(
  "src/components/views/CodeHealth.jsx"
);

test("CodeHealth source-navigation buttons use positional onOpenFile(file, start, end, symbol) contract", () => {
  const src = fs.readFileSync(codeHealthPath, "utf8");

  // Must define openFindingSource helper calling onOpenFile with positional args
  assert.match(src, /const\s+openFindingSource\s*=\s*\(filePath,\s*lineStart,\s*lineEnd,\s*symbolId\)/);
  assert.match(src, /onOpenFile\(filePath,\s*start,\s*end,\s*symbolId\s*\|\|\s*undefined\)/);

  // Must NOT pass an object literal { path: ... } to onOpenFile
  assert.equal(/onOpenFile\??\.\s*\(\s*\{/.test(src), false);

  // All four finding sections must wire openFindingSource with stopPropagation and tooltip
  assert.match(src, /openFindingSource\(fn\.file,\s*fn\.line_start,\s*fn\.line_end,\s*fn\.fqn\)/);
  assert.match(src, /openFindingSource\(h\.file,\s*h\.line_start,\s*h\.line_end,\s*h\.symbol\)/);
  assert.match(src, /openFindingSource\(f\.file,\s*f\.line_start,\s*f\.line_end,\s*f\.symbol\)/);
  assert.match(src, /openFindingSource\(loc\.file,\s*loc\.line_start,\s*loc\.line_end\)/);
  assert.match(src, /title="Open in Source Explorer"/);
});
