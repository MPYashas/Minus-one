import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("AIEvidencePanel renders confidence indicators and connects execution paths, deps, and dataflow to existing views", () => {
  const panel = fs.readFileSync(
    path.join(rootDir, "src/components/ai/AIEvidencePanel.jsx"),
    "utf8"
  );

  for (const conf of ["verified", "inferred", "approximate", "unresolved"]) {
    assert.match(panel, new RegExp(conf), `Missing confidence indicator ${conf}`);
  }
  assert.match(panel, /onOpenFile\?\.\(/);
  assert.match(panel, /onNavigateToView\("functions"/);
  assert.match(panel, /onNavigateToView\("workflows"/);
  assert.match(panel, /onNavigateToView\("dependencies"/);
  assert.match(panel, /onNavigateToView\("dataflow"/);
  assert.match(panel, /onInvalidRef\?\.\(/);
});

test("AIAssistant stores structured evidence and preserves session-scoped conversation context", () => {
  const ai = fs.readFileSync(
    path.join(rootDir, "src/components/views/AIAssistant.jsx"),
    "utf8"
  );
  assert.match(ai, /AIEvidencePanel/);
  assert.match(ai, /sessionMessagesCache/);
  assert.match(ai, /execution_paths/);
  assert.match(ai, /workflow_evidence/);
  assert.match(ai, /dataflow_evidence/);
  assert.match(ai, /relationship_evidence/);
  assert.match(ai, /onNavigateToView/);
});
