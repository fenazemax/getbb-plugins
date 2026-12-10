---
name: dock-terminal
description: Use the Dock Terminal BB plugin to open interactive Bash or PowerShell sessions inside BB.
---

Use the Terminal header action or the plugin command Toggle dock terminal. Opening restores the selected live session or the latest available live session; when none is available, the configured default shell starts automatically without Plus. The bottom dock reserves its initial height and overlays further growth. Plus creates an additional independent session in the environment directory; the selector chooses Bash or PowerShell. Move to the right panel and Return to bottom preserve the same PTY.

Plugin settings enabled and defaultShell control launching. Hiding, closing a plugin tab, disabling or reloading does not terminate commands. The trash button explicitly terminates the selected session. This plugin adds no CLI commands or agent tools. Windows Git Bash and Windows PowerShell are required. If the default shortcut conflicts, bind the plugin command in BB Keyboard settings.
