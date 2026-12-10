# Orca OLED for bb

Pure black UI, editor and terminal palette ported from the installed
`stablyai.orca-oled-theme` plugin, revision
`0031f20cb30b60b2368ce605c7bfbba6911642f6b323aa395793a66de5a47e44`.
The original UI tokens, 20 TextMate rules and all 16 ANSI colors are preserved.
BB-only status colors use the original terminal palette; BB-only surface tokens
use the matching Orca neutral colors. Fonts use Orca's system stacks.

Copy this folder to the directory printed by `bb theme dir`, then run:

```bash
bb theme set orca-oled
```

The palette deliberately stays OLED in both bb light and dark modes.
Both code-theme entries point to the same dark JSON so previews and diffs
keep their black background in either client mode.

Dock Terminal follows these CSS colors and updates without restarting its PTY.
Its optional `--terminal-selection-background` token preserves Orca's exact
`#3a3a3a` selection; other palettes fall back to bb's `--muted`. BB's built-in
terminal uses `--muted` for selection, so its selection is `#0f0f0f`; the native
terminal's background, foreground, cursor and ANSI colors match Orca.

This ports the palette, not Orca's application layout or Monaco's tokenization
engine. Syntax classification can differ between Monaco and bb's Shiki/Pierre.
