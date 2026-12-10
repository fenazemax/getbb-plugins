import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const envTarget = z.object({ environmentId: z.string().min(1) });

export const diffTargetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("uncommitted") }),
  z.object({ type: z.literal("branch_committed"), mergeBaseBranch: z.string().min(1) }),
  z.object({ type: z.literal("all"), mergeBaseBranch: z.string().min(1) }),
  z.object({ type: z.literal("commit"), sha: z.string().regex(/^[0-9a-f]{4,40}$/) }),
]);

export type DiffTarget = z.infer<typeof diffTargetSchema>;

export const changedFileSchema = z.object({
  path: z.string(),
  previousPath: z.string().nullable(),
  changeKind: z.enum(["added", "modified", "deleted", "renamed", "copied", "type_changed"]),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  binary: z.boolean(),
  origin: z.enum(["tracked", "untracked"]),
  loadMode: z.enum(["auto", "on_demand", "too_large"]),
  revision: z.string(),
});

export type ChangedFile = z.infer<typeof changedFileSchema>;

export const porcelainStatusSchema = z.object({
  available: z.boolean(),
  staged: z.record(z.string(), z.string()),
  unstaged: z.record(z.string(), z.string()),
  untracked: z.array(z.string()),
});

export type PorcelainStatus = z.infer<typeof porcelainStatusSchema>;

export const fileEntrySchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "directory"]),
});

export type FileEntry = z.infer<typeof fileEntrySchema>;

export const rpcContract = defineRpcContract({
  workspaceInfo: {
    input: envTarget,
    output: z.object({
      environmentId: z.string(),
      hostId: z.string(),
      rootPath: z.string().nullable(),
      isGitRepo: z.boolean(),
      branchName: z.string().nullable(),
      mergeBaseBranch: z.string().nullable(),
      canRunLocalGit: z.boolean(),
    }),
  },
  listFiles: {
    input: envTarget,
    output: z.object({
      rootPath: z.string(),
      hostId: z.string(),
      entries: z.array(fileEntrySchema),
      truncated: z.boolean(),
    }),
  },
  createFile: {
    input: envTarget.extend({ relativePath: z.string().min(1), content: z.string().optional() }),
    output: z.object({ ok: z.literal(true), path: z.string() }),
  },
  createFolder: {
    input: envTarget.extend({ relativePath: z.string().min(1) }),
    output: z.object({ ok: z.literal(true), path: z.string() }),
  },
  renamePath: {
    input: envTarget.extend({ sourceRelativePath: z.string().min(1), destinationRelativePath: z.string().min(1) }),
    output: z.object({ ok: z.literal(true), path: z.string() }),
  },
  deletePath: {
    input: envTarget.extend({ relativePath: z.string().min(1), recursive: z.boolean().optional() }),
    output: z.object({ ok: z.literal(true) }),
  },
  readFile: {
    input: envTarget.extend({ relativePath: z.string().min(1) }),
    output: z.object({
      path: z.string(),
      content: z.string().nullable(),
      sha256: z.string(),
      sizeBytes: z.number(),
      binary: z.boolean(),
    }),
  },
  writeFile: {
    input: envTarget.extend({
      relativePath: z.string().min(1),
      content: z.string(),
      expectedSha256: z.string().nullable().optional(),
      force: z.boolean().optional(),
    }),
    output: z.discriminatedUnion("outcome", [
      z.object({
        outcome: z.literal("written"),
        sha256: z.string(),
        sizeBytes: z.number(),
      }),
      z.object({
        outcome: z.literal("conflict"),
        currentSha256: z.string().nullable(),
      }),
    ]),
  },
  porcelainStatus: {
    input: envTarget,
    output: porcelainStatusSchema,
  },
  gitStage: {
    input: envTarget.extend({ paths: z.array(z.string().min(1)).min(1).max(200) }),
    output: z.object({ ok: z.literal(true) }),
  },
  gitUnstage: {
    input: envTarget.extend({ paths: z.array(z.string().min(1)).min(1).max(200) }),
    output: z.object({ ok: z.literal(true) }),
  },
  gitDiscard: {
    input: envTarget.extend({ path: z.string().min(1), untracked: z.boolean().optional() }),
    output: z.object({ ok: z.literal(true) }),
  },
  fileDiff: {
    input: envTarget.extend({
      target: diffTargetSchema,
      path: z.string().min(1),
      previousPath: z.string().nullable().optional(),
      mergeBaseRef: z.string().nullable().optional(),
      ignoreWhitespace: z.boolean().optional(),
      origin: z.enum(["tracked", "untracked"]).optional(),
    }),
    output: z.object({
      patch: z.string(),
      truncated: z.boolean(),
      oldContent: z.string().nullable(),
      newContent: z.string().nullable(),
    }),
  },
});
