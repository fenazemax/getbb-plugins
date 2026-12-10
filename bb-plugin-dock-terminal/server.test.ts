import { afterEach, describe, expect, it } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "./server";

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(disposers.splice(0).map((dispose) => dispose())); });
const terminal = (id: string, title = "Bash") => ({
  id, title, status: "running" as "running" | "exited", environmentId: "env-a", threadId: null,
  hostId: "host-a", initialCwd: "D:/workspace", cols: 100, rows: 20, createdAt: 0, updatedAt: 0,
  lastUserInputAt: null, exitCode: null, closeReason: null,
});
const setup = async () => {
  const terminals = new Map<string, ReturnType<typeof terminal>>();
  let sequence = 0;
  const host = createFakePluginHost({ pluginId: "dock-terminal", sdk: { terminals: {
    list: async () => ({ sessions: [...terminals.values()] }),
    create: async (input) => { const result = terminal("pty-" + ++sequence, input.title); terminals.set(result.id, result); return result; },
    close: async ({ terminalId }) => { const result = terminals.get(terminalId)!; result.status = "exited"; return result; },
  } } });
  await plugin(host.bb);
  disposers.push(() => host.harness.lifecycle.dispose());
  return { ...host, terminals };
};
describe("persistent terminal ownership", () => {
  it("returns actual PTY status and starts the default shell at the measured size", async () => {
    const { harness, terminals } = await setup();
    const session = await harness.behavior.callRpc("create", { environmentId: "env-a" }) as { id: string };
    terminals.get(session.id)!.status = "exited";
    expect(await harness.behavior.callRpc("list", { environmentId: "env-a" })).toMatchObject([{ id: session.id, status: "exited" }]);
    await harness.behavior.setSettings({ defaultShell: "powershell" });
    await harness.behavior.callRpc("create", { environmentId: "env-a", cols: 72, rows: 14 });
    expect(harness.inspection.sdk.callsTo("terminals.create")[1]?.[0]).toMatchObject({ cols: 72, rows: 14, title: "PowerShell" });
  });
  it("starts Bash in the requested environment and serializes simultaneous creates", async () => {
    const { harness } = await setup();
    const create = () => harness.behavior.callRpc("create", { environmentId: "env-a" });
    await Promise.all([create(), create()]);
    expect(await harness.behavior.callRpc("list", { environmentId: "env-a" })).toHaveLength(2);
    expect(harness.inspection.sdk.callsTo("terminals.create")[0]?.[0]).toMatchObject({
      scope: { kind: "environment", environmentId: "env-a" },
      start: { mode: "argv", argv: ["C:/Program Files/Git/bin/bash.exe", "-i"] },
    });
  });
  it("reads changed defaults and disables new sessions without closing existing ones", async () => {
    const { harness } = await setup();
    await harness.behavior.setSettings({ defaultShell: "powershell" });
    const created = await harness.behavior.callRpc("create", { environmentId: "env-a" });
    expect(created).toMatchObject({ shell: "powershell" });
    await harness.behavior.setSettings({ enabled: false });
    await expect(harness.behavior.callRpc("create", { environmentId: "env-a" })).rejects.toThrow("disabled");
    expect(harness.inspection.sdk.callsTo("terminals.close")).toHaveLength(0);
    const reloaded = await harness.lifecycle.reload(plugin);
    expect(await reloaded.harness.behavior.callRpc("list", { environmentId: "env-a" })).toEqual([created]);
    expect(harness.inspection.sdk.callsTo("terminals.close")).toHaveLength(0);
  });
  it("rejects unknown terminal IDs and only explicitly terminates an owned session", async () => {
    const { harness } = await setup();
    await expect(harness.behavior.callRpc("terminate", { environmentId: "env-a", id: "foreign" })).rejects.toThrow("Unknown");
    const session = await harness.behavior.callRpc("create", { environmentId: "env-a", shell: "bash" }) as { id: string };
    await expect(harness.behavior.callRpc("terminate", { environmentId: "env-b", id: session.id })).rejects.toThrow("Unknown");
    await harness.behavior.callRpc("terminate", { environmentId: "env-a", id: session.id });
    expect(harness.inspection.sdk.callsTo("terminals.close")).toHaveLength(1);
    expect(await harness.behavior.callRpc("list", { environmentId: "env-a" })).toEqual([]);
  });
});
