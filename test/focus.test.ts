// Focus view (S28, S29, S31): only the conversation: your message, the agent's first reply, its answers and
// last reply, each after a dim marker for the steps hidden before it.

import { test } from "node:test";
import assert from "node:assert/strict";

import type { ChatItem } from "../src/model/items.ts";
import { ChatView, FOCUS_HEADER, MARGIN } from "../src/view/chat-view.ts";
import { createRowsCache, renderChatRows, type ChatRows } from "../src/view/render.ts";
import { focusItems, type FocusMemo } from "../src/view/focus.ts";
import { syntheticSession } from "../bench/session.ts";
import { itemsFromEntries } from "../src/model/items.ts";
import { deps, strip, viewDeps } from "./fake-deps.ts";
import { harness } from "./controller-harness.ts";

type Tool = Extract<ChatItem, { kind: "tool" }>;
const at = (s: number) => new Date(Date.UTC(2026, 9, 27, 10, 0, s)).toISOString();
const user = (id: string, text: string): ChatItem => ({ id, kind: "user", text });
const reply = (id: string, text: string, partial = false): ChatItem => (partial ? { id, kind: "reply", text, partial: true } : { id, kind: "reply", text });
/** A reply from a message with no tool calls: the agent's answer, not a progress note. */
const answer = (id: string, text: string): ChatItem => ({ id, kind: "reply", text, closing: true });
const think = (id: string, text = "pondering"): ChatItem => ({ id, kind: "thinking", text });
const cmd = (id: string, command: string, status: Tool["status"] = "done", ts?: string, end?: string): Tool => ({
  id, kind: "tool", status, tool: { kind: "execute", command }, ...(ts === undefined ? {} : { ts }), ...(end === undefined ? {} : { end }),
});
const badge = (id: string): Tool => ({ id, kind: "tool", status: "done", tool: { kind: "other", name: "rdd", summary: "", badge: { glyph: "🌹", action: "rdd inspect", subject: "", label: "RDD" } } });
const question = (id: string, output: string): Tool => ({
  id, kind: "tool", status: "done", tool: { kind: "question", name: "ask", summary: "Pick", questions: [{ question: "Pick one", multiple: false, options: [{ label: "A" }, { label: "B" }] }], output },
});
const notice = (id: string, text: string, extra: Partial<Extract<ChatItem, { kind: "notice" }>> = {}): ChatItem => ({ id, kind: "notice", text, ...extra });

const focus = (items: readonly ChatItem[], width = 60) => renderChatRows(items, width, deps, { focus: true }).lines.map((l) => strip(l).trim());
const markers = (lines: string[]) => lines.filter((l) => l.startsWith("· ") && l.endsWith(" ·"));

test("focus hides thinking, steps, badges and plain notices; keeps you, replies, questions, stops and failed jobs", () => {
  const items: ChatItem[] = [
    user("u1", "hello there"),
    think("t1", "a secret thought"),
    cmd("c1", "ls -la"),
    badge("b1"),
    notice("n1", "✉ From other · hi"),
    reply("r1", "the answer"),
    question("q1", "A"),
    notice("a1:stop", "Request failed: overloaded"),
    notice("j1", "job output", { title: "⧗ Background job · CI · exited 1", error: true, label: "⧗ Background job" }),
    notice("j2", "job output", { title: "⧗ Background job · lint · exited 0", label: "⧗ Background job" }),
    { id: "k1", kind: "compacted" },
  ];
  const text = focus(items).join("\n");
  assert.match(text, /hello there/);
  assert.match(text, /the answer/);
  assert.match(text, /› ✓ ❓ Question · A/);
  assert.match(text, /Request failed: overloaded/);
  assert.match(text, /⧗ Background job · CI · exited 1/);
  assert.match(text, /Context compacted/, "compaction stays as its one dim line");
  for (const gone of [/secret thought/, /ls -la/, /rdd inspect/, /From other/, /lint/]) assert.doesNotMatch(text, gone);
  // Full view still shows them all.
  const full = renderChatRows(items, 60, deps).lines.map(strip).join("\n");
  for (const kept of [/ls -la/, /rdd inspect/, /From other/, /lint/]) assert.match(full, kept);
});

