// How many terminal rows the chat may take. Pure: the caller reads the live TUI and passes numbers.
//
// The chat is an overlay anchored at the top. It must never reach the bottom region (pending
// messages, status, widgets, Gentle's input box, footer): remote clients that read the screen look for
// Gentle's input box there, so covering it would break replies sent from a phone.

export type TuiMode = "regular" | "fullscreen";

/** Fewer rows than this and the chat is not worth drawing: the overlay hides instead. */
export const MIN_CHAT_ROWS = 3;

export interface ChatHeightInput {
  mode: TuiMode;
  termRows: number;
  /** Rows the transcript (`TUI.children[0]`) renders; read in regular mode only. */
  docRows: number;
  /** Rows of everything under the transcript (`TUI.children[1..]`). */
  bottomRows: number;
}

/**
 * Rows the chat may cover, or 0 when it should hide.
 *
 * Fullscreen: the bottom region is pinned to the last rows, the rest is the transcript viewport.
 * Regular: Pi draws the transcript and then the bottom region, and the screen shows the last
 * `termRows` of that, so a short transcript leaves the bottom region right under it.
 */
export function chatHeight({ mode, termRows, docRows, bottomRows }: ChatHeightInput): number {
  const rows = mode === "fullscreen" ? termRows - bottomRows : Math.min(docRows + bottomRows, termRows) - bottomRows;
  return rows < MIN_CHAT_ROWS ? 0 : rows;
}

export interface Renderable {
  render(width: number): string[];
}

/**
 * Rows `node` renders at `width`, counted only up to `cap`: past it the answer is `cap`, which is all
 * `chatHeight` needs (a transcript taller than the screen leaves the bottom region at the bottom). A
 * plain container (`isContainer`) is counted child by child and stops early, so a long transcript
 * costs a few children, not the whole of it. Anything else is rendered (pi-tui caches renders).
 */
export function countRows(node: Renderable, width: number, cap: number, isContainer?: (node: unknown) => boolean): number {
  const children = (node as { children?: unknown }).children;
  if (isContainer?.(node) !== true || !Array.isArray(children)) return Math.min(cap, node.render(width).length);
  let rows = 0;
  for (const child of children) {
    if (rows >= cap) break;
    if (child !== null && typeof child === "object" && typeof (child as Renderable).render === "function") {
      rows += countRows(child as Renderable, width, cap - rows, isContainer);
    }
  }
  return Math.min(cap, rows);
}

/**
 * Rows of everything under the transcript, or `undefined` when the TUI does not look like Pi's
 * (transcript first, then the bottom region). Undefined means "do not open": fail closed.
 */
export function measureBottom(children: readonly Renderable[] | undefined, width: number): number | undefined {
  if (!Array.isArray(children) || children.length < 2) return undefined;
  let rows = 0;
  for (const child of children.slice(1)) rows += child.render(width).length;
  return rows;
}

/** A screen rectangle in cells. */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Narrower than this, Pi's viewport box is not trusted for the chat. */
const MIN_VIEWPORT_COLUMNS = 10;
/** Bounds on the walk over Pi's layout tree: it is a handful of boxes deep. */
const MAX_LAYOUT_DEPTH = 32;
const MAX_LAYOUT_BOXES = 2000;

/** The fields of a pi-tui `LayoutBox` read here. */
interface LayoutBoxLike {
  rect?: unknown;
  scrollView?: unknown;
  children?: unknown;
}

const isCell = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/**
 * The rectangle of Pi's transcript viewport in its last fullscreen frame (`TUI.currentLayout`, pi-tui
 * layout.js getScrollViewBox): the box whose `scrollView` is the frame's `primaryScrollView`. Everything
 * Gentle paints (header, rail, status bar) and Pi's bottom region lie outside it by construction.
 * Duck typed and bounded; anything absent, malformed or off screen is undefined (use the measure instead).
 */
export function viewportRect(frame: unknown, columns: number, rows: number): ScreenRect | undefined {
  try {
    if (typeof frame !== "object" || frame === null) return undefined;
    const { root, primaryScrollView, width: frameWidth, height: frameHeight } = frame as { root?: unknown; primaryScrollView?: unknown; width?: unknown; height?: unknown };
    if (primaryScrollView === undefined || primaryScrollView === null) return undefined;
    // A frame laid out for another terminal size (a resize, a workspace switch) is stale: its rectangle would leave
    // part of the new screen uncovered. The caller falls back and asks for one more frame.
    if ((typeof frameWidth === "number" && frameWidth !== columns) || (typeof frameHeight === "number" && frameHeight !== rows)) return undefined;
    let seen = 0;
    const visit = (box: unknown, depth: number): LayoutBoxLike | undefined => {
      if (typeof box !== "object" || box === null || depth > MAX_LAYOUT_DEPTH || ++seen > MAX_LAYOUT_BOXES) return undefined;
      const b = box as LayoutBoxLike;
      if (b.scrollView === primaryScrollView) return b;
      if (!Array.isArray(b.children)) return undefined;
      for (const child of b.children) {
        const hit = visit(child, depth + 1);
        if (hit !== undefined) return hit;
      }
      return undefined;
    };
    const rect = visit(root, 0)?.rect;
    if (typeof rect !== "object" || rect === null) return undefined;
    const { x, y, width, height } = rect as Record<string, unknown>;
    if (!isCell(x) || !isCell(y) || !isCell(width) || !isCell(height)) return undefined;
    if (width < MIN_VIEWPORT_COLUMNS || height < MIN_CHAT_ROWS || x + width > columns || y + height > rows) return undefined;
    return { x, y, width, height };
  } catch {
    return undefined;
  }
}
