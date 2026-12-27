import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { escapeHtml } from "../src/utils/graphHelpers.js";
import {
  buildNodeTooltipHtml,
  filterWorkflowGraph,
  layoutWorkflowGraph,
} from "../src/utils/workflowLayout.js";
import {
  buildLocalSymbolFallback,
  pushNavigationHistory,
} from "../src/utils/symbolNavigation.js";
import {
  buildSimplifiedTooltipHtml,
  simplifyGraphData,
} from "../src/utils/graphSimplification.js";
import {
  buildDataflowTooltipHtml,
  computeDataJourney,
  filterDataflowGraph,
  layoutDataflowGraph,
} from "../src/utils/dataflowLayout.js";
import { HIGHLIGHT_LANGS, highlightCode } from "../src/utils/highlight.js";

test("repository-controlled tooltip values are HTML escaped", () => {
  const payload = '<img src=x onerror="alert(1)">&' + "'";
  assert.equal(
    escapeHtml(payload),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;",
  );
});

test("nullish tooltip values do not produce unsafe markup", () => {
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
  assert.equal(escapeHtml(42), "42");
});

test("all D3 tooltip components escape repository-controlled values", () => {
  const architecture = fs.readFileSync(
    new URL("../src/components/ArchitectureMap.jsx", import.meta.url),
    "utf8",
  );
  const dependencies = fs.readFileSync(
    new URL("../src/components/DependencyGraph.jsx", import.meta.url),
    "utf8",
  );
  const knowledge = fs.readFileSync(
    new URL("../src/components/KnowledgeGraph.jsx", import.meta.url),
    "utf8",
  );

  assert.match(architecture, /escapeHtml\(d\.label\)/);
  assert.match(architecture, /escapeHtml\(d\.metadata\?\.layer/);
  assert.match(dependencies, /escapeHtml\(d\.label\)/);
  assert.match(dependencies, /escapeHtml\(d\.metadata\?\.module/);
  assert.match(knowledge, /escapeHtml\(d\.label\)/);
  assert.match(knowledge, /\.map\(escapeHtml\)/);
});

test("workflow node tooltips escape repository-controlled values", () => {
  const workflowCanvas = fs.readFileSync(
    new URL("../src/components/WorkflowCanvas.jsx", import.meta.url),
    "utf8",
  );
  assert.match(workflowCanvas, /buildNodeTooltipHtml\(d\)/);

  const html = buildNodeTooltipHtml({
    type: "function_call",
    label: '<script>alert(1)</script>',
    file: 'dir/<img src=x>.py',
    line_start: 10,
    line_end: 15,
    inputs: ['<bad>'],
    outputs: ['ok&1'],
  });
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;bad&gt;/);
  assert.match(html, /ok&amp;1/);
});

test("filterWorkflowGraph contracts hidden nodes cleanly and layoutWorkflowGraph handles cycles", () => {
  const nodes = [
    { id: "n1", type: "start", label: "START", abstraction_level: "high" },
    { id: "n2", type: "condition", label: "x > 0?", abstraction_level: "detail" },
    { id: "n3", type: "loop", label: "for i in items", abstraction_level: "detail" },
    { id: "n4", type: "function_call", label: "save(i)", abstraction_level: "high" },
    { id: "n5", type: "end", label: "END", abstraction_level: "high" },
  ];
  const edges = [
    { id: "e1", source: "n1", target: "n2", type: "sequential", label: "" },
    { id: "e2", source: "n2", target: "n3", type: "true_branch", label: "YES" },
    { id: "e3", source: "n3", target: "n4", type: "loop", label: "LOOP" },
    { id: "e4", source: "n4", target: "n3", type: "loop", label: "NEXT" },
    { id: "e5", source: "n3", target: "n5", type: "false_branch", label: "DONE" },
  ];

  const highView = filterWorkflowGraph(nodes, edges, { level: "high", nodeFilter: "all" });
  assert.deepEqual(highView.nodes.map((n) => n.id), ["n1", "n4", "n5"]);
  assert.ok(highView.edges.some((e) => e.source === "n1" && e.target === "n4"));
  assert.ok(highView.edges.some((e) => e.source === "n4" && e.target === "n5"));

  const layout = layoutWorkflowGraph(nodes, edges);
  assert.equal(layout.nodes.length, 5);
  assert.equal(layout.edges.length, 5);
  for (const n of layout.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  }
  assert.ok(layout.edges.some((e) => e.isBack));
});

test("pushNavigationHistory records deduplicated bounded entries and buildLocalSymbolFallback resolves cross-view IDs", () => {
  let state = { entries: [], index: -1 };
  state = pushNavigationHistory(state, { view: "functions", symbolId: "pricing.calculate_total" });
  state = pushNavigationHistory(state, { view: "functions", symbolId: "pricing.calculate_total" });
  assert.equal(state.entries.length, 1);

  state = pushNavigationHistory(state, { view: "dependencies", symbolId: "pricing.py" });
  assert.equal(state.entries.length, 2);
  assert.equal(state.index, 1);

  const mockData = {
    knowledge_graph: {
      nodes: [
        {
          id: "pricing.calculate_total",
          label: "calculate_total",
          type: "function",
          metadata: { file: "pricing.py", line: 5, end_line: 8 },
        },
      ],
    },
    dependency_graph: {
      nodes: [{ id: "pricing.py", label: "pricing.py", type: "file", metadata: {} }],
    },
    architecture_map: {
      nodes: [{ id: ".", label: "root", type: "directory", metadata: {} }],
    },
  };

  const resolved = buildLocalSymbolFallback(mockData, mockData.knowledge_graph.nodes[0]);
  assert.equal(resolved.symbol.file, "pricing.py");
  assert.equal(resolved.symbol.line_start, 5);
  assert.equal(resolved.symbol.line_end, 8);
  assert.equal(resolved.representations.function_map.node_id, "pricing.calculate_total");
  assert.equal(resolved.representations.dependency_graph.node_id, "pricing.py");
  assert.equal(resolved.representations.architecture_map.node_id, ".");
});

test("simplifyGraphData filters external packages, connectivity tiers, and directional neighborhoods", () => {
  const nodes = [
    { id: "a", label: "a.py", type: "file", metadata: { is_entry_point: true, connectivity: { tier: "High Connectivity" } } },
    { id: "b", label: "b.py", type: "file", metadata: { connectivity: { tier: "Moderate Connectivity" } } },
    { id: "c", label: "c.py", type: "file", metadata: { connectivity: { tier: "Low Connectivity" } } },
    { id: "pkg:requests", label: "requests", type: "package", metadata: { connectivity: { tier: "Low Connectivity" } } },
  ];
  const edges = [
    { source: "a", target: "b", type: "imports" },
    { source: "b", target: "c", type: "calls" },
    { source: "a", target: "pkg:requests", type: "imports" },
  ];

  const noExt = simplifyGraphData(nodes, edges, { hideExternal: true });
  assert.ok(!noExt.nodes.some((n) => n.type === "package"));

  const highOnly = simplifyGraphData(nodes, edges, { importanceFilter: "high_only" });
  assert.deepEqual(highOnly.nodes.map((n) => n.id), ["a"]);

  const outgoingFromB = simplifyGraphData(nodes, edges, {
    relationshipFilter: "outgoing",
    selectedNodeId: "b",
  });
  assert.deepEqual(outgoingFromB.nodes.map((n) => n.id).sort(), ["b", "c"]);

  const tooltip = buildSimplifiedTooltipHtml({
    label: '<img onerror=1>',
    type: "module_group",
    metadata: {
      file_count: 2,
      function_count: 4,
      responsibility: '<b>Auth</b>',
      grouping_confidence: "high",
      connectivity: { tier: "High Connectivity" },
    },
  });
  assert.doesNotMatch(tooltip, /<img/);
  assert.match(tooltip, /&lt;img onerror=1&gt;/);
  assert.match(tooltip, /&lt;b&gt;Auth&lt;\/b&gt;/);
});

test("dataflow layout, journey trace, filtering, and tooltip escaping work accurately", () => {
  const dataFlowCanvas = fs.readFileSync(
    new URL("../src/components/DataFlowCanvas.jsx", import.meta.url),
    "utf8",
  );
  assert.match(dataFlowCanvas, /buildDataflowTooltipHtml\(d\)/);

  const nodes = [
    { id: "p", type: "parameter", label: "price", line_start: 1 },
    { id: "s", type: "transform", label: "subtotal", operation: "price * qty", line_start: 2 },
    { id: "r", type: "return", label: "return subtotal", line_start: 3 },
  ];
  const edges = [
    { id: "e1", source: "p", target: "s", type: "transformation", label: "×" },
    { id: "e2", source: "s", target: "r", type: "return_flow", label: "return" },
  ];

  const journey = computeDataJourney(nodes, edges, "s");
  assert.ok(journey.upstreamIds.has("p"));
  assert.ok(journey.downstreamIds.has("r"));
  assert.equal(journey.journeyEdgeIds.size, 2);

  const filtered = filterDataflowGraph(nodes, edges, { nodeType: "parameter" });
  assert.deepEqual(filtered.nodes.map((n) => n.id), ["p"]);

  const layout = layoutDataflowGraph(nodes, edges);
  assert.equal(layout.nodes.length, 3);
  assert.ok(layout.nodes[0].x < layout.nodes[1].x && layout.nodes[1].x < layout.nodes[2].x);

  const tip = buildDataflowTooltipHtml({
    type: "transform",
    label: '<script>x</script>',
    version: 2,
    operation: 'a & <b',
    file: 'a.py',
    line_start: 4,
    col_start: 5,
  });
  assert.doesNotMatch(tip, /<script>/);
  assert.match(tip, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(tip, /a &amp; &lt;b/);
});

test("highlightCode supports Java keywords, annotations, comments, and strings", () => {
  assert.ok(HIGHLIGHT_LANGS.has("java"));
  const lines = highlightCode(
    'package com.shop;\n@Override\npublic class Order { // comment\n  String s = "ok";\n}',
    "java",
  );
  assert.equal(lines.length, 5);
  assert.ok(lines[0].some((t) => t.text === "package" && t.cls === "kw"));
  assert.ok(lines[1].some((t) => t.text === "@Override" && t.cls === "dec"));
  assert.ok(lines[2].some((t) => t.text === "// comment" && t.cls === "cmt"));
  assert.ok(lines[3].some((t) => t.text === '"ok"' && t.cls === "str"));
});

test("highlightCode supports Go, Rust, and C# keywords, attributes, comments, and strings", () => {
  assert.ok(HIGHLIGHT_LANGS.has("go"));
  assert.ok(HIGHLIGHT_LANGS.has("rust"));
  assert.ok(HIGHLIGHT_LANGS.has("csharp"));

  const goLines = highlightCode(
    'package main\n// server\nfunc Serve(msg string) {\n  go fmt.Println("hi")\n}',
    "go",
  );
  assert.ok(goLines[0].some((t) => t.text === "package" && t.cls === "kw"));
  assert.ok(goLines[1].some((t) => t.text === "// server" && t.cls === "cmt"));
  assert.ok(goLines[2].some((t) => t.text === "func" && t.cls === "kw"));
  assert.ok(goLines[3].some((t) => t.text === '"hi"' && t.cls === "str"));

  const rustLines = highlightCode(
    '#[derive(Debug)]\npub async fn run() -> Result<(), String> {\n  println!("ok");\n}',
    "rust",
  );
  assert.ok(rustLines[0].some((t) => t.text === "#[derive(Debug)]" && t.cls === "dec"));
  assert.ok(rustLines[1].some((t) => t.text === "async" && t.cls === "kw"));
  assert.ok(rustLines[1].some((t) => t.text === "fn" && t.cls === "kw"));
  assert.ok(rustLines[2].some((t) => t.text === '"ok"' && t.cls === "str"));

  const csLines = highlightCode(
    'namespace Acme.App;\n// service\npublic sealed class Api {\n  public async Task Run() { await Task.Delay(1); }\n}',
    "csharp",
  );
  assert.ok(csLines[0].some((t) => t.text === "namespace" && t.cls === "kw"));
  assert.ok(csLines[1].some((t) => t.text === "// service" && t.cls === "cmt"));
  assert.ok(csLines[2].some((t) => t.text === "sealed" && t.cls === "kw"));
  assert.ok(csLines[3].some((t) => t.text === "async" && t.cls === "kw"));
});

test("api.js getClientToken uses CSPRNG only, has no static fallback, and fails closed without crypto", () => {
  const apiSrc = fs.readFileSync(new URL("../src/api.js", import.meta.url), "utf8");
  assert.doesNotMatch(apiSrc, /minusone-ephemeral-client-token/);
  assert.doesNotMatch(apiSrc, /Math\.random/);
  assert.match(apiSrc, /cryptoApi\.getRandomValues/);
  assert.match(apiSrc, /Secure session creation is unavailable/);
  assert.match(apiSrc, /ephemeralClientToken/);
});

async function loadApiModuleWithMocks({ windowMock, cryptoMock, fetchMock }) {
  const raw = fs.readFileSync(new URL("../src/api.js", import.meta.url), "utf8");
  const patched = raw.replace(/import\.meta\.env\.VITE_API_URL/g, '""');
  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;
  const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");

  globalThis.window = windowMock;
  globalThis.fetch = fetchMock;
  if (cryptoMock !== undefined) {
    Object.defineProperty(globalThis, "crypto", {
      value: cryptoMock,
      configurable: true,
      writable: true,
    });
  }

  const dataUrl = `data:text/javascript;base64,${Buffer.from(patched, "utf8").toString("base64")}`;
  const mod = await import(dataUrl);

  return {
    mod,
    restore() {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevFetch === undefined) delete globalThis.fetch;
      else globalThis.fetch = prevFetch;
      if (origCryptoDesc) Object.defineProperty(globalThis, "crypto", origCryptoDesc);
    },
  };
}

test("api.js clearClientToken removes localStorage token, clears ephemeral token, and generates fresh token on next call", async () => {
  const storage = new Map();
  const windowMock = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout,
    clearTimeout,
  };
  const { mod, restore } = await loadApiModuleWithMocks({
    windowMock,
    fetchMock: async () => ({ ok: true, json: async () => ({}) }),
  });

  try {
    const t1 = mod.getClientToken();
    assert.match(t1, /^[0-9a-f]{36}$/);
    assert.equal(storage.get("minusone_client_token"), t1);

    // clearClientToken removes localStorage entry and does NOT generate a replacement token
    mod.clearClientToken();
    assert.equal(storage.has("minusone_client_token"), false);

    // Next getClientToken generates a fresh distinct token
    const t2 = mod.getClientToken();
    assert.match(t2, /^[0-9a-f]{36}$/);
    assert.notEqual(t2, t1);
    assert.equal(storage.get("minusone_client_token"), t2);
  } finally {
    restore();
  }
});

