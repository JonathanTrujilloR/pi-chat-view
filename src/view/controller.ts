// Chat ⇄ Terminal: opens the chat as a non-capturing overlay over the transcript rows and closes it.
//
// Pure wiring: the Pi context, the TUI and the view factory are passed in, so the toggle, the
// sizing and the fail-closed rules are testable without Pi. `index.ts` supplies the real ones.

import { createItemsBuilder, type ItemsBuilder, type ItemsOptions, type SessionEntryLike } from "../model/items.ts";
import type { ChatView } from "./chat-view.ts";
import { gentleCardStyle, gentleInsets, type CardStyle, type Insets } from "./gentle-insets.ts";
import { chatHeight, countRows, measureBottom, viewportRect, type Renderable, type ScreenRect } from "./layout.ts";
import { hideImages, type ImageHandle } from "./pi-images.ts";
import { copyToClipboard, type NativeClipboardLike } from "./clipboard.ts";
import { ImageModal, type ImageData, type ImageModalDeps } from "./image-modal.ts";

/** Cells kept clear around the image modal, on every side. */
export const MODAL_MARGIN = 2;

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0 };

export const UNAVAILABLE = "Chat view unavailable: unexpected Pi layout";
export const NEEDS_TUI = "Chat view needs Pi's interactive terminal";

/** The fields of pi-tui's `TUI` read here. */
export interface TuiLike {
  readonly mode?: string;
  children: readonly Renderable[];
  terminal: { rows: number; columns: number; write?: unknown };
  requestRender(): void;
  /** Fullscreen only: where Pi's own transcript is scrolled (`viewportTop` in Pi 1.4, `scrollTop` before), and whether it follows the end. */
  readonly viewportTop?: number;
  readonly scrollTop?: number;
  readonly isFollowingOutput?: boolean;
  /** Fullscreen only: Pi's own selection copy (internal, duck typed) and its copy-on-select setting. */
  copyTextToClipboard?: unknown;
  getCopyOnSelect?: unknown;
  /** Fullscreen only: Pi's last layout frame (pi-tui `LayoutFrame`, internal, duck typed; see `viewportRect`). */
  readonly currentLayout?: unknown;
}

export interface KeybindingsLike {
  matches?(data: string, id: string): boolean;
}

export interface OverlayHandleLike {
  isFocused?(): boolean;
  unfocus?(): void;
}

/** The fields of Pi's `ExtensionContext` read here. */
export interface ContextLike {
  mode?: string;
  sessionManager: { getBranch(): readonly unknown[] };
  ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
    onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined): () => void;
    custom(
      factory: (tui: TuiLike, theme: unknown, keybindings: KeybindingsLike, done: (result: undefined) => void) => ChatView | ImageModal,
      options: { overlay: true; overlayOptions: () => Record<string, unknown>; onHandle: (handle: OverlayHandleLike) => void },
    ): Promise<unknown>;
  };
}

export interface ControllerDeps {
  /** `cardStyle` reads Gentle's card style now (see gentle-insets.ts); the view frames its cards with it. */
  createView(theme: unknown, cardStyle: () => CardStyle): ChatView;
  matchesKey(data: string, key: string): boolean;
  /** What is streaming and running now, for this branch (see `live.ts`). */
  liveOptions?(branch: readonly SessionEntryLike[]): ItemsOptions;
  /** Called once each time Chat closes, to stop live timers. */
  onClose?(): void;
  /** pi-tui's native clipboard, for copying a chat selection when Pi's own copy is not there. */
  nativeClipboard?(): NativeClipboardLike | undefined;
  /**
   * True for a component that renders exactly its children, one after another (pi-tui's own
   * Container). Lets regular mode count the transcript's rows without drawing all of it.
   */
  isContainer?(node: unknown): boolean;
  /** What the image modal draws with (S24); undefined (or absent) leaves images unclickable. */
  imageModal?(theme: unknown): ImageModalDeps | undefined;
  /** Where the last full / focus choice is kept across reloads (S28). Read once now, written on each switch. */
  viewStore?: ViewStore;
}

