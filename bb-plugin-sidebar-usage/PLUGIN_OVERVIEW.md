See your AI provider quota limits at a glance without opening a footer popover or leaving your current thread.

## What you get

- Compact, always-visible usage bars mounted directly above the BB sidebar footer, one row per active provider.
- Automatic selection of the shortest quota window (such as 5-hour session limits) with a subtle indicator dot when a longer window (weekly or monthly) crosses your warning threshold.
- Click any provider row to open a popover showing every quota window, exact and relative reset times, plan tier, account email, and a manual refresh button.
- Automatic background refresh on a configurable interval and after agent turns finish.

## How it works

The plugin discovers every BB provider publishing `provider-usage.v1` resources (such as Codex, Claude Code, and OpenCode) and optionally reads local `agy usage --json` quotas when Antigravity CLI is installed. When Claude Code cannot reach Anthropic directly, an optional proxy fallback can be configured in plugin settings.
