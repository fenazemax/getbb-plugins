import { describe, expect, it, vi } from "vitest";
import type { Api } from "./api";
import { github } from "./github";
import { gitlab } from "./gitlab";
import { is100up, parseRemote, safeLink } from "./remote";

const apiFixture = (data: Record<string, unknown>, graph?: unknown, sent?: unknown) => ({
  get: vi.fn(async (path: string) => {
    if (!(path in data)) throw new Error("Missing fixture: " + path);
    return data[path];
  }),
  pages: vi.fn(async (path: string) => data[path] ?? []),
  graphql: vi.fn(async () => graph),
  send: vi.fn(async () => sent),
});
const date = "2026-01-03T10:00:00Z";
const note = { id: 8, system: false, body: "Комментарий", author: { name: "Reviewer" }, created_at: date };
const reviewUrl = "https://gitlab.example.test/work/demo/-/merge_requests/41";

describe("remote routing", () => {
  it("uses GitLab only for 100up checkouts and rejects unrelated URL schemes", () => {
    expect(is100up("D:\\work\\100up\\repo")).toBe(true);
    expect(is100up("D:\\repositories\\100up-salda")).toBe(true);
    expect(parseRemote("origin", "git@github.com:someone/example.git", true)).toBeNull();
    expect(parseRemote("origin", "https://gitlab.example.test/a/b/demo.git", true)).toMatchObject({ provider: "gitlab", path: "a/b/demo" });
    expect(parseRemote("origin", "ssh://git@ssh.github.com:443/a/b.git", false)).toMatchObject({ provider: "github", host: "github.com" });
    expect(parseRemote("origin", "file:///local/repo", false)).toBeNull();
    expect(safeLink("javascript:alert(0)")).toBe("");
  });
});

describe("GitLab", () => {
  it("reads the selected target, scopes CI to the published SHA and groups inline notes", async () => {
    const project = "projects/work%2Fdemo";
    const mkReview = (iid: number, target_branch: string) => ({
      iid, target_branch, source_project_id: 7, target_project_id: 7, web_url: reviewUrl,
      title: "Work", state: "opened", updated_at: date, sha: "new",
    });
    const pipeline = { id: 3, sha: "new", status: "success", web_url: "https://gitlab.example.test/run/3" };
    const fixtures = apiFixture({
      [project]: { id: 7, default_branch: "main" },
      ["projects/7/merge_requests"]: [mkReview(42, "main"), mkReview(41, "release")],
      "projects/7/merge_requests/41": mkReview(41, "release"),
      "projects/7/merge_requests/41/pipelines": [{ ...pipeline, id: 4, sha: "old" }, pipeline],
      "projects/7/merge_requests/41/discussions": [{
        id: "inline", notes: [{ ...note, resolvable: true, resolved: true, position: { new_path: "file.ts", new_line: 25 } }],
      }],
      "projects/7/repository/branches/release": { commit: { id: "base" } },
      "projects/7/repository/compare": { commits: [{}, {}] },
      "projects/7/pipelines/3": pipeline,
      "projects/7/pipelines/3/jobs": [{ id: 51, stage: "test", name: "unit", status: "success", web_url: "https://gitlab.example.test/job/51", created_at: date }],
    });
    const result = await gitlab(fixtures as unknown as Api, "work/demo").details("feature", "new", "7:41");
    expect(result).toMatchObject({ selectedKey: "7:41", base: "release", behind: 2, runs: [{ id: 3, jobs: [{ name: "test: unit" }] }],
      discussions: [{ location: "file.ts:25", resolved: true, messages: [{ url: reviewUrl + "#note_8" }] }] });
    expect(fixtures.get).toHaveBeenCalledWith("projects/7/repository/compare", { from: "new", to: "base", from_project_id: 7, straight: "false" });
  });

  it("merges the selected merge request in its target project", async () => {
    const fixtures = apiFixture({}, undefined, { state: "merged", web_url: reviewUrl });
    const provider = gitlab(fixtures as unknown as Api, "work/demo");
    await expect(provider.merge("feature", "7:41")).resolves.toMatchObject({ merged: true });
    expect(fixtures.send).toHaveBeenCalledWith("PUT", "projects/7/merge_requests/41/merge");
    await expect(provider.merge("feature", "bad")).rejects.toThrow("Не удалось определить merge request");
  });
});

