---
name: example-todos
description: Read and update the Sidebar Usage plugin's example todo list with the `bb sidebar-usage` CLI. Use when the user asks to add, complete, reopen, remove, or review todos, or when the steps of a task should be tracked as todos.
---

# Example todos

The Sidebar Usage plugin keeps one todo list. The Example todos page in the BB sidebar and
the `bb sidebar-usage` command read and write the same list, so a change from either
side shows in the other at once.

## Commands

| Command | Effect |
| --- | --- |
| `bb sidebar-usage list` | Show every todo with its id. `[x]` marks a done todo. |
| `bb sidebar-usage add <title>` | Add a todo. Quote a title that has spaces. |
| `bb sidebar-usage done <todo-id>` | Mark a todo done. |
| `bb sidebar-usage undo <todo-id>` | Mark a todo not done. |
| `bb sidebar-usage remove <todo-id>` | Delete a todo. |

Add `--json` to any command when the output drives code.

## Procedure

1. Run `bb sidebar-usage list` before you change the list. Use the ids it prints;
   never guess an id.
2. Add todos one at a time with a short title that starts with a verb:
   `bb sidebar-usage add "Write the release notes"`.
3. When you finish a todo, mark it done: `bb sidebar-usage done <todo-id>`. Do not
   remove a todo to mark it done.
4. Remove a todo only when the user asks for it or when it duplicates
   another todo.
5. End with a short summary of what you added, completed, or removed.

## Rules

- Change the list only through `bb sidebar-usage`. Do not edit bb.db or the plugin's
  storage directly.
- A non-zero exit with "No todo with id" means the id is stale: run
  `bb sidebar-usage list` again.
