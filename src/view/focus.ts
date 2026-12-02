// Focus view (S28): only the conversation. Your messages, replies, questions and serious errors stay;
// thinking, tool steps and other notices go, and where tool calls were hidden one dim marker says how
// many and how long ("· 12 steps · 4m ·"), or "· working · N steps ·" while the agent is still at it.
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

/** The marker text for a hidden span, or undefined when nothing worth a marker was hidden. */
function markerText(span: readonly ChatItem[], trailing: boolean): string | undefined {
  const tools = span.filter((i): i is Extract<ChatItem, { kind: "tool" }> => i.kind === "tool");
  const n = tools.length;
  const steps = `${n} step${n === 1 ? "" : "s"}`;
  const working = trailing && span.some((i) => (i.kind === "tool" && i.status === "running") || ("partial" in i && i.partial === true));
  if (working) return n === 0 ? "· working ·" : `· working · ${steps} ·`;
  if (n === 0) return undefined;
  const ms = (iso: string | undefined) => (iso === undefined ? NaN : Date.parse(iso));
  const starts = tools.map((t) => ms(t.ts)).filter(Number.isFinite);
  const ends = tools.map((t) => ms(t.end)).filter(Number.isFinite);
  const took = starts.length === 0 || ends.length === 0 ? undefined : formatDuration(Math.max(...ends) - Math.min(...starts));
  return took === undefined ? `· ${steps} ·` : `· ${steps} · ${took} ·`;
}

/** Markers by the first hidden item of their span: the same span gives the same object, so it is cached by identity. */
const markers = new WeakMap<ChatItem, Extract<ChatItem, { kind: "notice" }>>();

/** The last call's input and output, so a live rebuild reads only what changed (see `focusItems`). */
export interface FocusMemo {
  input: readonly ChatItem[];
  output: ChatItem[];
  /** Per shown item: its index in `input`, and the output's length once it was added. */
  shownAt: number[];
  outAt: number[];
}

/**
 * The items as the focus view shows them. With `memo`, everything up to the last shown item before the
 * first item that changed is kept from the previous call: the spans before it are closed and cannot change.
 */
export function focusItems(items: readonly ChatItem[], memo?: { focusMemo?: FocusMemo }): ChatItem[] {
  let out: ChatItem[] = [];
  let shownAt: number[] = [];
  let outAt: number[] = [];
  let from = 0;
  const last = memo?.focusMemo;
  if (last !== undefined) {
    const n = Math.min(items.length, last.input.length);
    let p = 0;
    while (p < n && items[p] === last.input[p]) p++;
    let k = last.shownAt.length;
    while (k > 0 && last.shownAt[k - 1]! >= p) k--;
    if (k > 0) {
      from = last.shownAt[k - 1]! + 1;
      out = last.output.slice(0, last.outAt[k - 1]!);
      shownAt = last.shownAt.slice(0, k);
      outAt = last.outAt.slice(0, k);
    }
  }
  let span: ChatItem[] = [];
  const flush = (trailing: boolean) => {
    if (span.length === 0) return;
    const text = markerText(span, trailing);
    const first = span[0]!;
    span = [];
    if (text === undefined) return;
    let marker = markers.get(first);
    if (marker?.text !== text) {
      marker = { id: `${FOCUS_MARKER}${first.id}`, kind: "notice", text };
      markers.set(first, marker);
    }
    out.push(marker);
  };
  for (let i = from; i < items.length; i++) {
    const item = items[i]!;
    if (!shown(item)) {
      span.push(item);
      continue;
    }
    flush(false);
    out.push(item);
    shownAt.push(i);
    outAt.push(out.length);
  }
  flush(true);
  if (memo !== undefined) memo.focusMemo = { input: items, output: out, shownAt, outAt };
  // A copy: the renderer keeps the returned array, and the next call must not change it.
  return memo === undefined ? out : out.slice();
}
