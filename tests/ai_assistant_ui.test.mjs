import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  NOVA_BUBBLES,
  NOVA_EMOTIONS,
  computeCursorLook,
  isRapidMovement,
  nextPokeReaction,
  normalizeEmotion,
} from "../src/utils/novaEmotionEngine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function readSrc(rel) {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

test("NOVA 2.0 emotion engine supports all 14 emotions, cursor tracking, and rapid movement", () => {
  const required = [
    "idle",
    "happy",
    "curious",
    "excited",
    "sad",
    "crying",
    "surprised",
    "thinking",
    "sleeping",
    "loving",
    "shy",
    "mischievous",
    "listening",
    "concerned",
  ];
  for (const e of required) {
    assert.ok(NOVA_EMOTIONS[e], `Missing emotion ${e}`);
    assert.equal(normalizeEmotion(e), e);
  }
  assert.equal(normalizeEmotion("error"), "concerned");

  const rect = { left: 100, top: 40, width: 40, height: 40 };
  const near = computeCursorLook(rect, 150, 70);
  assert.equal(near.isNear, true);
  assert.ok(near.eyeX > 0);
  assert.ok(near.tiltDeg > 0);

  const far = computeCursorLook(rect, 600, 500);
  assert.equal(far.isNear, false);

  assert.equal(isRapidMovement(300, 0, 50), true);
  assert.equal(isRapidMovement(10, 0, 50), false);
});

test("NOVA 2.0 click-to-cry transitions surprised -> sad -> crying, forgives when poked again, and escalates playfully", () => {
  const first = nextPokeReaction("idle", 0);
  assert.equal(first.immediateEmotion, "surprised");
  assert.deepEqual(
    first.steps.map((s) => s.emotion),
    ["surprised", "sad", "crying"]
  );
  assert.equal(first.followUpEmotion, "crying");
  assert.equal(first.bubble, NOVA_BUBBLES.pokeCry);

  const forgive = nextPokeReaction("crying", first.nextPokeCount);
  assert.equal(forgive.immediateEmotion, "loving");
  assert.equal(forgive.followUpEmotion, "happy");
  assert.equal(forgive.bubble, NOVA_BUBBLES.pokeForgive);

  const playful = nextPokeReaction("idle", 3);
  assert.ok(["shy", "mischievous"].includes(playful.immediateEmotion));
});

test("NovaMascot implements scoped cursor tracking, blinking, all 14 expressions, and reduced-motion CSS", () => {
  const nova = readSrc("src/components/ai/NovaMascot.jsx");
  for (const state of [
    "idle",
    "happy",
    "curious",
    "excited",
    "sad",
    "crying",
    "surprised",
    "thinking",
    "sleeping",
    "loving",
    "shy",
    "mischievous",
    "listening",
    "concerned",
  ]) {
    assert.match(nova, new RegExp(`["']${state}["']`), `NovaMascot should render ${state}`);
  }
  assert.match(nova, /\[data-nova-zone\]/);
  assert.match(nova, /pointermove/);
  assert.match(nova, /pointerleave/);
  assert.match(nova, /removeEventListener\(["']pointermove["']/);
  assert.match(nova, /removeEventListener\(["']pointerleave["']/);
  assert.match(nova, /touchstart/);
  assert.match(nova, /prefers-reduced-motion: reduce/);
  assert.match(nova, /highPriorityAI/);
  assert.match(nova, /baseEmotion === "listening" \? null : speechBubble/);
  assert.match(nova, /Minimize NOVA panel/);

  const css = readSrc("src/styles.css");
  assert.match(css, /@keyframes nova-float/);
  assert.match(css, /@keyframes nova-tear-drop/);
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
  assert.match(md, /mo-code-glass-block/);
  assert.match(md, /mo-code-glass-header/);
  assert.match(md, /mo-code-glass-inline/);

  const css = readSrc("src/styles.css");
  assert.match(css, /\.mo-code-glass-block/);
  assert.match(css, /\.mo-code-glass-header/);
  assert.match(css, /\.mo-code-glass-inline/);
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

test("AIAssistant preserves repository intelligence and wires context-aware NOVA reactions", () => {
  const ai = readSrc("src/components/views/AIAssistant.jsx");
  assert.match(ai, /Your codebase\. Understood\./);
  assert.match(ai, /NOVA_BUBBLES\.greet/);
  assert.match(ai, /NOVA_BUBBLES\.sleepy/);
  assert.match(ai, /NOVA_BUBBLES\.wake/);
  assert.match(ai, /data-nova-zone/);
  assert.match(ai, /clearNovaTimers/);
  assert.match(ai, /triggerNovaState\("concerned"/);
  assert.match(ai, /getAIHistory/);
  assert.match(ai, /askAI/);
  assert.match(ai, /clearAIHistory/);
  assert.match(ai, /isNearBottomRef/);
  assert.match(ai, /Regenerate response/);
  assert.match(ai, /preloadedContext/);
  assert.match(ai, /onOpenFile/);
});
