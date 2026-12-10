import type { BbPluginApi } from "@get-bb/plugin-sdk";

export default function worktreeBadgesPlugin(bb: BbPluginApi) {
  bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Show worktree and branch badges on thread rows",
      default: true,
    },
  });
}
