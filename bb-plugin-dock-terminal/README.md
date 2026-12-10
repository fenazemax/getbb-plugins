# Dock Terminal

An interactive terminal inside BB, with independent Bash and PowerShell sessions per environment.

## Use

Press **Terminal** in the thread header or **Ctrl + backquote** to toggle the dock. Opening returns to the selected live session, or the latest live session if the selected one ended. When no live session is available, the configured default shell starts automatically; no **+** click is required. Choose Bash or PowerShell and press **+** for an additional session.

Opening the dock reserves 280 pixels below the chat. Drag its upper edge to resize it; the reservation stays fixed, so further growth covers the chat. The resize handle also supports Up/Down arrow keys. Hiding restores the chat layout and keeps commands running.

The right-panel button moves the selected session into a BB panel tab. **Return to bottom** moves it back without restarting commands. Closing a view never closes the PTY. The trash button explicitly terminates the selected session, including running commands.

Settings → Plugins → Dock Terminal:

- **Enable dock terminal**: hides the launcher/dock and prevents new sessions when disabled. Existing processes remain alive.
- **Default shell**: Bash (initial default) or PowerShell, applied to newly opened docks/sessions.

Disabling or reloading the plugin preserves its session IDs in BB storage. Open the dock again to reconnect. BB itself owns PTY lifetime; closing the BB host/daemon or deleting the environment can end sessions. At most 24 live sessions are allowed per environment. Completed entries are trimmed when history reaches this limit so they cannot prevent automatic startup.

## Install and develop

Requires BB 0.51+, SDK 0.6.216+, Windows, Git Bash at `C:/Program Files/Git/bin/bash.exe`, and Windows PowerShell on PATH. The terminal starts in the current environment directory. Bash is interactive without a login shell, preserving that directory.
```sh
npm install
npm run typecheck
npm test
bb plugin build
bb plugin install .
bb plugin dev
```

For a narrow live check inside a BB thread, run `npm run test:live`. It uses the installed Chrome, checks only plugin controls, creates disposable Bash/PowerShell sessions, and writes a cropped terminal screenshot to thread storage. Set `BB_CHROME_PATH` if Chrome is installed elsewhere. The check needs BB's thread/server environment variables.

Run `node scripts/latency-check.mjs` in the same environment to measure output delivery latency and startup geometry on a disposable Bash session. It reports timings and numeric geometry only. Output responses are written to xterm in batches, pending input is coalesced in order, and the initial PTY size is measured before startup. Terminal redraws and internal scrolling do not trigger the dock's host-layout measurements.

Run `node scripts/startup-check.mjs` to check automatic default-shell startup and live-session restoration without clicking **+**. It simulates completed history only in its own browser responses, leaves existing PTYs untouched, and terminates only sessions it creates.

Dependencies are pinned in package.json. Generated bundles and local package locks are not committed. BB builds from source on path or Git installation.

The command appears in BB's command palette and can be rebound in Keyboard settings. If another BB command already owns Ctrl + backquote, BB leaves this plugin's conflicting default unbound; assign the shortcut to **Dock Terminal: Toggle dock terminal**.

## Implementation constraints

Uses BB's public terminal API and xterm.js following the active bb palette. Top/editor tabs are unavailable through the public SDK, so detached views use the right panel. No private BB imports.

BB has no bottom-dock layout slot. A cleanup-safe content script reserves space on the thread window identified from a per-pane header anchor. This small DOM adapter targets BB 0.51's `data-thread-window` and `data-split-pane-id` attributes and needs live verification after BB layout updates. All styles, observers and listeners are removed on disposal.

The terminal follows the active bb palette (background, text, cursor, selection,
16 ANSI colors and `--font-terminal`) live, preserving the running session.
Themes can set `--terminal-selection-background` to override the `--muted` selection.
