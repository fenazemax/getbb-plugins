# bb-plugin-thread-todos

Per-thread task checklist plugin for [getbb](https://getbb.app). Renders a native collapsible card (`experimental_CollapsibleStackCard`) directly above the thread's composer, keeping multi-step progress out of chat messages.

## Features

- **Per-thread storage:** each thread has its own independent checklist in `bb.storage.kv` (`todos:<threadId>`).
- **Native composer card:** displays `Tasks X/Y` (and the active step title) in a collapsible card above the composer, with a `Spinner` indicator for `in_progress` items, interactive checkboxes, and a dismiss (`×`) action to clear.
- **Realtime sync:** changes from `bb thread-todos` CLI commands update the open thread UI immediately.
- **Bundled agent skill:** `skills/thread-todos/SKILL.md` instructs agents to track steps with `bb thread-todos`.

## CLI Usage

Inside a BB thread (or passing `--thread <id>`):

```bash
# Replace the whole checklist in one call (PowerShell & bash friendly)
bb thread-todos set "done:Inspect repo" "in_progress:Update README" "pending:Push changes"

# Or pass a JSON array
bb thread-todos set '[{"title":"Inspect repo","status":"done"},{"title":"Update README","status":"in_progress"}]'

# Add, update, list, or clear
bb thread-todos add "Verify build" --status pending
bb thread-todos update 2 done
bb thread-todos list
bb thread-todos clear
```

Supported statuses: `pending`, `in_progress`, `done`, `skipped`, `failed`.

## Install

```bash
cd bb-plugin-thread-todos
npm install
bb plugin build
bb plugin install .
```
