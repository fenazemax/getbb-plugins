import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const docKindSchema = z.enum(["pdf", "markdown"]);
export type DocKind = z.infer<typeof docKindSchema>;

export const docLocatorSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("local"),
    path: z.string().min(1),
  }),
  z.object({
    source: z.literal("workspace"),
    environmentId: z.string().min(1),
    path: z.string().min(1),
  }),
]);
export type DocLocator = z.infer<typeof docLocatorSchema>;

export const workspaceDocItemSchema = z.object({
  path: z.string(),
  name: z.string(),
  kind: docKindSchema,
});
export type WorkspaceDocItem = z.infer<typeof workspaceDocItemSchema>;

export const rpcContract = defineRpcContract({
  pickLocalFiles: {
    input: z.object({}).optional().nullable(),
    output: z.object({
      paths: z.array(z.string()),
      cancelled: z.boolean(),
    }),
  },
  listWorkspaceDocs: {
    input: z.object({
      environmentId: z.string().min(1),
    }),
    output: z.object({
      rootPath: z.string().nullable(),
      files: z.array(workspaceDocItemSchema),
      truncated: z.boolean(),
    }),
  },
  readDoc: {
    input: docLocatorSchema,
    output: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("markdown"),
        displayPath: z.string(),
        name: z.string(),
        content: z.string(),
        mtimeMs: z.number(),
        sizeBytes: z.number(),
        writable: z.boolean(),
      }),
      z.object({
        kind: z.literal("pdf"),
        displayPath: z.string(),
        name: z.string(),
        base64: z.string(),
        mtimeMs: z.number(),
        sizeBytes: z.number(),
      }),
    ]),
  },
  writeMarkdown: {
    input: z.object({
      locator: docLocatorSchema,
      content: z.string(),
    }),
    output: z.object({
      ok: z.literal(true),
      mtimeMs: z.number(),
      sizeBytes: z.number(),
    }),
  },
});
