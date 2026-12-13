---
name: thread-todos
description: Maintain the current BB thread's native checklist card above the composer using `bb thread-todos`. Use for multi-step tasks instead of duplicating checklists in chat messages.
---

# Thread Todos

Use `bb thread-todos` to publish and update the current thread's task checklist in BB's native collapsible card above the composer. Do not duplicate the checklist in chat text.

## Commands

- Replace the full list in one call (recommended, works cleanly in PowerShell & bash):
  `bb thread-todos set "done:Step 1" "in_progress:Step 2" "pending:Step 3"`
  (Also accepts a JSON array when properly quoted.)
- Update a single item by 1-based index or id:
  `bb thread-todos update 2 done`
- List current items:
  `bb thread-todos list`
- Clear the checklist:
  `bb thread-todos clear`

Valid statuses: `pending`, `in_progress`, `done`, `skipped`, `failed`.

## Rules

- Keep titles short and imperative (2-6 words).
- Mark active work `in_progress` and completed steps `done` as you progress.
- When all steps finish, mark every step `done` (or `skipped`/`failed` as appropriate); leave the card visible so the user can review and dismiss it.
