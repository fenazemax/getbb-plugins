import { execFile } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { rpcContract, type DiffTarget, type PorcelainStatus } from "./contract";

export { rpcContract };

const execFileAsync = promisify(execFile);

export function normalizeRelativePath(raw: string): string {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Invalid relative path.");
  }
  const segments = cleaned.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Path traversal is not allowed.");
  }
  return cleaned;
}

export function resolveWithinRoot(rootPath: string, relativePath: string): string {
  const safe = normalizeRelativePath(relativePath);
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(resolvedRoot, safe);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path escapes workspace root.");
  }
  return resolvedTarget;
}

export function parsePorcelainZ(output: string): Omit<PorcelainStatus, "available"> {
  const staged: Record<string, string> = {};
  const unstaged: Record<string, string> = {};
  const untracked: string[] = [];
  const tokens = output.split("\0");
  let index = 0;
  while (index < tokens.length) {
    const entry = tokens[index];
    index++;
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3).replace(/\\/g, "/");
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      // Next NUL token is the original path in porcelain -z
      index++;
    }
    if (x === "?" && y === "?") {
      untracked.push(filePath);
      continue;
    }
    if (x !== " " && x !== "?") staged[filePath] = x;
    if (y !== " " && y !== "?") unstaged[filePath] = y;
  }
  return { staged, unstaged, untracked };
}

export function extractFilePatch(fullDiff: string, targetPath: string): string {
  if (!fullDiff) return "";
  const normalized = targetPath.replace(/\\/g, "/");
  const sections = fullDiff.split(/(?=^diff --git )/m);
  for (const section of sections) {
    if (!section.startsWith("diff --git ")) continue;
    const firstLineEnd = section.indexOf("\n");
    const header = firstLineEnd === -1 ? section : section.slice(0, firstLineEnd);
    if (
      header.endsWith(` b/${normalized}`) ||
      header.endsWith(` "b/${normalized}"`) ||
      section.includes(`\n+++ b/${normalized}\n`) ||
      section.includes(`\n--- a/${normalized}\n`)
    ) {
      return section;
    }
  }
  return "";
}

export function buildAddedFilePatch(filePath: string, content: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lines = content.length === 0 ? [] : content.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const body = lines.map((line) => `+${line}`).join("\n");
  return [
    `diff --git a/${normalized} b/${normalized}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${normalized}`,
    `@@ -0,0 +1,${lines.length} @@`,
    body,
  ].join("\n");
}

const gitDiffOutputSchema = z.object({
  outcome: z.string(),
  diff: z.string().optional(),
  truncated: z.boolean().optional(),
});

const gitFileSideOutputSchema = z.object({
  outcome: z.string(),
  file: z
    .object({
      path: z.string(),
      content: z.string(),
      contentEncoding: z.enum(["base64", "utf8"]),
      sizeBytes: z.number(),
    })
    .optional(),
});

