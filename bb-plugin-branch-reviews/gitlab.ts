import { ignoreMissingBranch, type Api } from "./api";
import type { Discussion, Job, MergeResult, Review } from "./contract";
import { date } from "./remote";

type Project = { id: number; default_branch: string | null; forked_from_project?: { id: number } };
type Ref = { name: string; commit: { id: string } };
type Merge = {
  iid: number; title: string; web_url: string; state: string; draft?: boolean; work_in_progress?: boolean;
  target_branch: string; updated_at: string; source_project_id: number; target_project_id: number;
  detailed_merge_status?: string; sha?: string; head_pipeline?: Pipeline;
};
type Pipeline = { id: number; project_id?: number; ref?: string; sha: string; name?: string; status: string; web_url: string; created_at?: string; duration?: number };
type GitLabJob = { id: number; name: string; stage: string; status: string; web_url: string; duration?: number; created_at: string };
type Note = {
  id: number; system: boolean; body: string; author: { name: string }; created_at: string;
  resolvable?: boolean; resolved?: boolean; position?: { new_path?: string; old_path?: string; new_line?: number; old_line?: number };
};
const key = (merge: Merge) => merge.target_project_id + ":" + merge.iid;
const parseMergeKey = (value: string) => {
  const match = /^(\d+):([1-9]\d*)$/.exec(value);
  if (!match) throw new Error("Не удалось определить merge request для слияния.");
  return { project: match[1], iid: match[2] };
};
const mergeInfo = (merge: Merge): Review => ({
  key: key(merge), id: merge.iid, title: merge.title, url: merge.web_url,
  status: merge.draft || merge.work_in_progress ? "draft" : merge.state,
  checks: merge.detailed_merge_status ? [merge.detailed_merge_status] : [],
  base: merge.target_branch, updatedAt: merge.updated_at,
});
const pipelinePath = (project: number, pipeline: number) => "projects/" + project + "/pipelines/" + pipeline;

export const gitlab = (api: Api, path: string) => {
  const projectPath = "projects/" + encodeURIComponent(path);
  const project = () => api.get<Project>(projectPath);
  const ref = async (branch: string) => {
    const result = await api.get<Ref>(projectPath + "/repository/branches/" + encodeURIComponent(branch)).catch(ignoreMissingBranch);
    return result?.commit.id ?? null;
  };
  const refs = async () => (await api.pages<Ref>(projectPath + "/repository/branches")).map(ref => ({ name: ref.name, sha: ref.commit.id }));
  const merges = async (repo: number, branch: string, sourceId: number) => (await api.pages<Merge>("projects/" + repo + "/merge_requests", {
    state: "opened", scope: "all", source_branch: branch, order_by: "updated_at", sort: "desc",
  })).filter(merge => merge.source_project_id === sourceId);

  const details = async (branch: string, sha: string | null, reviewKey?: string) => {
    const repo = await project();
    const projects = new Set([repo.id, repo.forked_from_project?.id ?? repo.id]);
    const all = (await Promise.all([...projects].map(id => merges(id, branch, repo.id)))).flat();
    const found = [...new Map(all.map(merge => [key(merge), merge])).values()].sort((a, b) => date(b.updated_at) - date(a.updated_at));
    const choice = found.find(merge => key(merge) === reviewKey) ?? found[0];
    const mergePath = choice ? "projects/" + choice.target_project_id + "/merge_requests/" + choice.iid : null;
    const merge = mergePath ? await api.get<Merge>(mergePath) : null;
    const base = merge?.target_branch ?? repo.default_branch;
    if (!base) return { base: "", baseSha: null, reviews: [], selectedKey: null, behind: null, discussions: [], runs: [] };
    const target = merge?.target_project_id ?? repo.id;
    const repoPath = "projects/" + target + "/repository";
    const [baseRef, discussions, candidates] = await Promise.all([
      api.get<Ref>(repoPath + "/branches/" + encodeURIComponent(base)),
      mergePath && merge ? api.pages<{ id: string; notes: Note[] }>(mergePath + "/discussions").then(items => items.flatMap(item => {
        const notes = item.notes.filter(note => !note.system);
        const first = notes[0];
        if (!first) return [];
        const position = first.position;
        const line = position?.new_line ?? position?.old_line;
        return [{
          id: item.id, location: position ? (position.new_path ?? position.old_path ?? "") + (line ? ":" + line : "") : null,
          resolved: first.resolvable ? Boolean(first.resolved) : null,
          messages: notes.map(note => ({ id: String(note.id), author: note.author.name, body: note.body,
            date: note.created_at, url: merge.web_url + "#note_" + note.id })),
        }] satisfies Discussion[];
      })) : [],
      sha ? Promise.all([
        mergePath ? api.pages<Pipeline>(mergePath + "/pipelines") : [],
        api.pages<Pipeline>(projectPath + "/pipelines", { sha, ref: branch, order_by: "id", sort: "desc" }),
      ]) : [[], []],
    ]);
    const baseSha = baseRef.commit.id;
    const [mrPipelines, branchPipelines] = candidates;
    let selected = mrPipelines.filter(run => run.sha === sha).sort((a, b) => b.id - a.id)[0];
    const head = merge?.head_pipeline;
    if (sha && head && merge?.sha === sha && (!selected || head.id > selected.id)) {
      if (head.sha === sha) selected = head;
      else {
        const commit = await api.get<{ parent_ids: string[] }>(repoPath + "/commits/" + head.sha);
        if (commit.parent_ids.includes(sha)) selected = head;
      }
    }
    const pipeline = selected ?? branchPipelines.find(run => run.sha === sha);
    const pipelineProject = pipeline?.project_id ?? (selected ? target : repo.id);
    const [comparison, runs] = await Promise.all([
      sha && sha !== baseSha ? api.get<{ commits: unknown[] }>(repoPath + "/compare", {
        from: sha, to: baseSha, from_project_id: repo.id, straight: "false",
      }) : null,
      pipeline ? Promise.all([
        api.get<Pipeline>(pipelinePath(pipelineProject, pipeline.id)),
        api.pages<GitLabJob>(pipelinePath(pipelineProject, pipeline.id) + "/jobs"),
      ]).then(([run, jobs]) => [{
        id: run.id, name: run.name || "Конвейер #" + run.id, status: run.status, url: run.web_url,
        duration: run.duration ?? null, date: run.created_at ?? null,
        jobs: jobs.map(({ id, stage, name, status, web_url, duration, created_at }) =>
          ({ id, name: stage + ": " + name, status, url: web_url, duration: duration ?? null, date: created_at }) satisfies Job),
      }]) : [],
    ]);
    return {
      base, baseSha, behind: sha ? comparison?.commits.length ?? 0 : null, selectedKey: merge ? key(merge) : null,
      reviews: found.map(item => mergeInfo(merge && key(merge) === key(item) ? merge : item)),
      discussions: discussions.sort((a, b) => date(a.messages[0]?.date) - date(b.messages[0]?.date)), runs,
    };
  };
  const merge = async (_branch: string, reviewKey: string): Promise<MergeResult> => {
    const { project: target, iid } = parseMergeKey(reviewKey);
    const result = await api.send<{ state?: string }>(
      "PUT", "projects/" + target + "/merge_requests/" + iid + "/merge",
    );
    if (result?.state && result.state !== "merged") throw new Error("GitLab не завершил слияние merge request !" + iid + ".");
    return { merged: true, message: "Merge request !" + iid + " merged" };
  };
  return { ref, refs, details, merge };
};
