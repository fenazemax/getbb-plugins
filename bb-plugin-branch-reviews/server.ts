import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { hostContract, rpcContract } from "./contract";
import { is100up } from "./remote";

export default (bb: BbPluginApi) => {
  bb.settings.define({
    displayMode: {
      type: "select",
      label: "Режим отображения",
      description: "Показывать «Ветки и ревью» во вкладке правой панели (panel) или в плавающем окне (floating).",
      options: ["panel", "floating"],
      default: "panel",
    },
  });
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const locate = async (environmentId: string) => {
    const environment = await bb.sdk.environments.get({ environmentId });
    if (!environment.path || !environment.hostId) throw new Error("У треда нет доступного рабочего каталога.");
    const project = await bb.sdk.projects.get({ projectId: environment.projectId });
    const gitlabOnly = [environment.path, project.name, project.gitRemoteUrl, ...project.sources.map(source => source.path)].some(is100up);
    return { input: { cwd: environment.path, gitlabOnly }, hostId: environment.hostId };
  };
  bb.rpc.register(rpcContract, {
    context: async ({ environmentId, ...input }, { experimental_signal }) => {
      const target = await locate(environmentId);
      return host.call("context", { ...input, ...target.input }, { hostId: target.hostId, signal: experimental_signal });
    },
    details: async ({ environmentId, ...input }, { experimental_signal }) => {
      const target = await locate(environmentId);
      return host.call("details", { ...input, ...target.input }, { hostId: target.hostId, signal: experimental_signal });
    },
    merge: async ({ environmentId, ...input }, { experimental_signal }) => {
      const target = await locate(environmentId);
      return host.call("merge", { ...input, ...target.input }, { hostId: target.hostId, signal: experimental_signal });
    },
  });
};
