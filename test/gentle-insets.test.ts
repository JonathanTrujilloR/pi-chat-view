import { test } from "node:test";
import assert from "node:assert/strict";

import { GENTLE_CARD_STYLE, GENTLE_SIDEBAR_STATE, gentleCardStyle, gentleInsets } from "../src/view/gentle-insets.ts";

const header = (lines: string[]) => ({ render: () => lines });

function terminalWith(state: unknown): object {
  return { [GENTLE_SIDEBAR_STATE]: state };
}

const painting = {
  active: true,
  ownsHost: () => true,
  railColumns: 53,
  parts: new Map([["header", header(["✿ Gentle Shell · gpt", "───"])]]),
};

test("a painting header and rail reserve the top rows and the rail columns", () => {
  assert.deepEqual(gentleInsets(terminalWith(painting), 200, "fullscreen"), { top: 2, right: 53, bottom: 0 });
});

test("without Gentle's state the chat keeps the whole area", () => {
  assert.deepEqual(gentleInsets({}, 200, "fullscreen"), { top: 0, right: 0, bottom: 0 });
  assert.deepEqual(gentleInsets(undefined, 200, "fullscreen"), { top: 0, right: 0, bottom: 0 });
});

test("regular mode has no fixed header or rail", () => {
  assert.deepEqual(gentleInsets(terminalWith(painting), 200, "regular"), { top: 0, right: 0, bottom: 0 });
});

test("a rail that is not painting reserves no columns", () => {
  for (const state of [
    { ...painting, active: false },
    { ...painting, ownsHost: () => false },
    { ...painting, ownsHost: undefined },
    { ...painting, ownsHost: () => { throw new Error("boom"); } },
  ]) {
    assert.equal(gentleInsets(terminalWith(state), 200, "fullscreen").right, 0);
  }
});

test("a malformed rail width reserves no columns", () => {
  for (const railColumns of [undefined, "53", 0, -3, 2.5, 200, 400]) {
    assert.equal(gentleInsets(terminalWith({ ...painting, railColumns }), 200, "fullscreen").right, 0);
  }
});

test("a blank, missing or throwing header reserves no rows", () => {
  for (const parts of [
    new Map([["header", header(["   ", ""])]]),
    new Map(),
    undefined,
    new Map([["header", { render: () => { throw new Error("boom"); } }]]),
  ]) {
    assert.equal(gentleInsets(terminalWith({ ...painting, parts }), 200, "fullscreen").top, 0);
  }
});

test("the header and status bar are measured at the full terminal width, as Gentle lays them out", () => {
  const widths: number[] = [];
  const part = { render: (w: number) => (widths.push(w), ["x"]) };
  gentleInsets(terminalWith({ ...painting, parts: new Map([["header", part], ["statusbar", part]]) }), 200, "fullscreen");
  assert.deepEqual(widths, [200, 200]);
});

test("a comfortable header keeps its blank pad rows: every row of a painting header is reserved", () => {
  const parts = new Map([["header", header(["", "✿ Gentle Shell · gpt", "   "])]]);
  assert.equal(gentleInsets(terminalWith({ ...painting, parts }), 200, "fullscreen").top, 3);
});

test("Gentle's status bar sits under the bottom region: its rows are reserved at the bottom by the same rule", () => {
  const bar = (lines: string[]) => new Map([["header", header(["✿"])], ["statusbar", header(lines)]]);
  assert.deepEqual(gentleInsets(terminalWith({ ...painting, parts: bar(["", "main · gpt", ""]) }), 200, "fullscreen"), { top: 1, right: 53, bottom: 3 });
  assert.equal(gentleInsets(terminalWith({ ...painting, parts: bar(["  ", ""]) }), 200, "fullscreen").bottom, 0);
  const throwing = new Map([["statusbar", { render: () => { throw new Error("boom"); } }]]);
  assert.equal(gentleInsets(terminalWith({ ...painting, parts: throwing }), 200, "fullscreen").bottom, 0);
  assert.equal(gentleInsets(terminalWith({ ...painting, parts: new Map([["statusbar", { render: () => "x" }]]) }), 200, "fullscreen").bottom, 0);
  assert.equal(gentleInsets(terminalWith({ ...painting, parts: bar(["bar"]) }), 200, "regular").bottom, 0);
});

// --- Card style ---

test("card style: neon when Gentle says so, float for anything else, Pi's own look without Gentle", () => {
  const g = globalThis as Record<symbol, unknown>;
  const before = g[GENTLE_CARD_STYLE];
  try {
    const gentle = terminalWith(painting);
    g[GENTLE_CARD_STYLE] = "neon";
    assert.equal(gentleCardStyle(gentle), "neon");
    g[GENTLE_CARD_STYLE] = "float";
    assert.equal(gentleCardStyle(gentle), "float");
    g[GENTLE_CARD_STYLE] = "other";
    assert.equal(gentleCardStyle(gentle), "float");
    delete g[GENTLE_CARD_STYLE];
    assert.equal(gentleCardStyle(gentle), "float");
    g[GENTLE_CARD_STYLE] = "neon";
    assert.equal(gentleCardStyle({}), "plain");
    assert.equal(gentleCardStyle(undefined), "plain");
    assert.equal(gentleCardStyle(terminalWith(null)), "plain");
  } finally {
    if (before === undefined) delete g[GENTLE_CARD_STYLE];
    else g[GENTLE_CARD_STYLE] = before;
  }
});
