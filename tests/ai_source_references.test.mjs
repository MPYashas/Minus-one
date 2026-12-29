import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildReferenceResolver,
  resolveSourceReference,
  tokenizeTextWithReferences,
} from "../src/utils/aiSourceReferences.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const workspaceA = {
  sessionId: "sess-alpha",
  fileIndex: [
    { path: "main.py", name: "main.py", dir: "" },
    { path: "README.md", name: "README.md", dir: "" },
    { path: "app/helpers.py", name: "helpers.py", dir: "app" },
    { path: "services/helpers.py", name: "helpers.py", dir: "services" },
  ],
  data: {
    dependency_graph: {
      nodes: [{ id: "main.py", type: "file", label: "main.py" }],
    },
    knowledge_graph: {
      nodes: [
        {
          id: "main.py::run_demo_scenarios",
          type: "function",
          label: "run_demo_scenarios",
          metadata: { file: "main.py", line: 42, end_line: 68 },
        },
        {
          id: "app/helpers.py::init_worker",
          type: "function",
          label: "init_worker",
          metadata: { file: "app/helpers.py", line: 10, end_line: 18 },
        },
        {
          id: "services/helpers.py::init_worker",
          type: "function",
          label: "init_worker",
          metadata: { file: "services/helpers.py", line: 5, end_line: 14 },
        },
      ],
    },
  },
};

const workspaceB = {
  sessionId: "sess-beta",
  fileIndex: [{ path: "server.js", name: "server.js", dir: "" }],
  data: {
    dependency_graph: { nodes: [{ id: "server.js", type: "file", label: "server.js" }] },
    knowledge_graph: {
      nodes: [
        {
          id: "server.js::startServer",
          type: "function",
          label: "startServer",
          metadata: { file: "server.js", line: 12, end_line: 30 },
        },
      ],
    },
  },
};

test("resolveSourceReference resolves filenames, file:line, file#Lline, and qualified function calls", () => {
  const resolver = buildReferenceResolver(workspaceA);

  const fileRes = resolveSourceReference("main.py", resolver);
  assert.equal(fileRes?.status, "resolved");
  assert.equal(fileRes?.path, "main.py");
  assert.equal(fileRes?.lineStart, null);

  const lineRes = resolveSourceReference("README.md:7", resolver);
  assert.equal(lineRes?.status, "resolved");
  assert.equal(lineRes?.path, "README.md");
  assert.equal(lineRes?.lineStart, 7);
  assert.equal(lineRes?.lineEnd, 7);

  const rangeRes = resolveSourceReference("app/helpers.py:10-18", resolver);
  assert.equal(rangeRes?.status, "resolved");
  assert.equal(rangeRes?.path, "app/helpers.py");
  assert.equal(rangeRes?.lineStart, 10);
  assert.equal(rangeRes?.lineEnd, 18);

  const hashRes = resolveSourceReference("main.py#L42", resolver);
  assert.equal(hashRes?.status, "resolved");
  assert.equal(hashRes?.path, "main.py");
  assert.equal(hashRes?.lineStart, 42);

  const fnRes = resolveSourceReference("main.run_demo_scenarios()", resolver);
  assert.equal(fnRes?.status, "resolved");
  assert.equal(fnRes?.path, "main.py");
  assert.equal(fnRes?.lineStart, 42);
  assert.equal(fnRes?.lineEnd, 68);
  assert.equal(fnRes?.symbolId, "main.py::run_demo_scenarios");
});

test("resolveSourceReference rejects missing/invalid references and flags ambiguous functions", () => {
  const resolver = buildReferenceResolver(workspaceA);

  assert.equal(resolveSourceReference("nonexistent.py", resolver), null);
  assert.equal(resolveSourceReference("does_not_exist()", resolver), null);
  assert.equal(resolveSourceReference("https://github.com/MPYashas/Minus-one", resolver), null);
  assert.equal(resolveSourceReference("README.md:0", resolver), null);

  const ambiguous = resolveSourceReference("init_worker()", resolver);
  assert.equal(ambiguous?.status, "ambiguous");
  assert.equal(ambiguous?.candidates.length, 2);
  assert.deepEqual(
    ambiguous.candidates.map((c) => c.path).sort(),
    ["app/helpers.py", "services/helpers.py"]
  );
});

test("tokenizeTextWithReferences preserves prose, punctuation, and URLs while extracting valid references", () => {
  const resolver = buildReferenceResolver(workspaceA);
  const text =
    "Check main.py, call main.run_demo_scenarios(), and see README.md:7. Ignore https://example.com/main.py and missing.py.";
  const segments = tokenizeTextWithReferences(text, resolver);

  const refs = segments.filter((s) => s.type === "ref");
  assert.deepEqual(
    refs.map((r) => r.value),
    ["main.py", "main.run_demo_scenarios()", "README.md:7"]
  );
  assert.equal(segments.map((s) => s.value).join(""), text);
});

test("workspace switching isolates references to the active repository", () => {
  const resolverA = buildReferenceResolver(workspaceA);
  const resolverB = buildReferenceResolver(workspaceB);

  assert.equal(resolverA.sessionId, "sess-alpha");
  assert.equal(resolverB.sessionId, "sess-beta");

  // Workspace A references do not resolve in Workspace B
  assert.equal(resolveSourceReference("main.py", resolverB), null);
  assert.equal(resolveSourceReference("main.run_demo_scenarios()", resolverB), null);
  assert.equal(resolveSourceReference("README.md:7", resolverB), null);

  // Workspace B references resolve in Workspace B only
  const serverFn = resolveSourceReference("startServer()", resolverB);
  assert.equal(serverFn?.status, "resolved");
  assert.equal(serverFn?.path, "server.js");
  assert.equal(serverFn?.lineStart, 12);
  assert.equal(resolveSourceReference("startServer()", resolverA), null);
});

test("AIAssistant wires inline reference resolution to existing onOpenFile navigation", () => {
  const aiSource = fs.readFileSync(
    path.join(rootDir, "src/components/views/AIAssistant.jsx"),
    "utf8"
  );
  const mdSource = fs.readFileSync(
    path.join(rootDir, "src/components/ai/AIMarkdown.jsx"),
    "utf8"
  );
  assert.match(aiSource, /buildReferenceResolver/);
  assert.match(aiSource, /resolveSourceReference/);
  assert.match(aiSource, /AIMarkdown/);
  assert.match(aiSource, /onOpenFile\?\.\(/);
  assert.match(mdSource, /tokenizeTextWithReferences/);
  assert.match(mdSource, /resolveSourceReference/);
});
