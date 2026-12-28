import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCodeStructureTree,
  classifyFileCategory,
  filterCodeStructureTree,
} from "../src/utils/codeStructure.js";

test("classifyFileCategory distinguishes source, config, docs, and other files", () => {
  assert.equal(classifyFileCategory({ name: "main.py", ext: ".py", is_code: true }), "source");
  assert.equal(classifyFileCategory({ name: "package.json", ext: ".json", is_code: false }), "config");
  assert.equal(classifyFileCategory({ name: "README.md", ext: ".md", is_code: false }), "docs");
  assert.equal(classifyFileCategory({ name: "logo.png", ext: ".png", is_code: false }), "other");
});

test("buildCodeStructureTree builds hierarchy with symbols, dependencies, and rolled-up health severity", () => {
  const fileIndex = [
    { path: "app/auth.py", name: "auth.py", dir: "app", ext: ".py", language: "python", is_code: true, is_entry_point: false },
    { path: "README.md", name: "README.md", dir: "", ext: ".md", language: "markdown", is_code: false },
  ];
  const data = {
    knowledge_graph: {
      nodes: [
        { id: "cls:Auth", label: "Auth", type: "class", metadata: { file: "app/auth.py", line: 5, end_line: 30, methods: ["login"] } },
        { id: "fn:verify", label: "verify", type: "function", metadata: { file: "app/auth.py", line: 32, end_line: 45, params: ["token"] } },
      ],
      edges: [],
    },
    dependency_graph: {
      edges: [{ source: "app/auth.py", target: "pkg:jwt" }],
    },
  };
  const health = {
    complexity: {
      high_complexity_functions: [
        { fqn: "fn:verify", name: "verify", file: "app/auth.py", line_start: 32, line_end: 45, complexity: 14, max_nesting: 3 },
      ],
    },
    hotspots: [
      { file: "app/auth.py", line_start: 32, line_end: 45, severity: "high", symbol: "verify", explanation: "High branching" },
    ],
    dead_code: { findings: [] },
  };

  const tree = buildCodeStructureTree({ repoName: "SampleRepo", fileIndex, data, health });
  assert.equal(tree.name, "SampleRepo");
  assert.equal(tree.fileCount, 2);
  assert.equal(tree.severity, "high");

  const appFolder = tree.children.find((c) => c.type === "folder" && c.name === "app");
  assert.ok(appFolder);
  assert.equal(appFolder.severity, "high");
  assert.equal(appFolder.children.length, 1);

  const authFile = appFolder.children[0];
  assert.equal(authFile.category, "source");
  assert.equal(authFile.symbols.classes.length, 1);
  assert.equal(authFile.symbols.functions.length, 1);
  assert.deepEqual(authFile.imports, ["pkg:jwt"]);
  assert.equal(authFile.healthInfo.maxComplexity, 14);
});

test("filterCodeStructureTree searches files and symbols while preserving hierarchy", () => {
  const tree = buildCodeStructureTree({
    repoName: "SampleRepo",
    fileIndex: [
      { path: "app/auth.py", name: "auth.py", dir: "app", ext: ".py", is_code: true },
      { path: "app/utils.py", name: "utils.py", dir: "app", ext: ".py", is_code: true },
    ],
    data: {
      knowledge_graph: {
        nodes: [{ id: "fn:hash_pw", label: "hash_pw", type: "function", metadata: { file: "app/auth.py", line: 10 } }],
        edges: [],
      },
      dependency_graph: { edges: [] },
    },
  });

  const { filteredRoot, expandedForSearch, matchCount } = filterCodeStructureTree(tree, "hash_pw");
  assert.equal(matchCount, 1);
  assert.ok(expandedForSearch.has("dir:app"));
  const appDir = filteredRoot.children.find((c) => c.name === "app");
  assert.equal(appDir.children.length, 1);
  assert.equal(appDir.children[0].name, "auth.py");
  assert.equal(appDir.children[0].matchedSymbols[0].name, "hash_pw");

  const empty = filterCodeStructureTree(tree, "nonexistent_xyz");
  assert.equal(empty.matchCount, 0);
});