test("focus marker: one before each shown reply, hidden calls counted, duration first start to last end, singular", () => {
  const items: ChatItem[] = [
    user("u1", "go"),
    think("t1"),
    cmd("c1", "one", "done", at(0), at(10)),
    cmd("c2", "two", "failed", at(20), at(250)),
    badge("b1"),
    reply("r1", "first"),
    cmd("c3", "three"),
    reply("r2", "second"),
    think("t2"),
    cmd("c4", "quick", "done", at(0), at(0)),
    cmd("c5", "five"),
    cmd("c6", "six"),
    reply("r3", "third"),
    user("u2", "again"),
    cmd("c7", "seven", "done", at(0), at(0)),
    reply("r4", "fourth"),
  ];
  const lines = focus(items);
  assert.deepEqual(markers(lines), ["· 3 steps · 4m 10s ·", "· 4 steps ·", "· 1 step ·"]);
  // The first reply (S31) and the last of each turn; the progress notes between are hidden.
  assert.equal(lines.includes("second"), false);
  const at_ = (l: string) => lines.indexOf(l);
  assert.ok(at_("▎ go") < at_("· 3 steps · 4m 10s ·"));
  assert.ok(at_("· 3 steps · 4m 10s ·") < at_("first"));
  assert.ok(at_("first") < at_("· 4 steps ·"));
  assert.ok(at_("· 4 steps ·") < at_("third"));
  assert.ok(at_("third") < at_("▎ again"));
  assert.ok(at_("▎ again") < at_("· 1 step ·"));
  assert.ok(at_("· 1 step ·") < at_("fourth"));
  const raw = renderChatRows(items, 60, deps, { focus: true }).lines.find((l) => strip(l).includes("3 steps"))!;
  assert.match(raw, /^ +<dim>· 3 steps · 4m 10s ·<\/dim>$/);
});

test("focus turn: 3 replies and 6 tool calls show you, the first and the last reply, each after its marker", () => {
  const items: ChatItem[] = [
    user("u1", "build it"),
    cmd("c1", "a", "done", at(0), at(5)),
    cmd("c2", "b", "done", at(6), at(10)),
    reply("r1", "note one"),
    cmd("c3", "c", "done", at(11), at(20)),
    cmd("c4", "d", "done", at(21), at(30)),
    reply("r2", "note two"),
    cmd("c5", "e", "done", at(31), at(40)),
    cmd("c6", "f", "done", at(41), at(50)),
    reply("r3", "all done"),
  ];
  const lines = focus(items).filter((l) => l !== "");
  assert.deepEqual(lines.filter((l) => l !== "▎ You"), ["▎ build it", "· 2 steps · 10s ·", "note one", "· 4 steps · 39s ·", "all done"]);
});

test("focus turn: questions and stop errors mid-turn stay, in order, before the last marker and the final reply", () => {
  const items: ChatItem[] = [
    user("u1", "go"),
    cmd("c1", "a"),
    reply("r1", "note"),
    question("q1", "B"),
    cmd("c2", "b"),
    notice("a1:stop", "Request failed: overloaded"),
    reply("r2", "final"),
  ];
  const text = focus(items).join("\n");
  const order = [/▎ go/, /· 1 step ·\n/, /note/, /Question · B/, /Request failed: overloaded/, /· 1 step ·\n+final/].map((re) => text.search(re));
  assert.ok(order.every((i) => i >= 0), String(order));
  assert.deepEqual([...order].sort((x, y) => x - y), order);
});

test("focus turn without tool calls: no marker; its first and last reply", () => {
  const lines = focus([user("u1", "hi"), think("t1"), reply("r1", "hmm"), reply("r2", "well"), reply("r3", "hello")]);
  assert.deepEqual(markers(lines), []);
  assert.equal(lines.includes("well"), false);
  assert.ok(lines.includes("hmm"));
  assert.ok(lines.includes("hello"));
});

