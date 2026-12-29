import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildAISelectionContext,
  toAISelectionPayload,
} from "../src/utils/aiSelectionContext.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("buildAISelectionContext builds accurate context across all six visualization views without inventing metadata", () => {
  // 1. Function Map
  const fnCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "knowledge",
    node: {
      id: "app/services/parsers/python_parser.py::parse_python_file",
      label: "parse_python_file",
      type: "function",
      metadata: {
        file: "app/services/parsers/python_parser.py",
        line: 18,
        end_line: 72,
        params: ["path", "source"],
        returns: "dict",
      },
    },
    symbolContext: {
      symbol: {
        id: "app/services/parsers/python_parser.py::parse_python_file",
        name: "parse_python_file",
        type: "function",
        file: "app/services/parsers/python_parser.py",
        line_start: 18,
        line_end: 72,
      },
      relationships: {
        callers: [{ id: "analyze_repo", name: "analyze_repo" }],
        callees: [{ id: "ast.parse", name: "ast.parse" }],
      },
    },
  });

  assert.equal(fnCtx.viewLabel, "Function Map");
  assert.equal(fnCtx.elementName, "parse_python_file");
  assert.equal(fnCtx.elementType, "function");
  assert.equal(fnCtx.filePath, "app/services/parsers/python_parser.py");
  assert.equal(fnCtx.lineStart, 18);
  assert.equal(fnCtx.lineEnd, 72);
  assert.deepEqual(fnCtx.relationships.callers, ["analyze_repo"]);
  assert.deepEqual(fnCtx.relationships.callees, ["ast.parse"]);
  assert.equal(fnCtx.layer, null);

  // 2. Simplified Map (module_group)
  const simpCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "simplified",
    node: {
      id: "mod:services",
      label: "app/services",
      type: "module_group",
      metadata: {
        responsibility: "Core analysis services",
        grouping_confidence: "high",
        files: ["app/services/analyzer.py", "app/services/parser.py"],
      },
    },
    extra: { scopeLevel: "application" },
  });
  assert.equal(simpCtx.viewLabel, "Simplified Map");
  assert.equal(simpCtx.elementType, "module_group");
  assert.equal(simpCtx.description, "Core analysis services");
  assert.deepEqual(simpCtx.hierarchy.files, [
    "app/services/analyzer.py",
    "app/services/parser.py",
  ]);
  assert.equal(simpCtx.metadata.scope_level, "application");

  // 3. Dependency Graph (external package)
  const pkgCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "dependencies",
    node: { id: "fastapi", label: "fastapi", type: "package" },
  });
  assert.equal(pkgCtx.viewLabel, "Dependency Graph");
  assert.equal(pkgCtx.elementType, "package");
  assert.equal(pkgCtx.filePath, null);

  // 4. Layer Architecture (directory)
  const archCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "architecture",
    node: {
      id: "app/routers",
      label: "routers",
      type: "directory",
      metadata: { layer: "API Layer", file_count: 6 },
    },
  });
  assert.equal(archCtx.viewLabel, "Layer Architecture");
  assert.equal(archCtx.layer, "API Layer");
  assert.equal(archCtx.metadata.file_count, 6);

  // 5. Workflow Explorer
  const wfCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "workflows",
    node: {
      id: "wf-node-1",
      label: "validate_upload()",
      type: "function_call",
      file: "app/routers/upload.py",
      line_start: 44,
      inputs: ["file"],
      outputs: ["zip_path"],
    },
    extra: { workflowName: "Upload Pipeline", workflowDescription: "Validates ZIP archive" },
  });
  assert.equal(wfCtx.viewLabel, "Workflow Explorer");
  assert.equal(wfCtx.description, "Validates ZIP archive");
  assert.deepEqual(wfCtx.relationships.inputs, ["file"]);
  assert.deepEqual(wfCtx.relationships.outputs, ["zip_path"]);

  // 6. Data Flow
  const dfCtx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "dataflow",
    node: {
      id: "df-var-1",
      label: "cleaned_nodes",
      type: "variable",
      file: "app/dataflow_store.py",
      line_start: 17,
      operation: "filter valid nodes",
      transform_kind: "filter",
    },
  });
  assert.equal(dfCtx.viewLabel, "Data Flow");
  assert.equal(dfCtx.filePath, "app/dataflow_store.py");
  assert.equal(dfCtx.lineStart, 17);
  assert.equal(dfCtx.description, "filter valid nodes");
  assert.equal(dfCtx.metadata.transform_kind, "filter");
});

test("toAISelectionPayload produces bounded backend payload", () => {
  const ctx = buildAISelectionContext({
    sessionId: "sess-1",
    repositoryName: "MinusOne",
    viewId: "knowledge",
    node: { id: "main.py", label: "main.py", type: "file" },
  });
  const payload = toAISelectionPayload(ctx);
  assert.equal(payload.repository_name, "MinusOne");
  assert.equal(payload.view_id, "knowledge");
  assert.equal(payload.view_label, "Function Map");
  assert.equal(payload.element_name, "main.py");
  assert.equal(payload.file_path, "main.py");
  assert.equal(toAISelectionPayload(null), null);
});

test("All six visualizations, MainLayout, AIAssistant, and backend router are wired for Option B", () => {
  const files = [
    "src/components/NodeDetail.jsx",
    "src/components/SimplifiedExplorer.jsx",
    "src/components/views/WorkflowExplorer.jsx",
    "src/components/views/DataFlowExplorer.jsx",
    "src/components/views/ArchView.jsx",
    "src/components/MainLayout.jsx",
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(rootDir, rel), "utf8");
    assert.match(content, /onAskAI/, `${rel} should reference onAskAI`);
  }

  const aiAssistant = fs.readFileSync(path.join(rootDir, "src/components/views/AIAssistant.jsx"), "utf8");
  assert.match(aiAssistant, /preloadedContext/);
  assert.match(aiAssistant, /toAISelectionPayload/);

  const mainLayout = fs.readFileSync(path.join(rootDir, "src/components/MainLayout.jsx"), "utf8");
  assert.match(mainLayout, /preserveAIContext/);
  assert.match(mainLayout, /setAiSelectionContext\(null\)/);

  const aiRouter = fs.readFileSync(path.join(rootDir, "app/routers/ai.py"), "utf8");
  assert.match(aiRouter, /class SelectionContext/);
  assert.match(aiRouter, /selection_context:\s*SelectionContext\s*\|\s*None/);
});