/** The chat's two views (S28). */
export type ChatViewMode = "full" | "focus";

export interface ViewStore {
  /** The remembered view; undefined when none is. May throw: an error means full. */
  read(): ChatViewMode | undefined;
  write(view: ChatViewMode): void;
}

/** The stored file's content (`{"view":"focus"}`) as a view: anything else is full. */
export function parseViewMode(raw: unknown): ChatViewMode {
  return typeof raw === "object" && raw !== null && (raw as { view?: unknown }).view === "focus" ? "focus" : "full";
}

/** Switches full ⇄ focus while the chat is open (S28). */
export const FOCUS_KEY = "ctrl+f";
/**
 * A key release as the Kitty keyboard protocol reports it (Ghostty, Kitty, Herdr): `CSI code;mods:3 u`,
 * sometimes with the typed text after it. Pi's `matchesKey` reads a release as the key itself, so without
 * this every press would be undone by its own release and nothing would ever stay open.
 */
const KEY_RELEASE = /^\x1b\[[0-9;]*:3(?:;[0-9:;]*)?[A-Za-z~]$/;
export const isKeyRelease = (data: string): boolean => KEY_RELEASE.test(data);
/** A second key for "open everything": ctrl+o belongs to some terminals and panes. */
export const EXPAND_KEY = "alt+o";

/**
 * Keys the chat takes while it is on screen, by Pi's ids with their default keys as the fallback:
 * the fullscreen transcript's scroll keys, and Pi's own "expand thinking / tool output" toggles.
 */
const KEYS: readonly [string, string, (v: ChatView) => void][] = [
  ["tui.altScreen.pageUp", "pageUp", (v) => v.pageUp()],
  ["tui.altScreen.pageDown", "pageDown", (v) => v.pageDown()],
  ["tui.altScreen.top", "ctrl+home", (v) => v.top()],
  ["tui.altScreen.bottom", "ctrl+end", (v) => v.bottom()],
  ["app.thinking.toggle", "ctrl+t", (v) => v.toggleAllThinking()],
  ["app.tools.expand", "ctrl+o", (v) => v.toggleAllTools()],
];

interface Session {
  ctx: ContextLike;
  tui?: TuiLike;
  view?: ChatView;
  done?: (result: undefined) => void;
  unsubscribe?: () => void;
  /** Rows from the last measure; 0 hides the overlay. */
  height: number;
  /** Gentle's header rows, status bar rows and rail columns from the last measure (see gentle-insets.ts). */
  insets: Insets;
  /** Pi's transcript viewport from its last fullscreen frame, when known: the chat covers exactly it. */
  box?: ScreenRect;
  /** The terminal size a stale layout frame was last re-requested for (see `measure`). */
  retriedSize?: string;
  /** Pi's transcript `scrollTop` when last seen, to follow its scrolling (see `followPiScroll`). */
  piScrollTop?: number;
  /** Whether Pi's transcript followed its end when last seen: only a change to following moves the chat. */
  piFollowing?: boolean;
  /** Pi's transcript images switched off while Chat is open (see pi-images.ts). */
  images?: ImageHandle;
  /** Items of the branch, kept between rebuilds: a live rebuild folds in only the new entries. */
  builder: ItemsBuilder;
  /** The open image modal, if any: at most one. */
  modal?: { done?: (result: undefined) => void; closed: boolean };
}

export interface ChatToggle {
  isOpen(): boolean;
  toggle(ctx: ContextLike): void;
  close(): void;
  /** Reload the items from the active branch and redraw. */
  refresh(): void;
  /** `/chat focus` / `/chat full`: pick the view, remember it, and open the chat when it is closed. */
  setView(view: ChatViewMode, ctx: ContextLike): void;
}

export function createChatToggle(deps: ControllerDeps): ChatToggle {
  let session: Session | undefined;
  // The remembered view; anything unreadable or unknown is full.
  let mode: ChatViewMode = "full";
  try {
    if (deps.viewStore?.read() === "focus") mode = "focus";
  } catch {
    mode = "full";
  }

  /** Use `view` now and from now on; a store that cannot write only loses the memory of it. */
  const choose = (view: ChatViewMode) => {
    mode = view;
    try {
      deps.viewStore?.write(view);
    } catch {
      // Not remembered; the switch itself still happens.
    }
    const s = session;
    if (s?.view === undefined) return;
    s.view.setFocus(view === "focus");
    s.tui?.requestRender();
  };

  const itemsOf = (s: Session) => {
    const branch = s.ctx.sessionManager.getBranch() as readonly SessionEntryLike[];
    return s.builder.build(branch, deps.liveOptions?.(branch));
  };

  /** Rows the chat may take right now and Gentle's chrome around it, or undefined when the layout is not Pi's. */
  const measure = (s: Session): { height: number; insets: Insets; box?: ScreenRect } | undefined => {
    const tui = s.tui;
    if (tui === undefined || (tui.mode !== "regular" && tui.mode !== "fullscreen")) return undefined;
    const { rows, columns } = tui.terminal;
    // Fullscreen: Pi's own last frame says exactly where its transcript is; Gentle's chrome is outside it.
    if (tui.mode === "fullscreen") {
      const box = viewportRect(tui.currentLayout, columns, rows);
      if (box !== undefined) return { height: box.height, insets: NO_INSETS, box };
      // No usable frame (stale after a resize, or none yet): use the fallback now and ask Pi for one more frame,
      // whose layout has the new size. Once per size, so this never loops.
      const size = `${columns}x${rows}`;
      if (tui.currentLayout !== undefined && s.retriedSize !== size) {
        s.retriedSize = size;
        queueMicrotask(() => s.tui?.requestRender());
      }
    }
    const insets = gentleInsets(tui.terminal, columns, tui.mode);
    // With Gentle's rail painting, the bottom region lives in the editor column and wraps at its width.
    const width = columns - insets.right;
    const bottomRows = measureBottom(tui.children, width);
    if (bottomRows === undefined) return undefined;
    // Regular mode: only a transcript shorter than the screen matters, so it is counted up to the screen's height.
    const docRows = tui.mode === "regular" ? countRows(tui.children[0]!, width, rows, deps.isContainer) : 0;
    const height = chatHeight({ mode: tui.mode, termRows: rows - insets.top - insets.bottom, docRows, bottomRows });
    return { height, insets };
  };

  /**
   * In fullscreen Pi keeps PgUp/PgDn and ctrl+home/end for its own transcript: they reach only a focused
   * component, and the chat never takes focus. So the chat follows that transcript, hidden under it:
   * the lines Pi scrolled move the chat as many, its top is the chat's top, and following the end again
   * follows the chat's end. The wheel stays the chat's own.
   *
   * While Pi follows its end, new output moves its viewport too; that is not the reader scrolling, so
   * it must not move the chat (wheeled up in Chat during a working turn, the reader stays put).
   * Only Pi starting to follow again (ctrl+end) sends the chat to its end, and only Pi's moves while
   * it is not following (PgUp/PgDn, ctrl+home) scroll the chat.
   */
  const followPiScroll = (s: Session) => {
    const top = s.tui?.viewportTop ?? s.tui?.scrollTop;
    if (typeof top !== "number" || s.view === undefined) return;
    const following = s.tui?.isFollowingOutput === true;
    const was = s.piFollowing;
    const last = s.piScrollTop;
    s.piScrollTop = top;
    s.piFollowing = following;
    if (last === undefined) return;
    if (following) {
      if (was === false) s.view.bottom();
      return;
    }
    if (last === top) return;
    if (top === 0) s.view.top();
    else s.view.scrollBy(top - last);
  };

  const remeasure = (s: Session): number => {
    const m = measure(s);
    s.height = m?.height ?? 0;
    s.insets = m?.insets ?? NO_INSETS;
    s.box = m?.box;
    if (s.view !== undefined) s.view.targetHeight = s.height;
    followPiScroll(s);
    return s.height;
  };

  /** Close the image modal, if one is open: the chat's images come back. */
  const closeModal = (s: Session) => {
    const m = s.modal;
    if (m === undefined) return;
    s.modal = undefined;
    m.closed = true;
    if (s.view !== undefined) s.view.modalClose = undefined;
    m.done?.(undefined);
    s.tui?.requestRender();
  };

  /** Open `image` large in a focused overlay over the chat (S24). One at a time. */
  const openModal = (s: Session, image: ImageData, modalDeps: ImageModalDeps) => {
    if (s.modal !== undefined || session !== s || s.view === undefined) return;
    const m: NonNullable<Session["modal"]> = { closed: false };
    s.modal = m;
    s.view.modalClose = () => closeModal(s);
    s.tui?.requestRender();
    const size = () => {
      const t = s.tui?.terminal;
      return { width: Math.max(1, (t?.columns ?? 0) - 2 * MODAL_MARGIN), height: Math.max(1, (t?.rows ?? 0) - 2 * MODAL_MARGIN) };
    };
    const shown = s.ctx.ui.custom(
      (_tui, _theme, _keybindings, done) => {
        m.done = done;
        if (m.closed) queueMicrotask(() => done(undefined));
        return new ImageModal(image, modalDeps, {
          matchesKey: deps.matchesKey,
          height: () => size().height,
          close: (viaMouse) => {
            // Its press closed it: that release and click land on the chat next, and are not the chat's.
            if (viaMouse && s.modal === m) s.view?.swallowClick();
            if (s.modal === m) closeModal(s);
          },
        });
      },
      {
        overlay: true,
        overlayOptions: () => ({
          anchor: "center",
          get width() {
            return size().width;
          },
          get maxHeight() {
            return size().height;
          },
          margin: 0,
          visible: () => s.modal === m,
        }),
        // Focused: it takes the keyboard until it closes, then Pi gives focus back.
        onHandle: () => {},
      },
    );
    void shown.finally(() => {
      if (s.modal === m) closeModal(s);
    });
  };

  const release = (s: Session) => {
    closeModal(s);
    s.unsubscribe?.();
    s.unsubscribe = undefined;
    if (s.images !== undefined) {
      s.images.restore();
      s.images = undefined;
      s.tui?.requestRender();
    }
    if (session !== s) return;
    session = undefined;
    deps.onClose?.();
  };

  const close = () => {
    const s = session;
    if (s === undefined) return;
    release(s);
    s.done?.(undefined);
  };

  const onKey = (s: Session, keybindings: KeybindingsLike) => (data: string) => {
    // Only while the chat is on screen: hidden, the keys belong to Pi again.
    if (session !== s || s.view === undefined || s.height <= 0) return undefined;
    // A release is the press's echo: take it (so Pi does not act on it either) and do nothing.
    const released = isKeyRelease(data);
    const act = (run: () => void) => {
      if (!released) run();
      return { consume: true };
    };
    // An image modal is open: its close keys close it (alt+c never reaches Pi's toggle); the rest is its own.
    if (s.modal !== undefined) {
      if (["escape", "alt+c", "q"].some((key) => deps.matchesKey(data, key))) {
        return act(() => closeModal(s));
      }
      return undefined;
    }
    // Escape drops a chat selection; with none, it is Pi's (and Gentle's) as always.
    if (s.view.hasSelection() && (keybindings.matches?.(data, "tui.select.cancel") === true || deps.matchesKey(data, "escape"))) {
      return act(() => {
        s.view!.clearSelection();
        s.tui?.requestRender();
      });
    }
    if (deps.matchesKey(data, EXPAND_KEY)) {
      return act(() => {
        s.view!.toggleAllTools();
        s.tui?.requestRender();
      });
    }
    if (deps.matchesKey(data, FOCUS_KEY)) {
      return act(() => choose(mode === "focus" ? "full" : "focus"));
    }
    for (const [id, key, run] of KEYS) {
      if (keybindings.matches?.(data, id) === true || deps.matchesKey(data, key)) {
        return act(() => {
          run(s.view!);
          s.tui?.requestRender();
        });
      }
    }
    return undefined;
  };

  const open = (ctx: ContextLike) => {
    if (ctx.mode !== "tui") {
      ctx.ui.notify(NEEDS_TUI, "warning");
      return;
    }
    const s: Session = { ctx, height: 0, insets: NO_INSETS, builder: createItemsBuilder() };
    session = s;
    const shown = ctx.ui.custom(
      (tui, theme, keybindings, done) => {
        s.tui = tui;
        s.done = done;
        const view = deps.createView(theme, () => gentleCardStyle(tui.terminal));
        s.view = view;
        view.setFocus(mode === "focus");
        // A click on a drawn image opens it large; no modal deps (no Kitty renderer) leaves it a no-op.
        const modalDeps = deps.imageModal?.(theme);
        if (modalDeps !== undefined) view.onImage = (image) => openModal(s, image, modalDeps);
        // A drag over chat text copies it as Pi copies its own selection (copy-on-select, on by default).
        view.onCopy = (text, lines) => {
          if (typeof tui.getCopyOnSelect === "function" && tui.getCopyOnSelect.call(tui) === false) return;
          void copyToClipboard(text, tui, deps.nativeClipboard?.()).then((path) => {
            // Pi's own path already said "Copied!"; the others say it here.
            if (path === "native" || path === "osc52") ctx.ui.notify(`Copied ${lines} line${lines === 1 ? "" : "s"}`, "info");
          });
        };
        view.setItems(itemsOf(s));
        if (measure(s) === undefined) {
          // Fail closed: say so, draw nothing, and leave Terminal as it was.
          ctx.ui.notify(UNAVAILABLE, "error");
          queueMicrotask(() => {
            if (session === s) close();
            else done(undefined);
          });
          return view;
        }
        remeasure(s);
        // Terminal images would show through the chat: Pi's cards stop drawing them until it closes.
        s.images = hideImages(tui.children[0]);
        if (s.images.count > 0) tui.requestRender();
        s.unsubscribe = ctx.ui.onTerminalInput(onKey(s, keybindings));
        return view;
      },
      {
        overlay: true,
        // Pi calls this ONCE, when the overlay is shown, and keeps the object (interactive-mode.js resolveOptions).
        // pi-tui reads its fields on every frame, after `visible()` has re-measured, so the size and place are
        // getters: a resize (zooming the terminal) moves the chat with the bottom region and Gentle's chrome.
        overlayOptions: () => {
          remeasure(s);
          return {
            anchor: "top-left",
            // Below Gentle's header and left of its Status rail, like the transcript it covers.
            get row() {
              return s.box?.y ?? s.insets.top;
            },
            get col() {
              return s.box?.x ?? 0;
            },
            get width() {
              if (s.box !== undefined) return s.box.width;
              return s.insets.right > 0 ? (s.tui?.terminal.columns ?? 0) - s.insets.right : "100%";
            },
            get maxHeight() {
              return Math.max(1, s.height);
            },
            margin: 0,
            // Keyboard focus stays in Gentle's editor, so typing (local or from a remote client) still lands there.
            nonCapturing: true,
            visible: () => session === s && remeasure(s) > 0,
          };
        },
        onHandle: (handle) => {
          if (handle.isFocused?.() === true) handle.unfocus?.();
        },
      },
    );
    void shown.finally(() => release(s));
  };

  return {
    isOpen: () => session !== undefined,
    toggle: (ctx) => (session === undefined ? open(ctx) : close()),
    close,
    setView: (view, ctx) => {
      choose(view);
      if (session === undefined) open(ctx);
    },
    refresh: () => {
      const s = session;
      if (s?.view === undefined) return;
      s.images?.sweep();
      s.view.setItems(itemsOf(s));
      s.tui?.requestRender();
    },
  };
}
