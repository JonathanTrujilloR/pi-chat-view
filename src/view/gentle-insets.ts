// Gentle Shell's own chrome, kept clear of the chat.
//
// In fullscreen Gentle paints a header above the transcript, may paint a status bar under Pi's bottom
// region (outside TUI.children, so the bottom measure never sees it) and, from 140 columns, a Status
// rail on the right. All three are its layout, not Pi's, so the overlay would cover them. Gentle publishes that layout
// for other extensions on the shared terminal, under a global-registry symbol (lib/shell-sidebar.ts; its
// history picker reads the same contract). Read defensively: anything absent or malformed is "no chrome",
// so the chat falls back to the whole area and never refuses to open because of Gentle.

export const GENTLE_SIDEBAR_STATE = Symbol.for("gentle-pi.experimental-sidebar.state");
/** Gentle's conversation card style, one per process (lib/shell-card.ts): "neon", anything else is float. */
export const GENTLE_CARD_STYLE = Symbol.for("gentle-pi.card-style");

/** How the chat frames its cards: Pi's own look without Gentle, else Gentle's chosen style. */
export type CardStyle = "plain" | "neon" | "float";

export interface Insets {
  /** Header rows at the top of the screen. */
  top: number;
  /** Rail columns (rail plus gap) at the right edge. */
  right: number;
  /** Status bar rows at the bottom of the screen, under Pi's bottom region. */
  bottom: number;
}

interface SidebarStateShape {
  active?: unknown;
  ownsHost?: unknown;
  railColumns?: unknown;
  parts?: unknown;
}

function railColumns(state: SidebarStateShape, columns: number): number {
  if (state.active !== true || typeof state.ownsHost !== "function") return 0;
  const rail = state.railColumns;
  if (typeof rail !== "number" || !Number.isInteger(rail) || rail <= 0 || rail >= columns) return 0;
  try {
    return state.ownsHost() === true ? rail : 0;
  } catch {
    return 0;
  }
}

/**
 * Rows of a full-width chrome part ("header", "statusbar"): Gentle lays out every row the part renders
 * at the terminal width, blank pad rows included, once any row is non-blank (shell-sidebar-layout.ts).
 */
function partRows(state: SidebarStateShape, key: string, columns: number): number {
  const parts = state.parts;
  if (!(parts instanceof Map)) return 0;
  const part: unknown = parts.get(key);
  if (typeof part !== "object" || part === null) return 0;
  const render = (part as { render?: unknown }).render;
  if (typeof render !== "function") return 0;
  try {
    const lines: unknown = render.call(part, Math.max(0, columns));
    if (!Array.isArray(lines)) return 0;
    return lines.some((line) => typeof line === "string" && line.trim() !== "") ? lines.length : 0;
  } catch {
    return 0;
  }
}

/**
 * The rows and columns Gentle's chrome takes right now. Only fullscreen has a fixed header and rail;
 * regular mode scrolls them with the transcript, so there is nothing to keep clear.
 *
 * Known gap: with Gentle's header placed "below-input" the header part is still registered but not on
 * top, so the chat leaves that many blank rows above it. Gentle does not publish its placement.
 */
export function gentleInsets(terminal: unknown, columns: number, mode: string | undefined): Insets {
  if (mode !== "fullscreen" || typeof terminal !== "object" || terminal === null) return { top: 0, right: 0, bottom: 0 };
  const state = (terminal as Record<symbol, unknown>)[GENTLE_SIDEBAR_STATE];
  if (typeof state !== "object" || state === null) return { top: 0, right: 0, bottom: 0 };
  return { top: partRows(state, "header", columns), right: railColumns(state, columns), bottom: partRows(state, "statusbar", columns) };
}

/** Gentle's card style when Gentle runs on this terminal (its sidebar state is there), else "plain". O(1). */
export function gentleCardStyle(terminal: unknown): CardStyle {
  if (typeof terminal !== "object" || terminal === null) return "plain";
  const state = (terminal as Record<symbol, unknown>)[GENTLE_SIDEBAR_STATE];
  if (typeof state !== "object" || state === null) return "plain";
  return (globalThis as Record<symbol, unknown>)[GENTLE_CARD_STYLE] === "neon" ? "neon" : "float";
}
