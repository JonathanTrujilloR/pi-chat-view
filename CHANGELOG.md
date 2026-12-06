# Changelog

## [0.1.2] - 2026-12-05

### Fixed

- Keys did nothing but flicker on terminals with the Kitty keyboard protocol (Ghostty, Kitty): the key's
  release event reads as the key itself, so every press was undone by its own release. Releases are now
  swallowed, and one press is one toggle.

### Changed

- `ctrl+o` in the chat opens or closes everything folded at once: runs of steps, cards and long notices
  (thinking stays on `ctrl+t`; a card's full output still opens with a click).
- `alt+o` does the same as `ctrl+o`, for terminals and panes that keep `ctrl+o` for themselves.

## [0.1.1] - 2026-12-05

### Added

- An image file path in your message (like a pasted `/tmp/pi-clipboard-….png`) shows as the image, and
  enlarges on click; a line that held only the path leaves the text.

### Fixed

- Focus view (`ctrl+f`) hid the agent's first reply to your message when it went on working right after (for
  example "You're right, it's Folio. Let me check how to install Strata:"). It now always shows, after a dim
  `· N steps ·` mark for the steps before it.

## [0.1.0] - 2026-12-04

First release on npm and in the Pi package gallery.

- Chat view toggled with `alt+c` or `/chat`: your messages in a box, replies whole, thinking folded with a
  preview, runs of tool steps folded into one line with their duration, review steps and memory writes on
  their own line (3+ review steps in a row folded into one `🌹 review` row), cards with command, diff and output.
- Live updates while the agent works; scrolling up is never interrupted by new output.
- Text selection and copy limited to the chat; images drawn on Kitty-protocol terminals.
- Gentle Shell aware: keeps its header, Status rail and input box clear, and draws its tools and notices
  with Gentle's own glyphs.
- Follows Gentle's card style (neon or float) for open cards, notices and questions, and keeps every row of
  Gentle's header and its status bar clear.
- Click an image drawn in the chat to see it enlarged in a modal; `Esc`, `alt+c`, `q` or a click closes it
  (Kitty-protocol terminals).
- Focus view: `ctrl+f` (or `/chat focus` / `/chat full`) shows only the conversation: per message of yours
  your message and every answer the agent closed with, each after a dim `· N steps · 4m ·` mark; the notes it
  wrote before more tool calls are hidden. The choice is remembered.
- Works with Pi 1.6 (read-only render output) and Gentle Shell 4.8.
