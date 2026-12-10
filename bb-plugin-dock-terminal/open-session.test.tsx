// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { canAttach, useOpenSession, useSessions, useTerminalLease } from "./model";
import type { Session } from "./server";
afterEach(cleanup);
const rpc = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@get-bb/plugin-sdk/app", () => ({ useRpc: () => rpc, useRealtime: vi.fn() }));
const session = (id: string, status: Session["status"]): Session => ({ id, status, title: "Bash", shell: "bash" });
it("omits an unspecified shell from strict JSON RPC so the backend default applies", async () => {
  rpc.call.mockImplementation(async (method: string) => method === "list" ? [] : session("new", "running"));
  const hook = renderHook(() => useSessions("env"));
  await act(async () => {});
  await act(async () => { await hook.result.current.create(undefined, { cols: 72, rows: 14 }); });
  const input = rpc.call.mock.calls.find(([method]) => method === "create")?.[1];
  expect(input).toEqual({ environmentId: "env", cols: 72, rows: 14 });
  expect(Object.values(input)).not.toContain(undefined);
});
it("automatically opens the configured default when only ended sessions remain", async () => {
  const create = vi.fn().mockResolvedValue(session("new", "running"));
  const onSelect = vi.fn();
  const options = { sessions: [session("old", "exited")], selected: "old", loaded: true, grid: { cols: 80, rows: 15 }, create, onSelect };
  const hook = renderHook(() => useOpenSession(options));
  await act(async () => {});
  expect(create).toHaveBeenCalledExactlyOnceWith(undefined, { cols: 80, rows: 15 });
  expect(onSelect).toHaveBeenCalledWith("new");
  hook.rerender();
  expect(create).toHaveBeenCalledTimes(1);
});
it("returns the selected live session or the newest remaining live session", () => {
  const create = vi.fn();
  const onSelect = vi.fn();
  const sessions = [session("first", "running"), session("latest", "running"), session("dead", "exited")];
  const hook = renderHook(() => useOpenSession({ sessions, selected: "dead", loaded: true, grid: { cols: 80, rows: 15 }, create, onSelect }));
  expect(onSelect).toHaveBeenCalledWith("latest");
  expect(create).not.toHaveBeenCalled();
  hook.unmount();
  renderHook(() => useOpenSession({ sessions, selected: "first", loaded: true, grid: { cols: 80, rows: 15 }, create, onSelect }));
  expect(onSelect).toHaveBeenLastCalledWith("first");
});
it("starts an independent default session when another pane owns the live PTY", async () => {
  const firstOwner = Symbol();
  const secondOwner = Symbol();
  renderHook(() => useTerminalLease("occupied", firstOwner));
  const sessions = [session("occupied", "running")].filter((item) => canAttach(item.id, secondOwner));
  const create = vi.fn().mockResolvedValue(session("independent", "running"));
  const onSelect = vi.fn();
  renderHook(() => useOpenSession({ sessions, selected: null, loaded: true, grid: { cols: 80, rows: 15 }, create, onSelect }));
  await act(async () => {});
  expect(create).toHaveBeenCalledExactlyOnceWith(undefined, { cols: 80, rows: 15 });
  expect(onSelect).toHaveBeenCalledWith("independent");
});
