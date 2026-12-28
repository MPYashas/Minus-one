import test from "node:test";
import assert from "node:assert/strict";
import {
  SEARCH_MODE_CONFIG,
  buildModeSearchIndex,
  searchModeEntities,
  splitHighlightSegments,
} from "../src/utils/visualSearch.js";
import { simplifyGraphData } from "../src/utils/graphSimplification.js";

const SAMPLE_DATA = {
  knowledge_graph: {
    nodes: [
      { id: "cls:AuthService", label: "AuthService", type: "class", metadata: { file: "app/auth.py", line: 10 } },
      { id: "fn:verify_token", label: "verify_token", type: "function", metadata: { file: "app/auth.py", line: 42 } },
      { id: "var:TOKEN_TTL", label: "TOKEN_TTL", type: "variable", metadata: { file: "app/auth.py", line: 5 } },
      { id: "app/auth.py", label: "auth.py", type: "file", metadata: {} },
    ],
    edges: [],
  },
  dependency_graph: {
    nodes: [
      { id: "app/auth.py", label: "auth.py", type: "file", metadata: { layer: "Security", is_entry_point: true } },
      { id: "pkg:fastapi", label: "fastapi", type: "package", metadata: {} },
    ],
    edges: [{ source: "app/auth.py", target: "pkg:fastapi", type: "imports" }],
  },
  architecture_map: {
    nodes: [
      { id: "app/routers", label: "routers", type: "directory", metadata: { layer: "API", file_count: 8, has_entry_point: true } },
      { id: "app/services", label: "services", type: "directory", metadata: { layer: "Service", file_count: 5 } },
    ],
    edges: [],
  },
};

const SAMPLE_PRELOADED = {
  workflowsPayload: {
    workflows: [
      { id: "wf:login", name: "Login Flow", entry_point: "login", entry_kind: "api_endpoint", file: "app/routers/auth.py", step_count: 4 },
    ],
  },
  dataflowSummary: {
    functions: [{ fqn: "app.auth.verify_token", name: "verify_token", file: "app/auth.py", variable_count: 3 }],
    files: [{ file: "app/auth.py" }],
  },
};

test("all six modes have search config and buildModeSearchIndex produces mode-specific items", () => {
  const modes = ["simplified", "knowledge", "dependencies", "architecture", "workflows", "dataflow"];
  for (const mode of modes) {
    assert.ok(SEARCH_MODE_CONFIG[mode], `Missing config for ${mode}`);
  }

  // 1. Simplified Map
  const simpIndex = buildModeSearchIndex("simplified", {
    data: SAMPLE_DATA,
    fileIndex: [{ path: "app/auth.py", name: "auth.py" }],
    simplifiedState: {
      nodes: [{ id: "mod:auth", label: "Authentication", type: "module_group", metadata: { responsibility: "Auth", file_count: 2 } }],
    },
  });
  const simpRes = searchModeEntities(simpIndex, "Auth", "simplified");
  assert.equal(simpRes[0].kind, "module_group");

  // 2. Function Map
  const kgIndex = buildModeSearchIndex("knowledge", { data: SAMPLE_DATA });
  const kgRes = searchModeEntities(kgIndex, "auth", "knowledge");
  assert.equal(kgRes[0].kind, "class");
  assert.ok(kgIndex.some((i) => i.kind === "variable" && i.label === "TOKEN_TTL"));

  // 3. Dependency Graph
  const depIndex = buildModeSearchIndex("dependencies", { data: SAMPLE_DATA });
  const depPkg = searchModeEntities(depIndex, "fastapi", "dependencies");
  assert.equal(depPkg[0].kind, "package");
  assert.ok(depIndex.some((i) => i.kind === "import"));

  // 4. Layer Architecture
  const archIndex = buildModeSearchIndex("architecture", { data: SAMPLE_DATA });
  const archLayer = searchModeEntities(archIndex, "API", "architecture");
  assert.equal(archLayer[0].kind, "layer");

  // 5. Workflow Explorer
  const wfIndex = buildModeSearchIndex("workflows", {
    data: SAMPLE_DATA,
    preloadedData: SAMPLE_PRELOADED,
    workflowState: {
      workflows: SAMPLE_PRELOADED.workflowsPayload.workflows,
      activeWorkflow: {
        id: "wf:login",
        name: "Login Flow",
        file: "app/routers/auth.py",
        nodes: [{ id: "step:1", label: "validate_credentials()", type: "call", file: "app/auth.py", line_start: 15 }],
      },
    },
  });
  const wfRes = searchModeEntities(wfIndex, "Login", "workflows");
  assert.equal(wfRes[0].kind, "entry_point");
  assert.ok(wfIndex.some((i) => i.kind === "call" && i.label === "validate_credentials()"));

  // 6. Data Flow
  const dfIndex = buildModeSearchIndex("dataflow", {
    data: SAMPLE_DATA,
    preloadedData: SAMPLE_PRELOADED,
    dataflowState: {
      summary: SAMPLE_PRELOADED.dataflowSummary,
      nodes: [
        { id: "df:token", label: "jwt_token", type: "variable", operation: "assign", file: "app/auth.py", line_start: 44 },
        { id: "df:param", label: "raw_header", type: "parameter", operation: "input", file: "app/auth.py", line_start: 42 },
      ],
    },
  });
  const dfRes = searchModeEntities(dfIndex, "jwt", "dataflow");
  assert.equal(dfRes[0].kind, "variable");
});

test("splitHighlightSegments splits matching substrings case-insensitively", () => {
  const segs = splitHighlightSegments("AuthService", "serv");
  assert.deepEqual(segs, [
    { text: "Auth", match: false },
    { text: "Serv", match: true },
    { text: "ice", match: false },
  ]);
});

test("simplifyGraphData preserves pinnedNodeId even when hidden by active filters", () => {
  const nodes = [
    { id: "file:a.py", label: "a.py", type: "file" },
    { id: "pkg:lodash", label: "lodash", type: "package" },
  ];
  const edges = [{ source: "file:a.py", target: "pkg:lodash", type: "imports" }];

  const hidden = simplifyGraphData(nodes, edges, { hideExternal: true });
  assert.equal(hidden.nodes.some((n) => n.id === "pkg:lodash"), false);

  const revealed = simplifyGraphData(nodes, edges, {
    hideExternal: true,
    pinnedNodeId: "pkg:lodash",
  });
  assert.equal(revealed.nodes.some((n) => n.id === "pkg:lodash"), true);
  assert.equal(revealed.edges.length, 1);
});
