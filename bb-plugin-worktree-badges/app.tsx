import {
  definePluginApp,
  useSettings,
  type ExperimentalThreadRowMetadataProps,
} from "@get-bb/plugin-sdk/app";
import { resolveWorktreeBadge } from "./worktree-label";
import "./app.css";

function WorktreeBadge({ thread }: ExperimentalThreadRowMetadataProps) {
  const settings = useSettings();
  if (settings.values?.enabled === false) return null;

  const badge = resolveWorktreeBadge(thread.environment);
  if (!badge) return null;

  return (
    <span
      className={badge.isWorktree ? "wtb-badge wtb-worktree" : "wtb-badge wtb-main"}
      title={badge.tooltip}
      data-worktree-badge={badge.isWorktree ? "worktree" : "main"}
    >
      {badge.isWorktree ? (
        <svg
          className="wtb-icon"
          viewBox="0 0 24 24"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <line x1="6" y1="3" x2="6" y2="15" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="M18 9a9 9 0 0 1-9 9" />
        </svg>
      ) : (
        <svg
          className="wtb-icon"
          viewBox="0 0 24 24"
          width="11"
          height="11"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        </svg>
      )}
      <span className="wtb-label">{badge.label}</span>
    </span>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadRowMetadata({
    id: "worktree",
    order: 10,
    component: WorktreeBadge,
  });
});
