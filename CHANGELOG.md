# Changelog

## [0.1.0] - 2026-11-27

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
  one dim `· N steps · 4m ·` mark for the whole turn and only the agent's final reply (progress notes hidden);
  the choice is remembered.
- Works with Pi 1.6 (read-only render output) and Gentle Shell 4.8.
