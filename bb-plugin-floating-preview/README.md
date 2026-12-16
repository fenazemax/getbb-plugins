# bb-plugin-floating-preview

Draggable, resizable floating reader window inside BB with tabs for **PDF** and **Markdown** files — read books and docs alongside chat and code without leaving BB.

## Features

- **Tabbed floating window**: open multiple `.pdf`, `.md`, `.markdown`, and `.mdx` files in one movable, resizable window bounded inside the BB viewport.
- **Pop out from right panel**: adds a **В окно ↗** button on BB's right-side PDF and Markdown previews.
- **Open from anywhere (`+`)**: pick any file from disk via native file dialog, paste any local path, or select docs from the current workspace.
- **Markdown modes & ToC**: switch between **Preview**, **Raw**, and **Edit** (`Ctrl+S` to save), with a collapsible Table of Contents sidebar.
- **Quote to chat (`В чат`)**: sends selected Markdown text (or copied PDF text from clipboard) straight into the active thread composer.
- **Minimize & maximize**: collapse into a corner chip (`—`), maximize (`⤢`), or toggle via sidebar footer button / `Ctrl+Shift+R`. Tabs and window geometry persist in `localStorage`.

## Install

```bash
bb plugin install git:https://github.com/fenazemax/getbb-plugins.git@main --plugin floating-preview
```

## Optional CLI (`open`)

You can open any local `.pdf`, `.md`, `.markdown`, or `.mdx` file in Floating Reader from a shell (or bind it to your OS file association if desired — nothing is registered automatically):

```bash
bb floating-preview open "C:\path\to\file.md"
```
