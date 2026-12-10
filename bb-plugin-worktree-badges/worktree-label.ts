export type ThreadEnvironmentLike = {
  id: string | null;
  name: string | null;
  branchName: string | null;
  path: string | null;
  isWorktree: boolean | null;
  providerId: string | null;
};

export type WorktreeBadgeInfo = {
  label: string;
  tooltip: string;
  isWorktree: boolean;
};

function pathBasename(rawPath: string | null): string | null {
  if (!rawPath) return null;
  const trimmed = rawPath.replace(/[\\/]+$/u, "");
  if (!trimmed) return null;
  const parts = trimmed.split(/[\\/]/u);
  const last = parts[parts.length - 1]?.trim();
  return last || null;
}

export function resolveWorktreeBadge(
  environment: ThreadEnvironmentLike | null | undefined,
): WorktreeBadgeInfo | null {
  if (!environment) return null;

  const isWorktree =
    environment.isWorktree === true || environment.providerId === "git-worktree";

  const envName = environment.name?.trim() || null;
  const branchName = environment.branchName?.trim() || null;
  const folderName = pathBasename(environment.path);

  const label = envName ?? branchName ?? folderName;
  if (!label) return null;

  const kindLabel = isWorktree ? "Worktree" : "Main checkout";
  const details: string[] = [kindLabel, label];
  if (envName && branchName && envName !== branchName) {
    details.push(`branch: ${branchName}`);
  }

  return {
    label,
    tooltip: details.join(" · "),
    isWorktree,
  };
}
