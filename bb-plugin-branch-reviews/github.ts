import { ignoreMissingBranch, type Api } from "./api";
import type { Discussion, MergeResult, Review } from "./contract";
import { date, elapsed } from "./remote";

type Pull = {
  number: number; title: string; html_url: string; draft: boolean; state: string; updated_at: string;
  base: { ref: string; repo: { full_name: string } }; mergeable_state?: string;
};
type Comment = { id: number; user: { login: string } | null; body: string; created_at: string; html_url: string };
type ReviewComment = Omit<Comment, "created_at"> & { submitted_at: string; state: string };
type Run = {
  id: number; workflow_id: number; head_branch?: string; head_repository?: { full_name: string }; name: string; head_sha: string; status: string; conclusion: string | null;
  html_url: string; created_at: string; run_started_at: string; updated_at: string;
};
type ActionJob = {
  id: number; name: string; status: string; conclusion: string | null; html_url: string;
  started_at: string | null; completed_at: string | null;
};
type Connection<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type InlineComment = { id: string; body: string; createdAt: string; url: string; author: { login: string } | null };
type Inline = { id: string; path: string; line: number | null; originalLine: number | null; isResolved: boolean; comments: Connection<InlineComment> };

const inlineFields = "id body createdAt url author { login }";
const pageFields = "pageInfo { hasNextPage endCursor }";
const threadQuery = `query($owner:String!,$repo:String!,$number:Int!,$cursor:String) {
  repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
    reviewDecision reviewThreads(first:25,after:$cursor) { ${pageFields}
      nodes { id path line originalLine isResolved comments(first:25) { ${pageFields} nodes { ${inlineFields} } } }
    }
  } }
}`;
const repliesQuery = `query($id:ID!,$cursor:String) {
  node(id:$id) { ... on PullRequestReviewThread {
    comments(first:50,after:$cursor) { ${pageFields} nodes { ${inlineFields} } }
  } }
}`;

const pullKey = (pull: Pull) => pull.base.repo.full_name + "#" + pull.number;
const parsePullKey = (value: string) => {
  const match = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/.exec(value);
  if (!match) throw new Error("Не удалось определить pull request для слияния.");
  return { repository: match[1], number: Number(match[2]) };
};
const pullInfo = (pull: Pull, decision?: string | null): Review => ({
  key: pullKey(pull), id: pull.number, title: pull.title, url: pull.html_url, status: pull.draft ? "draft" : pull.state,
  checks: [pull.mergeable_state, decision].filter((value): value is string => Boolean(value && value !== "unknown")),
  base: pull.base.ref, updatedAt: pull.updated_at,
});
const discussion = (comment: Comment): Discussion => ({
  id: String(comment.id), location: null, resolved: null,
  messages: [{ id: String(comment.id), author: comment.user?.login ?? "GitHub", body: comment.body, date: comment.created_at, url: comment.html_url }],
});

