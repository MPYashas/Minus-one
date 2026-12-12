import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildExportFilename,
  buildInteractiveHtmlDocument,
  prepareExportSvg,
  safeJsonForHtml,
  sanitizeExportMetadata,
  sanitizeFilenamePart,
} from "../src/utils/exportVisualization.js";

test("buildExportFilename generates clean, safe Minus One filenames", () => {
  assert.equal(buildExportFilename("architecture", "", "svg"), "minus-one-architecture.svg");
  assert.equal(
    buildExportFilename("dependency-graph", "", "png"),
    "minus-one-dependency-graph.png",
  );
  assert.equal(
    buildExportFilename("workflow", "place_order", "html"),
    "minus-one-workflow-place-order.html",
  );
  assert.equal(
    buildExportFilename("data-flow", "calculate_total", "svg"),
    "minus-one-data-flow-calculate-total.svg",
  );
  assert.equal(
    sanitizeFilenamePart("../../<script>bad name!"),
    "script-bad-name",
  );
});

test("Interactive HTML export is self-contained, backend-free, and XSS-safe", () => {
  const html = buildInteractiveHtmlDocument({
    title: 'Workflow </script><script>alert(1)</script>',
    subtitle: 'pricing.py',
    visualizationType: "Dynamic Workflow",
    svgMarkup: '<svg viewBox="0 0 400 300"><g><g data-export-node-id="n1"></g></g></svg>',
    nodes: [
      {
        id: "n1",
        label: '<img src=x onerror=alert(1)>calculate_total',
        type: "function_call",
        file: "pricing.py",
        line_start: 10,
        line_end: 20,
        operation: "price * qty",
        secret_token: "SHOULD_NOT_LEAK",
      },
      {
        id: "n2",
        label: "return total",
        type: "return",
        file: "pricing.py",
        line_start: 21,
      },
    ],
    edges: [{ source: "n1", target: "n2", type: "return_flow", label: "return" }],
  });

  assert.match(html, /^<!DOCTYPE html>/);
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)/);
  assert.doesNotMatch(html, /SHOULD_NOT_LEAK/);
  assert.doesNotMatch(html, /fetch\(/);
  assert.match(html, /\\u003cimg src=x onerror=alert\(1\)\\u003ecalculate_total/);
  assert.match(html, /mo-zoom-in/);
  assert.match(html, /mo-reset/);
  assert.match(html, /mo-inspector/);
});

test("safeJsonForHtml escapes angle brackets and line separators", () => {
  const serialized = safeJsonForHtml({ x: "</script>&\u2028\u2029" });
  assert.doesNotMatch(serialized, /</);
  assert.doesNotMatch(serialized, />/);
  assert.doesNotMatch(serialized, /&/);
  assert.match(serialized, /\\u003c/);
  assert.match(serialized, /\\u2028/);
});

test("sanitizeExportMetadata strips raw source and extra fields", () => {
  const sanitized = sanitizeExportMetadata(
    [{ id: "a", label: "fn", type: "function", source_code: "SECRET", metadata: { file: "a.py", line: 3 } }],
    [{ source: { id: "a" }, target: { id: "b" }, type: "calls" }],
  );
  assert.equal(sanitized.nodes[0].file, "a.py");
  assert.equal(sanitized.nodes[0].line_start, 3);
  assert.equal("source_code" in sanitized.nodes[0], false);
  assert.equal(sanitized.edges[0].source, "a");
  assert.equal(sanitized.edges[0].target, "b");
});

test("prepareExportSvg rejects empty/null SVG element cleanly", () => {
  assert.throws(() => prepareExportSvg(null), /No visualization SVG/);
});

test("prepareExportSvg resets zoom transform, expands viewBox to full bbox, and sanitizes SVG", () => {
  function makeEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const children = [];
    return {
      nodeType: 1,
      tagName: tag,
      style: {},
      children,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
      get attributes() {
        return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }));
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { children.push(c); return c; },
      insertBefore(c, ref) {
        const idx = children.indexOf(ref);
        if (idx === -1) children.push(c);
        else children.splice(idx, 0, c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      remove() { this._removed = true; },
      cloneNode() {
        const cloned = makeEl(tag);
        for (const [k, v] of attrs.entries()) cloned.setAttribute(k, v);
        for (const c of classes) cloned.classList.add(c);
        for (const ch of children) {
          const cc = ch.cloneNode(true);
          if (!cc._removed) cloned.appendChild(cc);
        }
        return cloned;
      },
    };
  }

  globalThis.XMLSerializer = class {
    serializeToString(node) {
      const attrStr = node.attributes.map((a) => `${a.name}="${a.value}"`).join(" ");
      const kids = node.children
        .filter((c) => !c._removed)
        .map((c) => (c.textContent ? `<${c.tagName}>${c.textContent}</${c.tagName}>` : this.serializeToString(c)))
        .join("");
      return `<${node.tagName}${attrStr ? " " + attrStr : ""}>${kids}</${node.tagName}>`;
    }
  };

  const doc = {
    createElementNS: (_ns, tag) => makeEl(tag),
  };

  const svg = makeEl("svg");
  svg.ownerDocument = doc;

  const mainG = makeEl("g");
  mainG.setAttribute("transform", "translate(320,180) scale(2.5)");
  mainG.getBBox = () => ({ x: -100, y: -50, width: 600, height: 400 });

  const nodeG = makeEl("g");
  nodeG.classList.add("mo-graph-node-enter");
  nodeG.setAttribute("onclick", "alert(1)");
  nodeG.setAttribute("data-export-node-id", "pricing.calculate_total");
  mainG.appendChild(nodeG);

  const badScript = makeEl("script");
  mainG.appendChild(badScript);

  svg.appendChild(mainG);

  const legendG = makeEl("g");
  legendG.classList.add("legend");
  svg.appendChild(legendG);

  const prepared = prepareExportSvg(svg, { padding: 40 });
  assert.equal(prepared.width, 680);
  assert.equal(prepared.height, 480);
  assert.match(prepared.svgString, /viewBox="-140 -90 680 480"/);
  assert.doesNotMatch(prepared.svgString, /translate\(320,180\)/);
  assert.doesNotMatch(prepared.svgString, /onclick/);
  assert.doesNotMatch(prepared.svgString, /<script/);
  assert.match(prepared.svgString, /data-export-node-id="pricing.calculate_total"/);
});

test("all visualization components integrate ExportMenu and export tagging", () => {
  const files = [
    "../src/components/ArchitectureMap.jsx",
    "../src/components/DependencyGraph.jsx",
    "../src/components/KnowledgeGraph.jsx",
    "../src/components/ProgressiveGraph.jsx",
    "../src/components/WorkflowCanvas.jsx",
    "../src/components/DataFlowCanvas.jsx",
  ];
  for (const rel of files) {
    const content = fs.readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.match(content, /ExportMenu/, `${rel} should render ExportMenu`);
    assert.match(content, /data-export-node-id/, `${rel} should tag nodes for HTML export`);
    assert.match(content, /data-export-source/, `${rel} should tag edges for HTML export`);
  }

  const overview = fs.readFileSync(new URL("../src/components/views/Overview.jsx", import.meta.url), "utf8");
  assert.match(overview, /ExportMenu/);
});