test("focus live: the marker says working and counts up; the latest reply shows, a streaming one with its cursor", () => {
  const base: ChatItem[] = [user("u1", "go"), cmd("c1", "one", "done", at(0), at(5)), reply("r1", "looking"), cmd("c1b", "two", "done", at(5), at(6))];
  const running = focus([...base, cmd("c2", "three", "running", at(6))]);
  assert.deepEqual(markers(running), ["· 1 step · 5s ·", "· working · 2 steps ·"]);
  assert.ok(running.includes("looking"), "the first reply stays while a step runs");
  assert.deepEqual(markers(focus([...base, cmd("c2", "three", "done", at(6), at(7)), cmd("c3", "four", "running", at(8))])), ["· 1 step · 5s ·", "· working · 3 steps ·"]);
  const streaming = focus([...base, cmd("c2", "three", "done", at(6), at(9)), reply("s", "Wor", true)]);
  assert.deepEqual(markers(streaming), ["· 1 step · 5s ·", "· working · 2 steps ·"]);
  assert.ok(streaming.includes("Wor▍"));
  assert.ok(streaming.includes("looking"), "the first reply stays when a newer one streams");
  assert.ok(streaming.indexOf("· working · 2 steps ·") < streaming.indexOf("Wor▍"));
  // Settled: the final form.
  assert.deepEqual(markers(focus([...base, cmd("c2", "three", "done", at(6), at(9)), reply("s", "Words")])), ["· 1 step · 5s ·", "· 2 steps · 4s ·"]);
  // Only the last turn is live: an earlier one keeps its final form.
  assert.deepEqual(markers(focus([...base, reply("r2", "done"), user("u2", "more"), cmd("c9", "x", "running")])), ["· 1 step · 5s ·", "· 1 step · 1s ·", "· working · 1 step ·"]);
});

test("focus: incremental passes equal a fresh pass across appends, and only the last turn is redone", () => {
  const items: ChatItem[] = [
    user("u1", "go"), cmd("c1", "a", "done", at(0), at(3)), reply("r1", "note"), cmd("c2", "b", "done", at(4), at(8)), reply("r2", "end"),
    user("u2", "next"), cmd("c3", "c", "running", at(9)),
  ];
  const memo: { focusMemo?: FocusMemo } = {};
  for (let n = 1; n <= items.length; n++) {
    const slice = items.slice(0, n);
    const kept = focusItems(slice, memo);
    const fresh = focusItems(slice);
    assert.deepEqual(kept, fresh, `after ${n} items`);
    // Same objects: the renderer's caches key on identity.
    kept.forEach((item, i) => assert.equal(item, fresh[i], `item ${i} after ${n}`));
  }
  const closed = memo.focusMemo!.output.slice(0, 3);
  const out = focusItems([...items, reply("s", "St", true)], memo);
  closed.forEach((item, i) => assert.equal(out[i], item, "the closed turn is kept as it was"));
  assert.deepEqual(out.map((i) => i.id), ["u1", "focus:u1", "r1", "focus:c2", "r2", "u2", "focus:u2", "s"]);
  const done = [...items.slice(0, -1), cmd("c3", "c", "done", at(9), at(12)), reply("s", "Stop")];
  assert.deepEqual(focusItems(done, memo), focusItems(done));
});

test("focus turn: every closing answer shows, in order, each after a marker for the steps since the one before", () => {
  const items: ChatItem[] = [
    user("u1", "fix it"),
    cmd("c1", "a", "done", at(0), at(5)),
    reply("n1", "note one"),
    cmd("c2", "b", "done", at(6), at(10)),
    answer("r1", "first answer"),
    notice("v1", "Verify before you finish"),
    think("t1"),
    reply("n2", "note two"),
    cmd("c3", "c", "done", at(20), at(30)),
    cmd("c4", "d", "done", at(31), at(80)),
    answer("r2", "second answer"),
    user("u2", "thanks"),
    answer("r3", "you're welcome"),
  ];
  const lines = focus(items).filter((l) => l !== "");
  assert.deepEqual(lines.filter((l) => l !== "▎ You" && !l.startsWith("─")), ["▎ fix it", "· 1 step · 5s ·", "note one", "· 1 step · 4s ·", "first answer", "· 2 steps · 1m ·", "second answer", "▎ thanks", "you're welcome"]);
  const memo: { focusMemo?: FocusMemo } = {};
  for (let n = 1; n <= items.length; n++) {
    const slice = items.slice(0, n);
    const kept = focusItems(slice, memo);
    const fresh = focusItems(slice);
    assert.deepEqual(kept, fresh, `after ${n} items`);
    kept.forEach((item, i) => assert.equal(item, fresh[i], `item ${i} after ${n}`));
  }
});

test("focus live after a closing answer: it stays, and the newest note shows after a working marker", () => {
  const items: ChatItem[] = [user("u1", "go"), cmd("c1", "a", "done", at(0), at(5)), answer("r1", "answer"), reply("n1", "checking"), cmd("c2", "b", "running", at(6))];
  const lines = focus(items).filter((l) => l !== "");
  assert.deepEqual(lines.filter((l) => l !== "▎ You"), ["▎ go", "· 1 step · 5s ·", "answer", "· working · 1 step ·", "checking"]);
});