describe("GitHub", () => {
  it("returns latest runs per workflow for the published SHA and both kinds of comments", async () => {
    const repo = "repos/demo/tool";
    const upstream = "repos/team/tool";
    const pull = { number: 5, title: "Work", html_url: "https://github.com/demo/tool/pull/5",
      draft: false, state: "open", updated_at: date, base: { ref: "main", repo: { full_name: "team/tool" } } };
    const run = { workflow_id: 1, name: "Build", head_sha: "new", status: "completed", conclusion: "success",
      html_url: "https://github.com/demo/tool/actions/runs/1", run_started_at: date };
    const comment = { id: 9, user: { login: "reviewer" }, body: "Looks good", created_at: date, html_url: pull.html_url + "#issuecomment-9" };
    const pageInfo = { hasNextPage: false, endCursor: null };
    const fixtures = apiFixture({
      [repo]: { default_branch: "main", parent: { full_name: "team/tool" } }, [upstream + "/pulls"]: [pull], [upstream + "/pulls/5"]: pull,
      [upstream + "/branches/main"]: { commit: { sha: "base" } }, [upstream + "/compare/base...demo:new"]: { behind_by: 3 },
      [upstream + "/issues/5/comments"]: [comment],
      [upstream + "/actions/runs"]: [
        { ...run, id: 1, created_at: date, updated_at: "2026-01-06T10:00:00Z" },
        { ...run, id: 2, created_at: "2026-01-04T10:00:00Z", updated_at: "2026-01-04T10:00:00Z" },
        { ...run, id: 3, workflow_id: 2, head_sha: "old", updated_at: date },
        { ...run, id: 4, head_branch: "other", updated_at: "2026-01-05T10:00:00Z" },
      ],
      [upstream + "/actions/runs/2/jobs"]: [{ id: 10, name: "test", status: "completed", conclusion: "success", html_url: run.html_url, started_at: date, completed_at: date }],
    }, { repository: { pullRequest: { reviewDecision: "APPROVED", reviewThreads: { pageInfo, nodes: [{
      id: "thread", path: "app.tsx", line: 8, isResolved: true, comments: { pageInfo, nodes: [{
        id: "inline", author: { login: "reviewer" }, body: "Done", createdAt: date, url: pull.html_url + "#discussion_r8",
      }] },
    }] } } } });
    const result = await github(fixtures as unknown as Api, "demo/tool").details("feature", "new");
    expect(result).toMatchObject({ behind: 3, selectedKey: "team/tool#5", reviews: [{ checks: ["APPROVED"] }], runs: [{ id: 2, jobs: [{ name: "test" }] }] });
    expect(result.discussions).toHaveLength(2);
    expect(result.discussions[0]).toMatchObject({ location: "app.tsx:8", resolved: true });
    expect(fixtures.pages).toHaveBeenCalledWith(upstream + "/actions/runs", { head_sha: "new", branch: "feature" }, "workflow_runs");
  });

  it("merges the selected pull request in its target repository", async () => {
    const fixtures = apiFixture({}, undefined, { merged: true, message: "Pull Request successfully merged" });
    const provider = github(fixtures as unknown as Api, "demo/tool");
    await expect(provider.merge("feature", "team/tool#5")).resolves.toMatchObject({ merged: true, message: "Pull Request successfully merged" });
    expect(fixtures.send).toHaveBeenCalledWith("PUT", "repos/team/tool/pulls/5/merge");
    const refused = apiFixture({}, undefined, { merged: false, message: "Pull Request is not mergeable" });
    await expect(github(refused as unknown as Api, "demo/tool").merge("feature", "team/tool#5")).rejects.toThrow("Pull Request is not mergeable");
  });
});
