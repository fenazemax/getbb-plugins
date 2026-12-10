import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract, Session } from "./server";

export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const shellName = (shell: string) => shell === "bash" ? "Bash" : "PowerShell";
export const bounds = (height: number, available: number) => Math.min(Math.max(100, height), Math.max(100, available));
const subscribers = new Set<() => void>();
let revision = 0;
const inTabs = new Set<string>();
export const placement = {
  has: (id: string) => inTabs.has(id),
  set: (id: string, tab: boolean) => {
    if (inTabs.has(id) === tab) return;
    if (tab) inTabs.add(id); else inTabs.delete(id);
    revision++;
    subscribers.forEach((notify) => notify());
  },
};
export const usePlacement = () => useSyncExternalStore(
  (notify) => { subscribers.add(notify); return () => { subscribers.delete(notify); }; },
  () => revision,
);
const leases = new Map<string, Set<symbol>>();
const leaseListeners = new Set<() => void>();
const notifyLeases = () => leaseListeners.forEach((notify) => notify());
export const useTerminalLease = (id: string) => {
  const owner = useRef(Symbol());
  const owned = useSyncExternalStore(
    (notify) => { leaseListeners.add(notify); return () => { leaseListeners.delete(notify); }; },
    () => leases.get(id)?.values().next().value === owner.current,
  );
  useEffect(() => {
    const token = owner.current;
    const queue = leases.get(id) ?? new Set<symbol>();
    leases.set(id, queue); queue.add(token); notifyLeases();
    return () => { queue.delete(token); if (!queue.size) leases.delete(id); notifyLeases(); };
  }, [id]);
  return owned;
};
export const useSessions = (environmentId: string) => {
  const rpc = useRpc<typeof rpcContract>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { setSessions(await rpc.call("list", { environmentId })); setLoaded(true); setError(null); }
    catch (cause) { setError(message(cause)); }
  }, [rpc, environmentId]);
  useEffect(() => { void refresh(); }, [refresh]);
  useRealtime("sessions-changed", refresh);
  const create = useCallback(async (shell?: "bash" | "powershell") => {
    setBusy(true);
    try {
      const session = await rpc.call("create", { environmentId, ...(shell ? { shell } : {}) });
      await refresh();
      return session;
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }, [rpc, environmentId, refresh]);
  const terminate = useCallback(async (id: string) => {
    setBusy(true);
    try { await rpc.call("terminate", { environmentId, id }); placement.set(id, false); await refresh(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }, [rpc, environmentId, refresh]);
  return { sessions, loaded, busy, error, create, terminate };
};
