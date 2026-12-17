import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { apiFor, command } from "./api";
import { hostContract } from "./contract";
import { github } from "./github";
import { gitlab } from "./gitlab";
import { date, is100up, parseRemote } from "./remote";

const gitWorkspace = async (cwd: string, signal: AbortSignal, gitlabOnly: boolean, requested?: string) => {
  const git = (...args: string[]) => command(cwd, signal, "git", args);
  const optional = async (...args: string[]) => await git(...args).catch(error => {
    if (signal.aborted) throw error;
    return "";
  });
  const [config, head, localRefs] = await Promise.all([
    optional("config", "--get-regexp", "^remote\\..*\\.url$"),
    optional("symbolic-ref", "--quiet", "HEAD"),
    git("for-each-ref", "--format=%(refname)%09%(objectname)", "refs/heads"),
  ]);
  const current = head.replace(/^refs\/heads\//, "");
  const remotes = config.split("\n").flatMap(line => {
    const match = /^remote\.(.+)\.url\s+(.+)$/.exec(line);
    if (!match) return [];
    const remote = parseRemote(match[1], match[2], gitlabOnly || is100up(cwd));
    return remote ? [remote] : [];
  });
  const upstream = current ? await optional("config", "--get", "branch." + current + ".remote") : "";
  const remote = requested ? remotes.find(item => item.name === requested) :
    remotes.find(item => item.name === upstream) ?? remotes.find(item => item.name === "origin") ?? remotes[0];
  if (!remote) throw new Error("У рабочего каталога нет подходящего GitLab или GitHub remote.");
  const api = apiFor(remote, cwd, signal);
  const provider = remote.provider === "github" ? github(api, remote.path) : gitlab(api, remote.path);
  const branches = new Map<string, { local: string | null; published: string | null }>();
  for (const ref of localRefs.split("\n").filter(Boolean)) {
    const [name, sha] = ref.split("\t");
    branches.set(name.slice("refs/heads/".length), { local: sha, published: null });
  }
  return { optional, remote, remotes, provider, branches, current: current || null };
};

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    context: async ({ cwd, gitlabOnly, remote }, { signal }) => {
      const workspace = await gitWorkspace(cwd, signal, gitlabOnly, remote);
      for (const { name, sha } of await workspace.provider.refs()) {
        const stored = workspace.branches.get(name);
        workspace.branches.set(name, { local: stored?.local ?? null, published: sha });
      }
      const describe = ({ name, host, path, provider }: typeof workspace.remote) => ({ name, provider, label: host + "/" + path });
      return { current: workspace.current, remote: describe(workspace.remote), remotes: workspace.remotes.map(describe),
        branches: [...workspace.branches].map(([name, ref]) => ({ name, local: Boolean(ref.local), published: Boolean(ref.published) }))
          .sort((a, b) => a.name.localeCompare(b.name)) };
    },
    details: async ({ cwd, gitlabOnly, remote, branch, reviewKey }, { signal }) => {
      const workspace = await gitWorkspace(cwd, signal, gitlabOnly, remote);
      const local = workspace.branches.get(branch)?.local ?? null;
      const published = await workspace.provider.ref(branch);
      if (!local && !published) throw new Error("Ветка больше не найдена. Обнови список и выбери другую.");
      const details = await workspace.provider.details(branch, published, reviewKey);
      const count = async (left: string, right: string) => {
        if (left === right) return 0;
        const value = await workspace.optional("rev-list", "--count", left + ".." + right, "--");
        return value && /^\d+$/.test(value) ? Number(value) : null;
      };
      const [unpublished, behind] = await Promise.all([
        local && published ? count(published, local) : null,
        !published && local && details.baseSha ? count(local, details.baseSha) : details.behind,
      ]);
      return {
        base: details.base, behind, unpublished, local: Boolean(local), publishedSha: published, selectedKey: details.selectedKey,
        reviews: details.reviews.sort((a, b) => date(b.updatedAt) - date(a.updatedAt)),
        runs: details.runs, discussions: details.discussions, updatedAt: Date.now(),
      };
    },
    merge: async ({ cwd, gitlabOnly, remote, branch, reviewKey }, { signal }) => {
      const workspace = await gitWorkspace(cwd, signal, gitlabOnly, remote);
      return workspace.provider.merge(branch, reviewKey);
    },
  },
});
