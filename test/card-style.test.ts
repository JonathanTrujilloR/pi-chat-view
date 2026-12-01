// Gentle's card style (S26): with Gentle the chat's framed pieces follow its neon or float cards.

import { test } from "node:test";
import assert from "node:assert/strict";

import type { ChatItem, ChatToolCall, ChatToolStatus } from "../src/model/items.ts";
import { ChatView } from "../src/view/chat-view.ts";
import { cardKey, createRowsCache, noticeKey, outputKey, renderChatRows, type CardStyle } from "../src/view/render.ts";
import { deps, strip, viewDeps } from "./fake-deps.ts";

const W = 40;
const rows = (items: ChatItem[], cardStyle: CardStyle | undefined, open: string[] = [], width = W) => {
  const keys = new Set(open);
  return renderChatRows(items, width, deps, { expanded: (k) => keys.has(k), cardStyle });
};
const plain = (r: { lines: string[] }) => r.lines.map(strip);
const tool = (t: ChatToolCall, status: ChatToolStatus = "done", id = "c1"): ChatItem => ({ id, kind: "tool", tool: t, status });
const run = (status: ChatToolStatus = "done") => tool({ kind: "execute", command: "ls" }, status);
const job = (error = false): ChatItem => ({
  id: "j",
  kind: "notice",
  text: "line one\nline two",
  title: "⧗ Background job · build · exited 1",
  label: "⧗ Background job",
  ...(error ? { error: true as const } : {}),
});
const question = (status: ChatToolStatus): ChatItem =>
  tool(
    {
      kind: "question",
      name: "ask_user_question",
      summary: "Which DB?",
      questions: [{ question: "Which DB?", multiple: false, options: [{ label: "Postgres" }, { label: "SQLite" }] }],
      ...(status === "done" ? { output: "Postgres" } : {}),
    } as ChatToolCall,
    status,
    "q",
  );

// --- Neon ---

test("neon: an open tool card is a rounded frame in its status tone, '╭─ <glyph> <title> ─…─╮'", () => {
  const r = rows([run()], "neon", [cardKey("c1")]);
  assert.deepEqual(plain(r), [`╭─ ✓ Run ${"─".repeat(30)}╮`, `│ ${"$ ls".padEnd(36)} │`, `╰${"─".repeat(38)}╯`]);
  for (const l of r.lines) assert.equal(deps.visibleWidth(l), W);
  assert.match(r.lines[0]!, /^<success>╭─ <\/success><success>✓ Run<\/success>/);
  assert.match(r.lines[1]!, /^<success>│ <\/success>/);
  assert.match(r.lines[2]!, /^<success>╰─+╯<\/success>$/);
  assert.deepEqual(r.targets, [cardKey("c1"), undefined, undefined]);
  assert.deepEqual(r.framed, [true, true, true]);
});

test("neon: the tone follows the status (running warning, failed and denied error)", () => {
  for (const [status, tone] of [["running", "warning"], ["done", "success"], ["failed", "error"], ["denied", "error"]] as const) {
    const r = rows([run(status)], "neon", [cardKey("c1")]);
    assert.ok(r.lines[0]!.startsWith(`<${tone}>╭─ </${tone}><${tone}>`), `${status}: ${r.lines[0]}`);
    assert.ok(r.lines.at(-1)!.startsWith(`<${tone}>╰`), status);
  }
});

test("neon: the output section keeps its rule in the frame tone and its toggle", () => {
  const r = rows([tool({ kind: "execute", command: "ls", output: "a\nb" } as ChatToolCall, "failed")], "neon", [cardKey("c1")]);
  assert.deepEqual(plain(r).slice(2), [`├${"─".repeat(38)}┤`, `│ ${"› Output · 2 lines".padEnd(36)} │`, `╰${"─".repeat(38)}╯`]);
  assert.match(r.lines[2]!, /^<error>├─+┤<\/error>$/);
  assert.equal(r.targets[3], outputKey("c1"));
});

test("neon: an open job notice is a card titled by its heading; info frame in border, title in accent; failed is error", () => {
  const r = rows([job()], "neon", [noticeKey("j")]);
  assert.deepEqual(plain(r), [
    `╭─ ⧗ Background job · build · exited 1 ╮`,
    `│ ${"line one".padEnd(36)} │`,
    `│ ${"line two".padEnd(36)} │`,
    `╰${"─".repeat(38)}╯`,
  ]);
  assert.match(r.lines[0]!, /^<border>╭─ <\/border><accent>⧗ Background job/);
  assert.deepEqual(r.targets, [noticeKey("j"), undefined, undefined, undefined]);
  assert.deepEqual(r.framed, [true, true, true, true]);
  const failed = rows([job(true)], "neon", [noticeKey("j")]);
  assert.match(failed.lines[0]!, /^<error>╭─ <\/error><error>⧗ Background job/);
});

test("neon: an open labelled notice is titled by its label, the rest of its text in the body", () => {
  const text = `❀  Gentle AI · ${"preflight ".repeat(6).trim()}`;
  const item: ChatItem = { id: "n", kind: "notice", text, label: "❀  Gentle AI" };
  const r = rows([item], "neon", [noticeKey("n")]);
  assert.equal(plain(r)[0], `╭─ ❀  Gentle AI ${"─".repeat(23)}╮`);
  assert.deepEqual(plain(r).slice(1, -1).map((l) => l.slice(2, -2).trimEnd()).join(" "), "preflight ".repeat(6).trim());
  assert.equal(r.targets[0], noticeKey("n"));
});

