import { useMemo } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { z } from "zod";
import { changedFileSchema, type ChangedFile, type DiffTarget } from "./contract";

export type InitialPatch = { path: string; patch: string; truncated: boolean };

const gitFilesOutputSchema = z.object({
  outcome: z.string(),
  files: z.array(changedFileSchema).optional(),
  truncated: z.boolean().optional(),
  shortstat: z.string().optional(),
  mergeBaseRef: z.string().nullable().optional(),
  initialPatches: z
    .array(z.object({ path: z.string(), patch: z.string(), truncated: z.boolean() }))
    .optional(),
  message: z.string().optional(),
});

const gitViewedOutputSchema = z.object({
  files: z.array(z.object({ path: z.string(), revision: z.string() })),
});

const okSchema = z.object({ ok: z.literal(true) });

export type GitFilesResult = {
  outcome: string;
  files: ChangedFile[];
  truncated: boolean;
  shortstat: string;
  mergeBaseRef: string | null;
  initialPatches: Map<string, InitialPatch>;
  message?: string;
};

export function useGitClient() {
  const sdk = useSdk();

  return useMemo(() => {
    const fetchFiles = async (
      environmentId: string,
      target: DiffTarget,
      ignoreWhitespace: boolean,
    ): Promise<GitFilesResult> => {
      const res = await sdk.plugins.callRpc({
        pluginId: "bb--git",
        method: "files",
        input: { environmentId, target, ignoreWhitespace },
        outputSchema: gitFilesOutputSchema,
      });
      const initialPatches = new Map<string, InitialPatch>();
      for (const p of res.initialPatches ?? []) {
        initialPatches.set(p.path, p);
      }
      return {
        outcome: res.outcome,
        files: res.files ?? [],
        truncated: Boolean(res.truncated),
        shortstat: res.shortstat ?? "",
        mergeBaseRef: res.mergeBaseRef ?? null,
        initialPatches,
        message: res.message,
      };
    };

    const fetchViewed = async (environmentId: string, target: DiffTarget): Promise<Map<string, string>> => {
      try {
        const res = await sdk.plugins.callRpc({
          pluginId: "bb--git",
          method: "viewed",
          input: { environmentId, target },
          outputSchema: gitViewedOutputSchema,
        });
        return new Map(res.files.map((item) => [item.path, item.revision]));
      } catch {
        return new Map();
      }
    };

    const setViewed = async (
      environmentId: string,
      target: DiffTarget,
      path: string,
      revision: string,
      viewed: boolean,
    ): Promise<void> => {
      if (viewed) {
        await sdk.plugins.callRpc({
          pluginId: "bb--git",
          method: "markViewed",
          input: { environmentId, target, path, revision },
          outputSchema: okSchema,
        });
      } else {
        await sdk.plugins.callRpc({
          pluginId: "bb--git",
          method: "clearViewed",
          input: { environmentId, target, path },
          outputSchema: okSchema,
        });
      }
    };

    return { fetchFiles, fetchViewed, setViewed };
  }, [sdk]);
}
