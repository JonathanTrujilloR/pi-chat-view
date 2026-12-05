// Focus view (S28, S29, S31): only the conversation. Per turn your message, its questions and serious errors,
// the agent's first reply, every answer (a reply whose message made no tool calls) and the last reply stay;
// thinking, tool steps,
// progress notes and other notices go, and before each answer one dim marker says how many calls were
// hidden since the previous one and how long ("· 12 steps · 4m ·"), or "· working · N steps ·" while the
// agent is still at it.
//
// Pure: the same items in, the shown ones (same objects) plus marker items out, so the renderer's
// caches keep working by identity.

import type { ChatItem } from "../model/items.ts";
import { formatDuration } from "./render.ts";

/** Marker items carry this id prefix; the renderer draws them as one dim centred line. */
export const FOCUS_MARKER = "focus:";

export const isFocusMarker = (item: ChatItem): boolean => item.kind === "notice" && item.id.startsWith(FOCUS_MARKER);

/** Shown in focus: the conversation, compaction marks, a turn that broke off, and failed background jobs. */
function shown(item: ChatItem): boolean {
  switch (item.kind) {
    case "user":
    case "reply":
    case "compacted":
      return true;
    case "tool":
      return item.tool.kind === "question";
    case "notice":
      // The stop notice is the one the model reader adds after a broken-off turn (`<id>:stop`).
      return item.error === true || item.id.endsWith(":stop");
    case "thinking":
      return false;
  }
}

type Tool = Extract<ChatItem, { kind: "tool" }>;

/**
 * The marker text for a turn (S29), or undefined when it needs none: "· N steps · 4m ·" for every hidden
 * call of the turn, "· working · N steps ·" while the last turn is still under way.
 */
function markerText(turn: readonly ChatItem[], live: boolean): string | undefined {
  const tools = turn.filter((i): i is Tool => i.kind === "tool" && !shown(i));
  const n = tools.length;
  const steps = `${n} step${n === 1 ? "" : "s"}`;
  const working = live && turn.some((i) => (i.kind === "tool" && i.status === "running") || ("partial" in i && i.partial === true));
  if (working) return n === 0 ? "· working ·" : `· working · ${steps} ·`;
  if (n === 0) return undefined;
  const ms = (iso: string | undefined) => (iso === undefined ? NaN : Date.parse(iso));
  const starts = tools.map((t) => ms(t.ts)).filter(Number.isFinite);
  const ends = tools.map((t) => ms(t.end)).filter(Number.isFinite);
  const took = starts.length === 0 || ends.length === 0 ? undefined : formatDuration(Math.max(...ends) - Math.min(...starts));
  return took === undefined ? `· ${steps} ·` : `· ${steps} · ${took} ·`;
}

/** Markers by their stretch's first item: the same stretch gives the same object, so it is cached by identity. */
const markers = new WeakMap<ChatItem, Extract<ChatItem, { kind: "notice" }>>();

/** The last call's input and output, so a live rebuild reads only what changed (see `focusItems`). */
export interface FocusMemo {
  input: readonly ChatItem[];
  output: ChatItem[];
  /** Per turn: its first item's index in `input`, and the output's length before it. */
  turnAt: number[];
  outAt: number[];
}

/**
 * The items as the focus view shows them (S29). A turn (one of your messages up to the next) is cut into
 * stretches, each ending at an answer (a `closing` reply) or at the turn's first reply; the rest after the last is the final
 * stretch. Per stretch: the questions, stops, failed jobs and compaction marks in it, in order; one marker
 * for its hidden calls; then its answer, or for the final stretch its last reply, the progress notes before
 * it hidden. With `memo`,
 * the turns before the one the first changed item touches are kept from the previous call: they are closed.
 */
export function focusItems(items: readonly ChatItem[], memo?: { focusMemo?: FocusMemo }): ChatItem[] {
  let out: ChatItem[] = [];
  let turnAt: number[] = [];
  let outAt: number[] = [];
  let from = 0;
  const last = memo?.focusMemo;
  if (last !== undefined) {
    const n = Math.min(items.length, last.input.length);
    let p = 0;
    while (p < n && items[p] === last.input[p]) p++;
    // The turn that holds `p`, or ends there (it may stop being the last), is redone with all after it.
    let k = last.turnAt.length;
    while (k > 0 && last.turnAt[k - 1]! >= p) k--;
    if (k > 0) {
      from = last.turnAt[k - 1]!;
      out = last.output.slice(0, last.outAt[k - 1]!);
      turnAt = last.turnAt.slice(0, k - 1);
      outAt = last.outAt.slice(0, k - 1);
    }
  }
  const turn = (start: number, end: number) => {
    turnAt.push(start);
    outAt.push(out.length);
    const stretch = (from: number, to: number, live: boolean) => {
      if (from >= to) return;
      const span = items.slice(from, to);
      let reply: ChatItem | undefined;
      for (const item of span) {
        if (item.kind === "reply") reply = item;
        else if (shown(item)) out.push(item);
      }
      const text = markerText(span, live);
      if (text !== undefined) {
        const first = span[0]!;
        let marker = markers.get(first);
        if (marker?.text !== text) {
          marker = { id: `${FOCUS_MARKER}${first.id}`, kind: "notice", text };
          markers.set(first, marker);
        }
        out.push(marker);
      }
      if (reply !== undefined) out.push(reply);
    };
    // The turn's first reply is the agent answering you (S31): it shows even when tool calls follow it.
    // At the turn's end it is simply the last reply, so the final stretch keeps its live marker.
    let first = -1;
    for (let i = start; i < end && first < 0; i++) if (items[i]!.kind === "reply") first = i;
    let from = start;
    for (let i = start; i < end; i++) {
      const item = items[i]!;
      if (item.kind !== "reply") continue;
      if (item.closing !== true && (i !== first || i === end - 1)) continue;
      stretch(from, i + 1, false);
      from = i + 1;
    }
    stretch(from, end, end === items.length);
  };
  let start = from;
  for (let i = from + 1; i < items.length; i++) {
    if (items[i]!.kind !== "user") continue;
    turn(start, i);
    start = i;
  }
  if (start < items.length) turn(start, items.length);
  if (memo !== undefined) memo.focusMemo = { input: items, output: out, turnAt, outAt };
  // A copy: the renderer keeps the returned array, and the next call must not change it.
  return memo === undefined ? out : out.slice();
}