export const github = (api: Api, path: string) => {
  const [sourceOwner] = path.split("/");
  const origin = "repos/" + path;
  const ref = async (branch: string) => {
    const result = await api.get<{ commit: { sha: string } } | null>(origin + "/branches/" + encodeURIComponent(branch)).catch(ignoreMissingBranch);
    return result?.commit.sha ?? null;
  };
  const refs = async () => (await api.pages<{ name: string; commit: { sha: string } }>(origin + "/branches")).map(ref => ({ name: ref.name, sha: ref.commit.sha }));
  const inlineDiscussions = async (repository: string, number: number) => {
    const [owner, repo] = repository.split("/");
    let cursor: string | null = null;
    let decision: string | null = null;
    const threads: Inline[] = [];
    const readThreads = (after: string | null) => api.graphql<{ repository: { pullRequest: { reviewDecision: string | null; reviewThreads: Connection<Inline> } } }>(
      threadQuery, { owner, repo, number, cursor: after },
    );
    do {
      const result = await readThreads(cursor);
      const { reviewDecision, reviewThreads }: { reviewDecision: string | null; reviewThreads: Connection<Inline> } = result.repository.pullRequest;
      threads.push(...reviewThreads.nodes);
      decision = reviewDecision;
      cursor = reviewThreads.pageInfo.hasNextPage ? reviewThreads.pageInfo.endCursor : null;
    } while (cursor && threads.length < 500);
    if (cursor) throw new Error("GitHub вернул больше 500 обсуждений по коду.");
    const discussions: Discussion[] = [];
    for (const thread of threads) {
      let page = thread.comments;
      const comments = [...page.nodes];
      while (page.pageInfo.hasNextPage && comments.length < 500) {
        const result = await api.graphql<{ node: { comments: Connection<InlineComment> } }>(repliesQuery, { id: thread.id, cursor: page.pageInfo.endCursor });
        page = result.node.comments;
        comments.push(...page.nodes);
      }
      if (page.pageInfo.hasNextPage) throw new Error("GitHub вернул больше 500 ответов в одном обсуждении.");
      const line = thread.line ?? thread.originalLine;
      discussions.push({ id: thread.id, location: thread.path + (line ? ":" + line : ""), resolved: thread.isResolved,
        messages: comments.map(comment => ({ id: comment.id, author: comment.author?.login ?? "GitHub", body: comment.body,
          date: comment.createdAt, url: comment.url })) });
    }
    return { decision, discussions };
  };

  const details = async (branch: string, sha: string | null, reviewKey?: string) => {
    const repository = await api.get<{ default_branch: string; parent?: { full_name: string }; source?: { full_name: string } }>(origin);
    const repositories = new Set([path, repository.parent?.full_name ?? path, repository.source?.full_name ?? path]);
    const pulls = (await Promise.all([...repositories].map(name => api.pages<Pull>("repos/" + name + "/pulls", {
      state: "open", head: sourceOwner + ":" + branch, sort: "updated", direction: "desc",
    })))).flat().sort((a, b) => date(b.updated_at) - date(a.updated_at));
    const choice = pulls.find(pull => pullKey(pull) === reviewKey) ?? pulls[0];
    const targetName = choice?.base.repo.full_name ?? path;
    const target = "repos/" + targetName;
    const pull = choice ? await api.get<Pull>(target + "/pulls/" + choice.number) : null;
    const base = pull?.base.ref ?? repository.default_branch;
    const [baseRef, discussionData, reviews, comments, workflows] = await Promise.all([
      api.get<{ commit: { sha: string } }>(target + "/branches/" + encodeURIComponent(base)),
      pull ? inlineDiscussions(targetName, pull.number) : { decision: null, discussions: [] },
      pull ? api.pages<ReviewComment>(target + "/pulls/" + pull.number + "/reviews") : [],
      pull ? api.pages<Comment>(target + "/issues/" + pull.number + "/comments") : [],
      sha ? Promise.all([...new Set([origin, target])].map(async project => {
        const runs = await api.pages<Run>(project + "/actions/runs", { head_sha: sha, branch }, "workflow_runs");
        return runs.map(run => ({ project, run }));
      })).then(pages => pages.flat()) : [],
    ]);
    const baseSha = baseRef.commit.sha;
    const newest = new Map<string, { project: string; run: Run }>();
    for (const entry of workflows) {
      const { project, run } = entry;
      const key = project + ":" + run.workflow_id;
      const previous = newest.get(key)?.run;
      const matching = run.head_sha === sha && (!run.head_branch || run.head_branch === branch) &&
        (!run.head_repository || run.head_repository.full_name.toLowerCase() === path.toLowerCase());
      if (matching && (!previous || date(run.created_at) > date(previous.created_at) ||
        (run.created_at === previous.created_at && run.id > previous.id))) newest.set(key, entry);
    }
    const compareHead = targetName === path ? sha : sourceOwner + ":" + sha;
    const [comparison, runs] = await Promise.all([
      sha && sha !== baseSha ? api.get<{ behind_by: number }>(target + "/compare/" + baseSha + "..." + compareHead, { per_page: 1 }) : null,
      Promise.all([...newest.values()].map(async ({ project, run }) => {
        const jobs = await api.pages<ActionJob>(project + "/actions/runs/" + run.id + "/jobs", { filter: "latest" }, "jobs");
        return { id: run.id, name: run.name, status: run.conclusion ?? run.status, url: run.html_url,
          duration: run.conclusion ? elapsed(run.run_started_at, run.updated_at) : null, date: run.run_started_at,
          jobs: jobs.map(job => ({ id: job.id, name: job.name, status: job.conclusion ?? job.status, url: job.html_url,
            duration: elapsed(job.started_at, job.completed_at), date: job.started_at })) };
      })),
    ]);
    const discussions = [...discussionData.discussions, ...comments.map(discussion), ...reviews.filter(review => review.body && review.state !== "PENDING")
      .map(review => ({ ...discussion({ ...review, created_at: review.submitted_at }), id: "review-" + review.id }))];
    return { base, baseSha, behind: sha ? comparison?.behind_by ?? 0 : null, selectedKey: pull ? pullKey(pull) : null, runs,
      reviews: pulls.map(item => pullInfo(pull && pullKey(item) === pullKey(pull) ? pull : item, pull && pullKey(item) === pullKey(pull) ? discussionData.decision : null)),
      discussions: discussions.sort((a, b) => date(a.messages[0]?.date) - date(b.messages[0]?.date)) };
  };
  const merge = async (_branch: string, reviewKey: string): Promise<MergeResult> => {
    const { repository, number } = parsePullKey(reviewKey);
    const result = await api.send<{ merged?: boolean; message?: string }>(
      "PUT", "repos/" + repository + "/pulls/" + number + "/merge",
    );
    if (result?.merged !== true) throw new Error(result?.message || "GitHub не смог слить pull request #" + number + ".");
    return { merged: true, message: result.message || "Pull request #" + number + " merged" };
  };
  return { ref, refs, details, merge };
};