test("focus: renders kept between rebuilds equal a fresh render, and switching views redraws", () => {
  const items = itemsFromEntries(syntheticSession(8));
  const cache = createRowsCache();
  const snap = (r: ChatRows) => ({ lines: [...r.lines], targets: [...r.targets], turns: [...(r.turns ?? [])] });
  let version = 0;
  for (let n = 1; n <= items.length; n++) {
    const slice = items.slice(0, n);
    const kept = renderChatRows(slice, 70, deps, { focus: true, cache, expansionVersion: version });
    assert.deepEqual(snap(kept), snap(renderChatRows(slice, 70, deps, { focus: true })), `after ${n} items`);
  }
  // A call that finishes mid-turn swaps its item: the kept render follows it.
  const live = [user("u9", "go"), cmd("c9", "one", "done", at(0), at(2)), cmd("c10", "two", "running", at(3))];
  const done = [live[0]!, live[1]!, cmd("c10", "two", "done", at(3), at(70)), reply("r9", "ok")];
  const c2 = createRowsCache();
  renderChatRows(live, 70, deps, { focus: true, cache: c2, expansionVersion: 0 });
  assert.deepEqual(snap(renderChatRows(done, 70, deps, { focus: true, cache: c2, expansionVersion: 0 })), snap(renderChatRows(done, 70, deps, { focus: true })));
  assert.deepEqual(markers(renderChatRows(done, 70, deps, { focus: true, cache: c2, expansionVersion: 0 }).lines.map((l) => strip(l).trim())), ["· 2 steps · 1m 10s ·"]);
  // Same cache, other view: what a fresh full render gives, then back.
  assert.deepEqual(snap(renderChatRows(items, 70, deps, { cache, expansionVersion: version })), snap(renderChatRows(items, 70, deps)));
  version++;
  assert.deepEqual(snap(renderChatRows(items, 70, deps, { focus: true, cache, expansionVersion: version })), snap(renderChatRows(items, 70, deps, { focus: true })));
  assert.ok(markers(renderChatRows(items, 70, deps, { focus: true }).lines.map((l) => strip(l).trim())).length > 0);
});

test("ChatView in focus: header names the view and the redraw follows setFocus", () => {
  const v = new ChatView({ ...viewDeps, renderLines: (items, width, expanded, _e, focus) => renderChatRows(items, width, deps, { expanded, focus }) });
  v.targetHeight = 20;
  v.setItems([user("u1", "hi"), cmd("c1", "ls"), reply("r1", "yo")]);
  assert.match(v.render(80).map(strip).join("\n"), /ls/);
  v.setFocus(true);
  assert.equal(v.focus, true);
  const lines = v.render(80).map(strip);
  assert.equal(lines[0]!.slice(MARGIN).trimEnd(), FOCUS_HEADER);
  assert.equal(FOCUS_HEADER, " Chat · focus · ctrl+f full · alt+c Terminal");
  assert.doesNotMatch(lines.join("\n"), /\$ ls/);
  assert.match(lines.join("\n"), /· 1 step ·/);
  v.setFocus(false);
  assert.match(v.render(80).map(strip).join("\n"), /\$ ls/);
});

/** A fake store: what it held, what was written, and optional failures. */
function store(held: unknown, fail: { read?: boolean; write?: boolean } = {}) {
  const writes: string[] = [];
  return {
    writes,
    read: () => {
      if (fail.read) throw new Error("unreadable");
      return held;
    },
    write: (view: "full" | "focus") => {
      if (fail.write) throw new Error("read-only");
      writes.push(view);
    },
  };
}

const branch = () => [
  { type: "message", id: "u1", message: { role: "user", content: "hello" } },
  { type: "message", id: "a1", message: { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }] } },
  { type: "message", id: "r1", message: { role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "" }] } },
  { type: "message", id: "a2", message: { role: "assistant", content: [{ type: "text", text: "done" }] } },
];

test("ctrl+f switches full ⇄ focus only while the chat is open, and remembers the choice", () => {
  const s = store(undefined);
  const h = harness({ viewStore: s });
  h.ctx.sessionManager.getBranch = branch;
  h.chat.toggle(h.ctx);
  const [onKey] = h.handlers;
  const text = () => h.view!.render(80).map(strip).join("\n");
  assert.match(text(), /\$ ls/, "starts full");
  const renders = h.renders;
  assert.deepEqual(onKey!("ctrl+f"), { consume: true });
  assert.equal(h.view!.focus, true);
  assert.doesNotMatch(text(), /\$ ls/);
  assert.ok(h.renders > renders, "redraws");
  assert.deepEqual(s.writes, ["focus"]);
  assert.deepEqual(onKey!("ctrl+f"), { consume: true });
  assert.equal(h.view!.focus, false);
  assert.deepEqual(s.writes, ["focus", "full"]);
  h.chat.toggle(h.ctx);
  assert.equal(onKey!("ctrl+f"), undefined, "closed: Pi's ctrl+f again");
  assert.deepEqual(s.writes, ["focus", "full"]);
});

