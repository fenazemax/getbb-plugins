// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSessions } from "./model";
const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@get-bb/plugin-sdk/app", () => {
  const rpc = { call: mocks.call };
  return { useRpc: () => rpc, useRealtime: () => {} };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it.each([undefined, "bash" as const, "powershell" as const])("sends JSON-safe creation input for shell %s", async (shell) => {
  const session = { id: "terminal", shell: shell ?? "bash", title: "Terminal" };
  mocks.call.mockImplementation(async (method: string, input: object) => {
    expect(JSON.parse(JSON.stringify(input))).toEqual(input);
    return method === "create" ? session : [];
  });
  const { result } = renderHook(() => useSessions("environment"));
  await waitFor(() => expect(result.current.loaded).toBe(true));
  await act(async () => { expect(await result.current.create(shell)).toEqual(session); });
  expect(mocks.call).toHaveBeenCalledWith("create", shell ? { environmentId: "environment", shell } : { environmentId: "environment" });
});