test("api.js clearClientToken clears ephemeral fallback and handles localStorage errors safely", async () => {
  const throwingStorage = {
    getItem() {
      throw new Error("storage disabled");
    },
    setItem() {
      throw new Error("storage disabled");
    },
    removeItem() {
      throw new Error("storage disabled");
    },
  };
  const windowMock = {
    localStorage: throwingStorage,
    setTimeout,
    clearTimeout,
  };
  const { mod, restore } = await loadApiModuleWithMocks({
    windowMock,
    fetchMock: async () => ({ ok: true, json: async () => ({}) }),
  });

  try {
    const eph1 = mod.getClientToken();
    assert.equal(mod.getClientToken(), eph1);

    // Must not throw when localStorage.removeItem throws
    mod.clearClientToken();

    const eph2 = mod.getClientToken();
    assert.match(eph2, /^[0-9a-f]{36}$/);
    assert.notEqual(eph2, eph1);
  } finally {
    restore();
  }
});

test("api.js attaches X-MinusOne-Client-Token on request, session, upload, and SSE paths without redundancy", async () => {
  const calls = [];
  const storage = new Map([["minusone_client_token", "abcd1234abcd1234abcd1234abcd1234abcd"]]);
  const windowMock = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout,
    clearTimeout,
  };
  const fetchMock = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => ({ sessions: [] }) };
  };
  const { mod, restore } = await loadApiModuleWithMocks({ windowMock, fetchMock });

  try {
    await mod.listSavedSessions();
    await mod.restoreSavedSession("sess_1");
    await mod.deleteSavedSession("sess_1");
    assert.equal(calls.length, 3);
    for (const c of calls) {
      assert.equal(c.opts.headers["X-MinusOne-Client-Token"], "abcd1234abcd1234abcd1234abcd1234abcd");
      assert.doesNotMatch(c.url, /abcd1234/);
    }
  } finally {
    restore();
  }

  const apiSrc = fs.readFileSync(new URL("../src/api.js", import.meta.url), "utf8");
  assert.match(apiSrc, /subscribeIntelligenceEvents[\s\S]*?"X-MinusOne-Client-Token": getClientToken\(\)/);
  assert.match(apiSrc, /uploadRepo[\s\S]*?xhr\.setRequestHeader\("X-MinusOne-Client-Token", getClientToken\(\)\)/);
  assert.match(apiSrc, /startIntelligenceUpload[\s\S]*?xhr\.setRequestHeader\("X-MinusOne-Client-Token", getClientToken\(\)\)/);
});