test("the remembered view applies when the chat opens; unreadable or odd values mean full", () => {
  const h = harness({ viewStore: store("focus") });
  h.chat.toggle(h.ctx);
  assert.equal(h.view!.focus, true);
  for (const s of [store(undefined, { read: true }), store("sideways"), store(42)]) {
    const g = harness({ viewStore: s });
    g.chat.toggle(g.ctx);
    assert.equal(g.view!.focus, false);
  }
});

test("a store that cannot write never breaks the switch", () => {
  const h = harness({ viewStore: store("full", { write: true }) });
  h.chat.toggle(h.ctx);
  assert.deepEqual(h.handlers[0]!("ctrl+f"), { consume: true });
  assert.equal(h.view!.focus, true);
});

test("/chat focus and /chat full pick the view, opening the chat when it is closed", () => {
  const s = store(undefined);
  const h = harness({ viewStore: s });
  h.chat.setView("focus", h.ctx);
  assert.equal(h.chat.isOpen(), true);
  assert.equal(h.view!.focus, true);
  h.chat.setView("full", h.ctx);
  assert.equal(h.chat.isOpen(), true, "already open: stays open");
  assert.equal(h.view!.focus, false);
  assert.deepEqual(s.writes, ["focus", "full"]);
});

test("the stored file reads as focus only when it says so", async () => {
  const { parseViewMode } = await import("../src/view/controller.ts");
  assert.equal(parseViewMode({ view: "focus" }), "focus");
  for (const raw of [{ view: "full" }, { view: "sideways" }, {}, null, "focus", 42, undefined]) assert.equal(parseViewMode(raw), "full");
});

test("focus turn (S31): the agent's first reply to you shows even when tool calls follow it; later notes stay hidden", () => {
  const items: ChatItem[] = [
    user("u1", "instala strata"),
    think("t1"),
    { ...cmd("c1", "read skill", "done", at(0), at(1)), tool: { kind: "read", path: "/tmp/SKILL.md" } } as Tool,
    cmd("c2", "cat /etc/os-release", "failed", at(1), at(2)),
    think("t2"),
    reply("r1", "Tienes razón: es Folio. Reviso cómo instalar Strata:"),
    cmd("c3", "yay -Ss strata", "done", at(3), at(6)),
    reply("n2", "checking the installer"),
    cmd("c4", "install.sh", "done", at(7), at(40)),
    answer("r2", "Instalé Strata 1.2.2."),
  ];
  const lines = focus(items).filter((l) => l !== "" && l !== "▎ You" && !l.startsWith("─"));
  assert.deepEqual(lines, ["▎ instala strata", "· 2 steps · 2s ·", "Tienes razón: es Folio. Reviso cómo instalar Strata:", "· 2 steps · 37s ·", "Instalé Strata 1.2.2."]);
  const memo: { focusMemo?: FocusMemo } = {};
  for (let n = 1; n <= items.length; n++) {
    const slice = items.slice(0, n);
    const kept = focusItems(slice, memo);
    const fresh = focusItems(slice);
    assert.deepEqual(kept, fresh, `after ${n} items`);
    kept.forEach((item, i) => assert.equal(item, fresh[i], `item ${i} after ${n}`));
  }
});

test("focus live (S31): a streaming first reply shows with its cursor after a working marker", () => {
  const lines = focus([user("u1", "go"), cmd("c1", "a", "done", at(0), at(2)), reply("s", "Tienes raz", true)]).filter((l) => l !== "" && l !== "▎ You");
  assert.deepEqual(lines, ["▎ go", "· working · 1 step ·", "Tienes raz▍"]);
  const later = focus([user("u1", "go"), reply("r1", "On it:"), cmd("c1", "a", "done", at(0), at(2)), reply("s", "Look", true)]).filter((l) => l !== "" && l !== "▎ You");
  assert.deepEqual(later, ["▎ go", "On it:", "· working · 1 step ·", "Look▍"]);
});