export default async (bb: BbPluginApi) => {
  bb.settings.define({
    fileOpenMode: {
      type: "select",
      label: "Open files in",
      options: ["modal", "bb-preview"],
      default: "modal",
    },
    autoSave: {
      type: "boolean",
      label: "Auto-save in modal editor",
      default: false,
    },
  });

  const runGit = async (cwd: string, args: string[]): Promise<string> => {
    const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  };

  const getEnvironment = async (environmentId: string) => {
    const env = await bb.sdk.environments.get({ environmentId });
    const config = await bb.sdk.system.config();
    const canRunLocalGit = Boolean(env.path && env.isGitRepo && config.primaryHostId && env.hostId === config.primaryHostId);
    return { env, canRunLocalGit };
  };

  const refreshGit = async (environmentId: string) => {
    try {
      await bb.sdk.plugins.callRpc({
        pluginId: "bb--git",
        method: "refresh",
        input: { environmentId },
        outputSchema: z.object({ ok: z.boolean() }),
      });
    } catch {
      // Ignore if bb--git is disabled
    }
    bb.realtime.publish("workspace-changed", { environmentId });
  };

  type WatcherEntry = {
    watcher: FSWatcher;
    rootPath: string;
    debounceTimer: ReturnType<typeof setTimeout> | null;
    lastTouchedAt: number;
  };

  const watchers = new Map<string, WatcherEntry>();
  const WATCHER_TTL_MS = 15 * 60_000;
  const WATCHER_DEBOUNCE_MS = 350;

  const isNoisyWatchPath = (raw: string | Buffer | null): boolean => {
    if (!raw) return false;
    const norm = String(raw).replace(/\\/g, "/");
    if (
      norm === "node_modules" ||
      norm.startsWith("node_modules/") ||
      norm.includes("/node_modules/") ||
      norm.startsWith("dist/") ||
      norm.includes("/dist/") ||
      norm.startsWith(".next/") ||
      norm.includes("/.next/") ||
      norm.startsWith(".turbo/") ||
      norm.includes("/.turbo/")
    ) {
      return true;
    }
    if (norm === ".git" || norm.startsWith(".git/")) {
      // Keep HEAD / index / refs changes so commits, branches and staging sync immediately.
      return !(
        norm === ".git/HEAD" ||
        norm === ".git/index" ||
        norm.startsWith(".git/refs/")
      );
    }
    return false;
  };

  const scheduleRefresh = (environmentId: string) => {
    const entry = watchers.get(environmentId);
    if (!entry) {
      void refreshGit(environmentId);
      return;
    }
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null;
      void refreshGit(environmentId);
    }, WATCHER_DEBOUNCE_MS);
  };

  const ensureWatcher = (environmentId: string, rootPath: string | null, canWatchLocally: boolean) => {
    if (!canWatchLocally || !rootPath) return;
    const now = Date.now();
    const existing = watchers.get(environmentId);
    if (existing && existing.rootPath === rootPath) {
      existing.lastTouchedAt = now;
      return;
    }
    if (existing) {
      if (existing.debounceTimer) clearTimeout(existing.debounceTimer);
      try {
        existing.watcher.close();
      } catch {
        // Ignore close errors.
      }
      watchers.delete(environmentId);
    }
    try {
      const watcher = watch(rootPath, { recursive: true }, (_eventType, filename) => {
        if (isNoisyWatchPath(filename)) return;
        scheduleRefresh(environmentId);
      });
      watcher.on("error", () => {
        const current = watchers.get(environmentId);
        if (current?.watcher === watcher) {
          if (current.debounceTimer) clearTimeout(current.debounceTimer);
          watchers.delete(environmentId);
        }
      });
      watchers.set(environmentId, {
        watcher,
        rootPath,
        debounceTimer: null,
        lastTouchedAt: now,
      });
    } catch {
      // Recursive fs.watch may be unavailable on some platforms; thread events still sync.
    }
  };

  const watcherPruneInterval = setInterval(() => {
    const cutoff = Date.now() - WATCHER_TTL_MS;
    for (const [envId, entry] of watchers.entries()) {
      if (entry.lastTouchedAt < cutoff) {
        if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
        try {
          entry.watcher.close();
        } catch {
          // Ignore close errors.
        }
        watchers.delete(envId);
      }
    }
  }, 5 * 60_000);

  bb.events.on("experimental_thread.settled", (payload) => {
    const envId = "thread" in payload ? payload.thread.environmentId : null;
    if (envId) {
      scheduleRefresh(envId);
    }
  });

  bb.onDispose(() => {
    clearInterval(watcherPruneInterval);
    for (const entry of watchers.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      try {
        entry.watcher.close();
      } catch {
        // Ignore close errors.
      }
    }
    watchers.clear();
  });

  const readFileSide = async (
    environmentId: string,
    target: DiffTarget,
    filePath: string,
    side: "old" | "new",
    mergeBaseRef?: string | null,
  ): Promise<string | null> => {
    try {
      let query: Record<string, string>;
      if (target.type === "uncommitted") {
        query = { target: "uncommitted", path: filePath, side };
      } else if (target.type === "commit") {
        query = { target: "commit", sha: target.sha, path: filePath, side };
      } else if (mergeBaseRef) {
        query = { target: target.type, mergeBaseRef, path: filePath, side };
      } else {
        return null;
      }
      const res = await bb.sdk.plugins.callRpc({
        pluginId: "bb--git",
        method: "fileSide",
        input: { environmentId, query },
        outputSchema: gitFileSideOutputSchema,
      });
      if (res.outcome === "available" && res.file && res.file.contentEncoding === "utf8") {
        return res.file.content;
      }
    } catch {
      // Context expansion is optional; fall back to patch-only diff
    }
    return null;
  };

  bb.rpc.register(rpcContract, {
    workspaceInfo: async ({ environmentId }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      ensureWatcher(env.id, env.path, canRunLocalGit);
      return {
        environmentId: env.id,
        hostId: env.hostId,
        rootPath: env.path,
        isGitRepo: env.isGitRepo,
        branchName: env.branchName,
        mergeBaseBranch: env.mergeBaseBranch ?? env.baseBranch ?? env.defaultBranch,
        canRunLocalGit,
      };
    },

    listFiles: async ({ environmentId }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const listed = await bb.sdk.files.listPaths({
        hostId: env.hostId,
        path: env.path,
        includeFiles: true,
        includeDirectories: true,
        includeHidden: true,
        limit: 1000,
      });
      return {
        rootPath: env.path,
        hostId: env.hostId,
        entries: listed.paths.map((entry) => ({
          path: entry.path.replace(/\\/g, "/"),
          kind: entry.kind,
        })),
        truncated: listed.truncated,
      };
    },

    createFile: async ({ environmentId, relativePath, content }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(relativePath);
      const targetPath = resolveWithinRoot(env.path, safe);
      const parentDir = path.dirname(targetPath);
      if (parentDir !== path.resolve(env.path)) {
        await bb.sdk.files.mkdir({ hostId: env.hostId, path: parentDir, rootPath: env.path, recursive: true });
      }
      await bb.sdk.files.write({
        hostId: env.hostId,
        path: targetPath,
        rootPath: env.path,
        content: content ?? "",
        expectedSha256: null,
      });
      await refreshGit(environmentId);
      return { ok: true as const, path: safe };
    },

    createFolder: async ({ environmentId, relativePath }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(relativePath);
      const targetPath = resolveWithinRoot(env.path, safe);
      await bb.sdk.files.mkdir({ hostId: env.hostId, path: targetPath, rootPath: env.path, recursive: true });
      bb.realtime.publish("workspace-changed", { environmentId });
      return { ok: true as const, path: safe };
    },

    renamePath: async ({ environmentId, sourceRelativePath, destinationRelativePath }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safeSrc = normalizeRelativePath(sourceRelativePath);
      const safeDst = normalizeRelativePath(destinationRelativePath);
      const srcPath = resolveWithinRoot(env.path, safeSrc);
      const dstPath = resolveWithinRoot(env.path, safeDst);
      const dstParent = path.dirname(dstPath);
      if (dstParent !== path.resolve(env.path)) {
        await bb.sdk.files.mkdir({ hostId: env.hostId, path: dstParent, rootPath: env.path, recursive: true });
      }
      await bb.sdk.files.move({
        hostId: env.hostId,
        sourcePath: srcPath,
        destinationPath: dstPath,
        rootPath: env.path,
      });
      await refreshGit(environmentId);
      return { ok: true as const, path: safeDst };
    },

    deletePath: async ({ environmentId, relativePath, recursive }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(relativePath);
      const targetPath = resolveWithinRoot(env.path, safe);
      await bb.sdk.files.remove({
        hostId: env.hostId,
        path: targetPath,
        rootPath: env.path,
        recursive: recursive ?? true,
      });
      await refreshGit(environmentId);
      return { ok: true as const };
    },

    readFile: async ({ environmentId, relativePath }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(relativePath);
      const targetPath = resolveWithinRoot(env.path, safe);
      const read = await bb.sdk.files.read({
        hostId: env.hostId,
        path: targetPath,
        rootPath: env.path,
      });
      const binary = read.contentEncoding !== "utf8";
      return {
        path: safe,
        content: binary ? null : read.content,
        sha256: read.sha256,
        sizeBytes: read.sizeBytes,
        binary,
      };
    },

    writeFile: async ({ environmentId, relativePath, content, expectedSha256, force }) => {
      const { env } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(relativePath);
      const targetPath = resolveWithinRoot(env.path, safe);
      const saved = await bb.sdk.files.write({
        hostId: env.hostId,
        path: targetPath,
        rootPath: env.path,
        content,
        ...(force || expectedSha256 === undefined ? {} : { expectedSha256 }),
      });
      if (saved.outcome === "conflict") {
        return {
          outcome: "conflict" as const,
          currentSha256: saved.currentSha256,
        };
      }
      await refreshGit(environmentId);
      return {
        outcome: "written" as const,
        sha256: saved.sha256,
        sizeBytes: saved.sizeBytes,
      };
    },

    porcelainStatus: async ({ environmentId }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      if (!canRunLocalGit || !env.path) {
        return { available: false, staged: {}, unstaged: {}, untracked: [] };
      }
      try {
        const stdout = await runGit(env.path, ["status", "--porcelain=v1", "-z", "-uall"]);
        return { available: true, ...parsePorcelainZ(stdout) };
      } catch {
        return { available: false, staged: {}, unstaged: {}, untracked: [] };
      }
    },

    gitStage: async ({ environmentId, paths }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      if (!canRunLocalGit || !env.path) throw new Error("Local git actions are not available for this environment.");
      const safePaths = paths.map(normalizeRelativePath);
      await runGit(env.path, ["add", "--", ...safePaths]);
      await refreshGit(environmentId);
      return { ok: true as const };
    },

    gitUnstage: async ({ environmentId, paths }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      if (!canRunLocalGit || !env.path) throw new Error("Local git actions are not available for this environment.");
      const safePaths = paths.map(normalizeRelativePath);
      try {
        await runGit(env.path, ["reset", "HEAD", "--", ...safePaths]);
      } catch {
        await runGit(env.path, ["rm", "--cached", "--", ...safePaths]);
      }
      await refreshGit(environmentId);
      return { ok: true as const };
    },

    gitDiscard: async ({ environmentId, path: filePath, untracked }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      if (!env.path) throw new Error("Environment has no workspace directory.");
      const safe = normalizeRelativePath(filePath);
      if (untracked) {
        const targetPath = resolveWithinRoot(env.path, safe);
        await bb.sdk.files.remove({ hostId: env.hostId, path: targetPath, rootPath: env.path, recursive: true });
      } else {
        if (!canRunLocalGit) throw new Error("Local git actions are not available for this environment.");
        try {
          await runGit(env.path, ["restore", "--staged", "--worktree", "--", safe]);
        } catch {
          await runGit(env.path, ["checkout", "--", safe]);
        }
      }
      await refreshGit(environmentId);
      return { ok: true as const };
    },

    fileDiff: async ({ environmentId, target, path: filePath, previousPath, mergeBaseRef, ignoreWhitespace, origin }) => {
      const { env, canRunLocalGit } = await getEnvironment(environmentId);
      const safePath = normalizeRelativePath(filePath);
      let patch = "";
      let truncated = false;

      // Fast path for local git repos: direct single-file git diff avoids pulling full repo diff
      if (canRunLocalGit && env.path && origin !== "untracked") {
        const wsArgs = ignoreWhitespace ? ["-w"] : [];
        const pathArgs = previousPath ? ["--", normalizeRelativePath(previousPath), safePath] : ["--", safePath];
        try {
          if (target.type === "uncommitted") {
            patch = await runGit(env.path, ["diff", "HEAD", ...wsArgs, ...pathArgs]);
          } else if (target.type === "commit") {
            patch = await runGit(env.path, ["show", "--format=", ...wsArgs, target.sha, ...pathArgs]);
          } else if (target.type === "branch_committed") {
            const base = mergeBaseRef ?? target.mergeBaseBranch;
            patch = await runGit(env.path, ["diff", `${base}...HEAD`, ...wsArgs, ...pathArgs]);
          } else {
            const base = mergeBaseRef ?? target.mergeBaseBranch;
            patch = await runGit(env.path, ["diff", base, ...wsArgs, ...pathArgs]);
          }
        } catch {
          patch = "";
        }
      }

      // Fallback to bb--git diff (works on remote hosts and handles edge cases)
      if (!patch && origin !== "untracked") {
        try {
          const full = await bb.sdk.plugins.callRpc({
            pluginId: "bb--git",
            method: "diff",
            input: { environmentId, target },
            outputSchema: gitDiffOutputSchema,
          });
          if (full.outcome === "available" && full.diff) {
            patch = extractFilePatch(full.diff, safePath);
            truncated = Boolean(full.truncated);
          }
        } catch {
          // Fall through
        }
      }

      const [oldContent, newContent] = await Promise.all([
        origin === "untracked" ? Promise.resolve("") : readFileSide(environmentId, target, previousPath ?? safePath, "old", mergeBaseRef),
        readFileSide(environmentId, target, safePath, "new", mergeBaseRef),
      ]);

      if (!patch && origin === "untracked") {
        let content = newContent;
        if (content === null && env.path) {
          try {
            const read = await bb.sdk.files.read({
              hostId: env.hostId,
              path: resolveWithinRoot(env.path, safePath),
              rootPath: env.path,
            });
            if (read.contentEncoding === "utf8") content = read.content;
          } catch {
            content = null;
          }
        }
        if (content !== null) {
          patch = buildAddedFilePatch(safePath, content);
        }
      }

      return { patch, truncated, oldContent, newContent };
    },
  });
};