test("Saved Sessions UI implements Reset Browser Identity confirmation and state reset", () => {
  const uploadFormSrc = fs.readFileSync(new URL("../src/components/UploadForm.jsx", import.meta.url), "utf8");
  const appSrc = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

  assert.match(uploadFormSrc, /Reset Browser Identity/);
  assert.match(uploadFormSrc, /This browser will receive a new identity\./);
  assert.match(uploadFormSrc, /Previously saved repositories associated with the old identity will no longer appear\./);
  assert.match(uploadFormSrc, /Clearing the token does NOT revoke the old token server-side\./);

  assert.match(appSrc, /clearClientToken\(\)/);
  assert.match(appSrc, /minusone_active_session_id/);
  assert.match(appSrc, /listSavedSessions\(\)/);
});

test("render.yaml configures frontend security headers and strict CSP for minus-one-web", () => {
  const renderYaml = fs.readFileSync(new URL("../render.yaml", import.meta.url), "utf8");

  for (const requiredHeader of [
    "name: Content-Security-Policy",
    "name: X-Content-Type-Options",
    "value: nosniff",
    "name: X-Frame-Options",
    "value: DENY",
    "name: Referrer-Policy",
    "value: strict-origin-when-cross-origin",
    "name: Permissions-Policy",
    "value: camera=(), microphone=(), geolocation=()",
    "name: Strict-Transport-Security",
    "value: max-age=31536000",
    "name: Cross-Origin-Opener-Policy",
    "value: same-origin",
  ]) {
    assert.ok(renderYaml.includes(requiredHeader), `Missing ${requiredHeader} in render.yaml`);
  }

  const cspMatch = renderYaml.match(/name:\s*Content-Security-Policy\s*\r?\n\s*value:\s*(.+)/);
  assert.ok(cspMatch, "Expected Content-Security-Policy value in render.yaml");
  const csp = cspMatch[1].trim();

  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/);
  assert.match(csp, /img-src 'self' data: blob:/);
  assert.match(csp, /font-src 'self' https:\/\/fonts\.gstatic\.com data:/);
  assert.match(csp, /connect-src 'self' https:\/\/minus-one-api-ybj2\.onrender\.com;/);
  assert.doesNotMatch(csp, /localhost/);
  assert.doesNotMatch(csp, /\*\.onrender\.com/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'self'/);
  assert.match(csp, /worker-src 'self'/);
  assert.match(csp, /upgrade-insecure-requests/);
});