test("neon: an open question is a card in its status tone; its rows keep their order", () => {
  const r = rows([question("running")], "neon", [cardKey("q")]);
  assert.deepEqual(plain(r), [
    `╭─ ● ❓ Question ${"─".repeat(23)}╮`,
    `│ ${"  Which DB?".padEnd(36)} │`,
    `│ ${"    ○ Postgres".padEnd(36)} │`,
    `│ ${"    ○ SQLite".padEnd(36)} │`,
    `╰${"─".repeat(38)}╯`,
  ]);
  assert.match(r.lines[0]!, /^<warning>╭─ /);
  assert.equal(r.targets[0], cardKey("q"));
  assert.match(rows([question("done")], "neon", [cardKey("q")]).lines[0]!, /^<success>╭─ /);
});

// --- Float ---

test("float: '▎' in the tone, every row on the tone background, a blank row above and after the heading", () => {
  const r = rows([run()], "float", [cardKey("c1")]);
  assert.deepEqual(plain(r), [`▎${" ".repeat(39)}`, `▎ ✓ Run${" ".repeat(33)}`, `▎${" ".repeat(39)}`, `▎ $ ls${" ".repeat(34)}`, `▎${" ".repeat(39)}`]);
  for (const l of r.lines) {
    assert.equal(deps.visibleWidth(l), W);
    assert.match(l, /^<toolSuccessBg><success>▎<\/success>/);
  }
  // The blank row above the heading is where the closed row was clicked: it closes the card too.
  assert.deepEqual(r.targets, [cardKey("c1"), cardKey("c1"), undefined, undefined, undefined]);
  assert.deepEqual(r.framed, [true, true, true, true, true]);
});

test("float: the background follows the tone (running pending, failed error, notices success)", () => {
  assert.match(rows([run("running")], "float", [cardKey("c1")]).lines[1]!, /^<toolPendingBg><warning>▎/);
  assert.match(rows([run("failed")], "float", [cardKey("c1")]).lines[1]!, /^<toolErrorBg><error>▎/);
  assert.match(rows([job()], "float", [noticeKey("j")]).lines[1]!, /^<toolSuccessBg><border>▎<\/border> <accent>⧗ Background job/);
  assert.match(rows([job(true)], "float", [noticeKey("j")]).lines[1]!, /^<toolErrorBg><error>▎/);
});

test("float: the output section is set apart by a blank bar row", () => {
  const r = rows([tool({ kind: "execute", command: "ls", output: "a" } as ChatToolCall)], "float", [cardKey("c1")]);
  assert.deepEqual(plain(r).map((l) => l.trimEnd()), ["▎", "▎ ✓ Run", "▎", "▎ $ ls", "▎", "▎ › Output · 1 line", "▎"]);
  assert.equal(r.targets[5], outputKey("c1"));
});

test("float: narrower than 10 columns it falls back to the neon frame", () => {
  const r = rows([run()], "float", [cardKey("c1")], 9);
  assert.equal(plain(r)[0], "╭─ ✓ Ru ╮");
  assert.doesNotMatch(r.lines.join(""), /toolSuccessBg/);
});

// --- Unchanged ---

test("closed one-line rows are the same in every style", () => {
  const items = [run(), job(), question("done")];
  const base = plain(rows(items, undefined));
  for (const style of ["neon", "float"] as const) assert.deepEqual(plain(rows(items, style)), base, style);
});

test("copying a neon or float card drops its frame", () => {
  for (const style of ["neon", "float"] as const) {
    const v = new ChatView({ ...viewDeps, renderLines: (its, width, expanded) => renderChatRows(its, width, deps, { expanded, cardStyle: style }) });
    v.setItems([run()]);
    v.toggle(cardKey("c1"));
    v.targetHeight = 10;
    const lines = v.render(W + 4);
    const last = lines.findLastIndex((l) => strip(l).trim() !== "");
    // From the row under the title (title rows, and float's blank row above it, toggle).
    v.handleMouse({ type: "press", button: "left", x: 2, y: style === "neon" ? 2 : 3 });
    v.handleMouse({ type: "drag", button: "left", x: W + 1, y: last });
    assert.equal(v.selectedText()?.text, style === "neon" ? `$ ls\n╰${"─".repeat(38)}╯` : "\n$ ls", style);
  }
});

// --- Redraw on a style switch ---

test("the rows cache keys on the style: a switch redraws", () => {
  const cache = createRowsCache();
  const items = [run()];
  const open = (k: string) => k === cardKey("c1");
  const neon = renderChatRows(items, W, deps, { expanded: open, cache, cardStyle: "neon", expansionVersion: 1 });
  assert.equal(strip(neon.lines[0]!).startsWith("╭─"), true);
  const float = renderChatRows(items, W, deps, { expanded: open, cache, cardStyle: "float", expansionVersion: 1 });
  assert.equal(strip(float.lines[1]!).startsWith("▎ ✓ Run"), true);
});

test("ChatView redraws when its look changes, without new items", () => {
  let style: CardStyle = "neon";
  const v = new ChatView({
    ...viewDeps,
    look: () => style,
    renderLines: (its, width, expanded) => renderChatRows(its, width, deps, { expanded, cardStyle: style }),
  });
  v.setItems([run()]);
  v.toggle(cardKey("c1"));
  v.targetHeight = 10;
  assert.ok(v.render(W + 4).some((l) => strip(l).includes("╭─ ✓ Run")));
  style = "float";
  assert.ok(v.render(W + 4).some((l) => strip(l).includes("▎ ✓ Run")));
});
