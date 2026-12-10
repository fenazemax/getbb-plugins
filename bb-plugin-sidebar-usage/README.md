# Sidebar Usage (`bb-plugin-sidebar-usage`)

Compact, always-visible AI provider usage widget mounted directly above the BB sidebar footer.

## Features
- Aggregates all BB provider usage sources via `provider-usage.v1` (`Codex`, `Claude Code`, `OpenCode`, and any future BB provider) plus local `Antigravity` (`agy usage --json`).
- Shows one compact row per active provider with the shortest limit window (`5h → weekly → monthly` or the only available window).
- Highlights high secondary limits (≥ 85% by default) with a warning/critical dot so long-window limits (e.g. Monthly 98%) are never missed.
- Hides `not_installed` and `signed_out` providers; shows `error` providers as a compact clickable row.
- Click any provider row to open a popover with all usage windows, progress bars, dual reset times (`через 2ч 15м · 19:24`), plan badge, account email, and a manual Refresh button.
- Auto-refreshes on a configurable interval (default 5 min) and after agent turns finish (`thread.idle`).

## Development
```sh
npm run typecheck
npm test
npm run build
bb plugin install .
```
