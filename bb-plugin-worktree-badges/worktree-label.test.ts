import { describe, expect, it } from "vitest";
import { resolveWorktreeBadge } from "./worktree-label";

describe("resolveWorktreeBadge", () => {
  it("returns null when environment is missing", () => {
    expect(resolveWorktreeBadge(null)).toBeNull();
    expect(resolveWorktreeBadge(undefined)).toBeNull();
  });

  it("prefers environment name over branch and includes branch in tooltip when different", () => {
    const info = resolveWorktreeBadge({
      id: "env_1",
      name: "142-Конвой-лестница",
      branchName: "fix/escort-stairs-142",
      path: "C:\\Users\\maxim\\orca\\workspaces\\interpol-escape\\В3-Карцер-план",
      isWorktree: true,
      providerId: "git-worktree",
    });
    expect(info).toEqual({
      label: "142-Конвой-лестница",
      tooltip: "Worktree · 142-Конвой-лестница · branch: fix/escort-stairs-142",
      isWorktree: true,
    });
  });

  it("uses branchName for main checkout when name is null", () => {
    const info = resolveWorktreeBadge({
      id: "env_2",
      name: null,
      branchName: "master",
      path: "D:\\work\\100up\\carbox-ui-kit",
      isWorktree: false,
      providerId: "project-checkout",
    });
    expect(info).toEqual({
      label: "master",
      tooltip: "Main checkout · master",
      isWorktree: false,
    });
  });

  it("falls back to folder basename for non-git folders", () => {
    const info = resolveWorktreeBadge({
      id: "env_3",
      name: null,
      branchName: null,
      path: "D:\\grehbgjkuerger\\REACT\\pet\\otlik_bot",
      isWorktree: false,
      providerId: "project-checkout",
    });
    expect(info).toEqual({
      label: "otlik_bot",
      tooltip: "Main checkout · otlik_bot",
      isWorktree: false,
    });
  });
});
