import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function readSrc(rel) {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

test("NovaMascot implements all six state expressions and reduced-motion CSS", () => {
  const nova = readSrc("src/components/ai/NovaMascot.jsx");
  for (const state of ["idle", "typing", "thinking", "responding", "success", "error"]) {
    assert.match(nova, new RegExp(`["']${state}["']`), `NovaMascot should support state ${state}`);
  }
  assert.match(nova, /aria-expanded/);
  assert.match(nova, /Minimize NOVA panel/);

  const css = readSrc("src/styles.css");
  assert.match(css, /@keyframes nova-float/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("AIMarkdown supports headings, tables, blockquotes, syntax-highlighted code blocks, and clickable refs", () => {
  const md = readSrc("src/components/ai/AIMarkdown.jsx");
  assert.match(md, /highlightCode/);
  assert.match(md, /isTableSeparator/);
  assert.match(md, /<blockquote/);
  assert.match(md, /Copy code block/);
  assert.match(md, /overflow-x-auto/);
  assert.match(md, /resolveSourceReference/);
  assert.match(md, /tokenizeTextWithReferences/);
});

test("ConversationSidebar supports new chat, search, rename, delete confirmation, and collapse", () => {
  const sidebar = readSrc("src/components/ai/ConversationSidebar.jsx");
  assert.match(sidebar, /New Conversation/);
  assert.match(sidebar, /Search conversations/);
  assert.match(sidebar, /Rename conversation/);
  assert.match(sidebar, /Confirm/);
  assert.match(sidebar, /Collapse history sidebar/);
});

test("MessageComposer supports multiline Enter/Shift+Enter and Option B context banner", () => {
  const composer = readSrc("src/components/ai/MessageComposer.jsx");
  assert.match(composer, /e\.key === "Enter" && !e\.shiftKey/);
  assert.match(composer, /Context Loaded/);
  assert.match(composer, /Clear preloaded context/);
  assert.match(composer, /scrollHeight/);
});

test("AIAssistant preserves repository intelligence, history, smart scroll, and empty state", () => {
  const ai = readSrc("src/components/views/AIAssistant.jsx");
  assert.match(ai, /Your codebase\. Understood\./);
  assert.match(ai, /Explain this repository\./);
  assert.match(ai, /getAIHistory/);
  assert.match(ai, /askAI/);
  assert.match(ai, /clearAIHistory/);
  assert.match(ai, /isNearBottomRef/);
  assert.match(ai, /Regenerate response/);
  assert.match(ai, /preloadedContext/);
  assert.match(ai, /onOpenFile/);
});
