import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("WorkflowExplorer, DataFlowExplorer, CodeHealth, SourceViewer, and UploadForm guard toLocaleString calls", () => {
  const wf = fs.readFileSync(path.resolve("src/components/views/WorkflowExplorer.jsx"), "utf8");
  assert.doesNotMatch(wf, /payload\.total_workflows\.toLocaleString\(/);
  assert.doesNotMatch(wf, /payload\.total_functions_involved\.toLocaleString\(/);
  assert.match(wf, /\(payload\.total_workflows \?\? 0\)\.toLocaleString\(/);
  assert.match(wf, /\(payload\.total_functions_involved \?\? 0\)\.toLocaleString\(/);

  const df = fs.readFileSync(path.resolve("src/components/views/DataFlowExplorer.jsx"), "utf8");
  assert.doesNotMatch(df, /summary\.total_nodes\.toLocaleString\(/);
  assert.doesNotMatch(df, /summary\.total_edges\.toLocaleString\(/);
  assert.match(df, /\(summary\.total_nodes \?\? 0\)\.toLocaleString\(/);

  const ch = fs.readFileSync(path.resolve("src/components/views/CodeHealth.jsx"), "utf8");
  assert.doesNotMatch(ch, /health\.summary\.file_count\.toLocaleString\(/);

  const sv = fs.readFileSync(path.resolve("src/components/SourceViewer.jsx"), "utf8");
  assert.doesNotMatch(sv, /state\.file\.line_count\.toLocaleString\(/);

  const uf = fs.readFileSync(path.resolve("src/components/UploadForm.jsx"), "utf8");
  assert.match(uf, /Number\.isFinite\(Number\(sess\.last_accessed_at\)\)/);
});
