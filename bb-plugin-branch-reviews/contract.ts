import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const name = z.string().min(1).max(1024);
const remote = z.object({ name, label: z.string(), provider: z.enum(["gitlab", "github"]) });
const branch = z.object({ name, local: z.boolean(), published: z.boolean() });
const review = z.object({
  key: name, id: z.number().int().positive(), title: z.string(), url: z.string(),
  status: z.string(), checks: z.array(z.string()), base: z.string(), updatedAt: z.string(),
});
const job = z.object({
  id: z.number(), name: z.string(), status: z.string(), url: z.string(),
  duration: z.number().nullable(), date: z.string().nullable(),
});
const discussion = z.object({
  id: z.string(), location: z.string().nullable(), resolved: z.boolean().nullable(),
  messages: z.array(z.object({ id: z.string(), author: z.string(), body: z.string(), date: z.string(), url: z.string() })),
});
const contextInput = z.object({ remote: name.optional() });
const detailsInput = contextInput.extend({ branch: name, reviewKey: name.optional() });
const mergeInput = contextInput.extend({ branch: name, reviewKey: name });
const contextOutput = z.object({
  current: z.string().nullable(), remote: remote, remotes: z.array(remote), branches: z.array(branch),
});
const detailsOutput = z.object({
  reviews: z.array(review), selectedKey: z.string().nullable(), base: z.string(), behind: z.number().nullable(),
  unpublished: z.number().nullable(), publishedSha: z.string().nullable(), local: z.boolean(),
  runs: z.array(job.extend({ jobs: z.array(job) })), discussions: z.array(discussion),
  updatedAt: z.number(),
});
const mergeOutput = z.object({ merged: z.boolean(), message: z.string() });
const serverTarget = { environmentId: name };
const hostTarget = { cwd: z.string().min(1), gitlabOnly: z.boolean() };

export const rpcContract = defineRpcContract({
  context: { input: contextInput.extend(serverTarget).strict(), output: contextOutput },
  details: { input: detailsInput.extend(serverTarget).strict(), output: detailsOutput },
  merge: { input: mergeInput.extend(serverTarget).strict(), output: mergeOutput },
});
export const hostContract = defineRpcContract({
  context: { input: contextInput.extend(hostTarget).strict(), output: contextOutput, experimental_retryable: true },
  details: { input: detailsInput.extend(hostTarget).strict(), output: detailsOutput, experimental_retryable: true },
  merge: { input: mergeInput.extend(hostTarget).strict(), output: mergeOutput },
});

export type Branch = z.infer<typeof branch>;
export type Review = z.infer<typeof review>;
export type Job = z.infer<typeof job>;
export type Discussion = z.infer<typeof discussion>;
export type Details = z.infer<typeof detailsOutput>;
export type Repository = z.infer<typeof contextOutput>;
export type MergeResult = z.infer<typeof mergeOutput>;
