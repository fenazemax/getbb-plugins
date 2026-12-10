Tell at a glance which Git worktree or branch every thread in your BB sidebar belongs to.

## What you get

- A compact subtitle under each thread title showing the thread's worktree name or current branch.
- Distinct icons for isolated Git worktrees and main project checkouts, plus a hover tooltip showing both the worktree name and branch when they differ.
- Zero extra server requests: reads the live environment metadata BB already keeps on each sidebar thread.

## Requirements

Enable BB's sidebar row metadata display (`bb thread-list prefs set showRowMetadata true`, or Settings → Appearance → Thread list → Show row metadata).
