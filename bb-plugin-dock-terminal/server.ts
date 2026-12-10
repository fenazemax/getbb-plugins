import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const sessionSchema = z.object({ id: z.string(), shell: z.enum(["bash", "powershell"]), title: z.string(), status: z.enum(["starting", "running", "exited", "disconnected"]).default("running") });
const target = z.object({ environmentId: z.string().min(1) });
export type Session = z.infer<typeof sessionSchema>;
export const rpcContract = defineRpcContract({
  list: { input: target, output: z.array(sessionSchema) },
  create: { input: target.extend({ shell: z.enum(["bash", "powershell"]).optional(), cols: z.number().int().min(2).max(500).optional(), rows: z.number().int().min(1).max(300).optional() }), output: sessionSchema },
  terminate: { input: target.extend({ id: z.string().min(1) }), output: z.null() },
});

export default async (bb: BbPluginApi) => {
  const settings = bb.settings.define({
    enabled: { type: "boolean", label: "Enable dock terminal", default: true },
    defaultShell: { type: "select", label: "Default shell", options: ["bash", "powershell"], default: "bash" },
  });
  let pending: Promise<unknown> = Promise.resolve();
  const serial = <T,>(work: () => Promise<T>): Promise<T> => {
    const result = pending.then(work);
    pending = result.catch(() => {});
    return result;
  };
  const read = async (environmentId: string): Promise<Session[]> => {
    const stored = z.array(sessionSchema).safeParse(await bb.storage.kv.get("sessions:" + environmentId));
    return stored.success ? stored.data : [];
  };
  const list = async (environmentId: string) => {
    const [stored, actual] = await Promise.all([
      read(environmentId), bb.sdk.terminals.list({ scope: { kind: "environment", environmentId } }),
    ]);
    const statuses = new Map(actual.sessions.map((session) => [session.id, session.status]));
    return stored.filter((session) => statuses.has(session.id)).map((session) => ({ ...session, status: statuses.get(session.id)! }));
  };
  const save = async (environmentId: string, sessions: Session[]) => {
    await bb.storage.kv.set("sessions:" + environmentId, sessions);
    bb.realtime.publish("sessions-changed", { environmentId });
  };
  bb.rpc.register(rpcContract, {
    list: ({ environmentId }) => list(environmentId),
    create: (input) => serial(async () => {
      const config = await settings.get();
      if (!config.enabled) throw new Error("Dock terminal is disabled in plugin settings.");
      const sessions = await list(input.environmentId);
      const live = sessions.filter((session) => session.status === "starting" || session.status === "running");
      if (live.length >= 24) throw new Error("Finish a session before opening another (limit: 24 per environment).");
      const shell = input.shell ?? (config.defaultShell === "powershell" ? "powershell" : "bash");
      const terminal = await bb.sdk.terminals.create({
        scope: { kind: "environment", environmentId: input.environmentId }, cols: input.cols ?? 100, rows: input.rows ?? 20,
        title: shell === "bash" ? "Bash" : "PowerShell",
        start: { mode: "argv", argv: shell === "bash" ? ["C:/Program Files/Git/bin/bash.exe", "-i"] : ["powershell.exe", "-NoLogo"] },
      });
      const session: Session = { id: terminal.id, shell, title: terminal.title, status: terminal.status };
      try { await save(input.environmentId, [...(sessions.length >= 24 ? live : sessions), session]); }
      catch (error) { await bb.sdk.terminals.close({ terminalId: terminal.id, mode: "force" }); throw error; }
      return session;
    }),
    terminate: (input) => serial(async () => {
      const sessions = await read(input.environmentId);
      if (!sessions.some((session) => session.id === input.id)) throw new Error("Unknown dock terminal session.");
      await bb.sdk.terminals.close({ terminalId: input.id, mode: "force" });
      await save(input.environmentId, sessions.filter((session) => session.id !== input.id));
      return null;
    }),
  });
};
