import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  HELP_REGISTRY,
  getHelpEntry,
  hasHelpEntry,
  listHelpIds,
} from "../src/data/helpRegistry.js";

test("helpRegistry provides feature, metric, and interaction explanations with required fields", () => {
  const ids = listHelpIds();
  assert.ok(ids.length >= 30);

  const levels = new Set(ids.map((id) => HELP_REGISTRY[id].level));
  assert.deepEqual([...levels].sort(), ["feature", "interaction", "metric"]);

  for (const id of ids) {
    const e = HELP_REGISTRY[id];
    assert.ok(e.title && e.whatItIs && e.howMinusOneDoesIt, `Incomplete entry: ${id}`);
  }
});

test("getHelpEntry returns distinct explanations, safe fallback for missing IDs, and dynamic context", () => {
  const wf = getHelpEntry("workflow-feature");
  const df = getHelpEntry("dataflow-feature");
  assert.notEqual(wf.title, df.title);
  assert.notEqual(wf.whatItIs, df.whatItIs);

  assert.equal(hasHelpEntry("nonexistent-help-id"), false);
  assert.equal(getHelpEntry("nonexistent-help-id"), null);

  const scored = getHelpEntry("metric-health-score", { score: 86 });
  assert.match(scored.contextNote, /86\/100/);
  assert.match(scored.contextNote, /Healthy/);

  const approx = getHelpEntry("metric-complexity", { confidence: "approximate", language: "javascript" });
  assert.match(approx.contextNote, /approximate/i);
  assert.match(approx.contextNote, /javascript/i);
});

test("ContextualHelp and InfoButton implement portal, Escape, outside-click, viewport clamping, and ARIA", () => {
  const src = fs.readFileSync(path.resolve("src/components/ui/ContextualHelp.jsx"), "utf8");
  assert.match(src, /createPortal/);
  assert.match(src, /e\.key === "Escape"/);
  assert.match(src, /mousedown/);
  assert.match(src, /e\.stopPropagation\(\)/);
  assert.match(src, /aria-expanded=\{open\}/);
  assert.match(src, /aria-controls=/);
  assert.match(src, /getBoundingClientRect/);
  assert.match(src, /if \(!entry\) return null/);
  assert.match(src, /onMouseEnter=/);
  assert.match(src, /onMouseLeave=/);
  assert.match(src, /onFocus=/);
  assert.match(src, /onBlur=/);
});

test("Contextual help InfoButton/helpId is integrated across all MinusOne workspaces", () => {
  const files = [
    "src/components/views/Overview.jsx",
    "src/components/views/RepoExplorer.jsx",
    "src/components/views/WorkflowExplorer.jsx",
    "src/components/views/DataFlowExplorer.jsx",
    "src/components/views/ArchView.jsx",
    "src/components/views/ChangeImpact.jsx",
    "src/components/views/CodeHealth.jsx",
    "src/components/views/AIAssistant.jsx",
    "src/components/ExportMenu.jsx",
    "src/components/UploadForm.jsx",
    "src/components/MainLayout.jsx",
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(rel), "utf8");
    assert.ok(
      content.includes("InfoButton") || content.includes("helpId="),
      `Expected contextual help in ${rel}`
    );
  }
});
