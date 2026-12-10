Open external web links in your system default browser instead of BB's built-in browser panel.

## What you get

- Intercepts left-clicks on external `http://` and `https://` links anywhere in BB and hands them off to the OS default browser.
- Hold `Alt` while clicking any link whenever you intentionally want to open it in BB's built-in browser.
- Leaves internal BB routes, `file://` links, downloads, and in-page anchors untouched.

## How it works

A lightweight frontend listener filters external HTTP(S) anchors and calls a server RPC that validates the URL protocol before invoking the native OS opener (`Start-Process` on Windows, `open` on macOS, `xdg-open` on Linux). No data leaves your machine.
