---
name: sidebar-usage
description: "Configure or troubleshoot the Sidebar Usage BB plugin that displays compact provider usage bars above the sidebar footer."
---

# Sidebar Usage

The `sidebar-usage` plugin renders a compact, always-visible provider usage widget above the BB sidebar footer.

## Settings
- `enabled` (boolean, default `true`): show or hide the sidebar usage block.
- `refreshIntervalMinutes` (number, 1–60, default `5`): background auto-refresh interval.
- `refreshOnTurnIdle` (boolean, default `true`): refresh usage after an agent turn finishes (`thread.idle`, debounced).
- `warningThreshold` (number, 50–99, default `85`): percent threshold for showing the secondary-window warning dot.
- `claudeProxyUrl` (string, default `"auto"`): proxy URL for Claude OAuth usage fallback when `provider-claude-code` cannot reach Anthropic directly (`"auto"` reads `~/.claude-vps/launcher.cjs` or `HTTPS_PROXY`).

## RPC
- `getSnapshot` (`{ refresh?: boolean }`) — returns cached or freshly fetched `provider-usage.v1` snapshot across all discovered provider plugins.
- `refreshResource` (`{ pluginId, resourceId }`) — refreshes one provider resource and updates the shared snapshot.
