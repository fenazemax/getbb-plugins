import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  buildAgyUsageWindows,
  buildClaudeOAuthUsageWindows,
  type UsageResource,
  type UsageSnapshot,
  type UsageStatus,
} from "./usage-model";

const claudeOAuthBucketSchema = z
  .object({
    utilization: z.number(),
    resets_at: z.string().nullable().optional(),
  })
  .passthrough();

const claudeOAuthUsageSchema = z
  .object({
    five_hour: claudeOAuthBucketSchema.nullable().optional(),
    seven_day: claudeOAuthBucketSchema.nullable().optional(),
    seven_day_sonnet: claudeOAuthBucketSchema.nullable().optional(),
    seven_day_opus: claudeOAuthBucketSchema.nullable().optional(),
  })
  .passthrough();

const claudeCredentialsSchema = z
  .object({
    claudeAiOauth: z
      .object({
        accessToken: z.string().min(1),
        subscriptionType: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const execFileAsync = promisify(execFile);
const AGY_PLUGIN_ID = "local-agy";
const AGY_RESOURCE_ID = "agy";
const AGY_RESOURCE_KEY = `${AGY_PLUGIN_ID}:${AGY_RESOURCE_ID}`;

const agyUsageOutputSchema = z
  .object({
    status: z.string().optional(),
    command: z
      .object({
        name: z.string().optional(),
        data: z
          .object({
            groups: z.array(
              z
                .object({
                  name: z.string(),
                  buckets: z.array(
                    z
                      .object({
                        id: z.string(),
                        name: z.string(),
                        window: z.string(),
                        remaining_fraction: z.number(),
                        reset_time: z.string().nullable().optional(),
                      })
                      .passthrough(),
                  ),
                })
                .passthrough(),
            ),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

const usageWindowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  usedPercent: z.number(),
  resetsAt: z.string().nullable(),
  model: z.string().nullable(),
});

const usageStatusSchema = z.enum([
  "ok",
  "error",
  "not_installed",
  "signed_out",
  "unavailable",
  "other",
]);

const usageResourceSchema = z.object({
  key: z.string(),
  pluginId: z.string(),
  resourceId: z.string(),
  providerId: z.string(),
  label: z.string(),
  scopeLabel: z.string().nullable(),
  status: usageStatusSchema,
  planLabel: z.string().nullable(),
  accountEmail: z.string().nullable(),
  message: z.string().nullable(),
  observedAt: z.number().nullable(),
  windows: z.array(usageWindowSchema),
});

const usageSnapshotSchema = z.object({
  updatedAt: z.number(),
  resources: z.array(usageResourceSchema),
});

export const rpcContract = defineRpcContract({
  getSnapshot: {
    input: z.object({ refresh: z.boolean().optional() }).optional().nullable(),
    output: usageSnapshotSchema,
  },
  refreshResource: {
    input: z.object({
      pluginId: z.string().min(1),
      resourceId: z.string().min(1),
    }),
    output: usageSnapshotSchema,
  },
});

const remoteListResourcesSchema = z.object({
  resources: z.array(
    z.object({
      id: z.string(),
      providerId: z.string(),
      label: z.string(),
      accountKey: z.string().nullable().optional(),
      scope: z
        .object({
          kind: z.string(),
          hostName: z.string().nullable().optional(),
          poolName: z.string().nullable().optional(),
          label: z.string().nullable().optional(),
        })
        .passthrough()
        .nullable()
        .optional(),
    }).passthrough(),
  ),
});

const remoteWindowSchema = z
  .object({
    id: z.string().optional(),
    kind: z.string().optional(),
    label: z.string(),
    usedPercent: z.number(),
    resetsAt: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
  })
  .passthrough();

const remoteGetResourceSchema = z
  .object({
    observedAt: z.number().nullable().optional(),
    usage: z
      .object({
        status: z.string(),
        planLabel: z.string().nullable().optional(),
        accountEmail: z.string().nullable().optional(),
        message: z.string().nullable().optional(),
        windows: z.array(remoteWindowSchema).optional(),
      })
      .passthrough(),
  })
  .passthrough();

type ListedResource = {
  pluginId: string;
  resourceId: string;
  providerId: string;
  label: string;
  scopeLabel: string | null;
};

function normalizeStatus(raw: string): UsageStatus {
  switch (raw) {
    case "ok":
    case "error":
    case "not_installed":
    case "signed_out":
    case "unavailable":
      return raw;
    default:
      return "other";
  }
}

function extractScopeLabel(
  scope:
    | {
        kind: string;
        hostName?: string | null;
        poolName?: string | null;
        label?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!scope) return null;
  if (typeof scope.poolName === "string" && scope.poolName.trim()) return scope.poolName.trim();
  if (typeof scope.label === "string" && scope.label.trim()) return scope.label.trim();
  if (typeof scope.hostName === "string" && scope.hostName.trim()) return scope.hostName.trim();
  return null;
}

function sortResources(resources: UsageResource[]): UsageResource[] {
  return [...resources].sort((a, b) => {
    const byLabel = a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    if (byLabel !== 0) return byLabel;
    return a.key.localeCompare(b.key);
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export default async function sidebarUsagePlugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Show usage block in sidebar",
      default: true,
    },
    refreshIntervalMinutes: {
      type: "number",
      label: "Auto-refresh interval (minutes)",
      description: "Minutes between background refreshes (1-60).",
      default: 5,
    },
    refreshOnTurnIdle: {
      type: "boolean",
      label: "Refresh after agent turn finishes",
      default: true,
    },
    warningThreshold: {
      type: "number",
      label: "Secondary limit warning threshold (%)",
      description: "Percent (50-99) at which a warning dot appears for other limit windows.",
      default: 85,
    },
    claudeProxyUrl: {
      type: "string",
      label: "Claude usage proxy URL",
      description:
        "Use 'auto' to detect ~/.claude-vps/launcher.cjs proxy, or specify an explicit proxy URL.",
      default: "auto",
    },
  });

  let cachedSnapshot: UsageSnapshot | null = null;
  let cachedAgyResource: UsageResource | null = null;
  let cachedClaudeFallback: UsageResource | null = null;
  let inFlightCached: Promise<UsageSnapshot> | null = null;
  let inFlightLive: Promise<UsageSnapshot> | null = null;
  let idleDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastIdleRefreshAt = 0;

  async function resolveClaudeProxyUrl(): Promise<string | null> {
    const config = await settings.get();
    const raw = typeof config.claudeProxyUrl === "string" ? config.claudeProxyUrl.trim() : "auto";
    if (!raw || raw.toLowerCase() === "off" || raw.toLowerCase() === "none") {
      return null;
    }
    if (raw.toLowerCase() !== "auto") {
      return raw;
    }
    try {
      const launcherPath = path.join(os.homedir(), ".claude-vps", "launcher.cjs");
      const content = await readFile(launcherPath, "utf8");
      const match = content.match(/\bproxy\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
      if (match?.[1]) return match[1];
    } catch {
      // No ~/.claude-vps/launcher.cjs present.
    }
    const envProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
    return envProxy?.trim() || null;
  }

  function curlGetWithConfig(
    url: string,
    proxyUrl: string,
    headers: string[],
    signal?: AbortSignal,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const curlBin =
        process.platform === "win32"
          ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "curl.exe")
          : "curl";
      const args = [
        "--disable",
        "--silent",
        "--show-error",
        "--fail",
        "--proxy",
        proxyUrl,
        "--noproxy",
        "",
        "--connect-timeout",
        "5",
        "--max-time",
        "12",
        "--config",
        "-",
        url,
      ];
      const child = spawn(curlBin, args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });

      const onAbort = () => {
        child.kill();
        reject(new Error("Claude usage request aborted."));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      child.on("error", (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      });
      child.on("close", (code) => {
        signal?.removeEventListener("abort", onAbort);
        if (code === 0) {
          resolve(stdout);
        } else {
          reject(new Error(stderr.trim() || `curl exited with code ${code ?? -1}`));
        }
      });

      const configBody = headers
        .map((h) => `header = "${h.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
        .join("\n");
      child.stdin.end(`${configBody}\n`);
    });
  }

  async function fetchClaudeViaProxyFallback(
    base: UsageResource,
    refresh: boolean,
    signal?: AbortSignal,
  ): Promise<UsageResource> {
    if (!refresh && cachedClaudeFallback) {
      return {
        ...cachedClaudeFallback,
        key: base.key,
        pluginId: base.pluginId,
        resourceId: base.resourceId,
        planLabel: cachedClaudeFallback.planLabel ?? base.planLabel,
        accountEmail: cachedClaudeFallback.accountEmail ?? base.accountEmail,
      };
    }
    const proxyUrl = await resolveClaudeProxyUrl();
    if (!proxyUrl) return base;

    try {
      const credsPath = path.join(os.homedir(), ".claude", ".credentials.json");
      const rawCreds = await readFile(credsPath, "utf8");
      const creds = claudeCredentialsSchema.parse(JSON.parse(rawCreds));
      const token = creds.claudeAiOauth?.accessToken;
      if (!token) return base;

      const rawUsage = await curlGetWithConfig(
        "https://api.anthropic.com/api/oauth/usage",
        proxyUrl,
        [`Authorization: Bearer ${token}`, "anthropic-beta: oauth-2025-04-20"],
        signal,
      );
      const parsed = claudeOAuthUsageSchema.parse(JSON.parse(rawUsage));
      const windows = buildClaudeOAuthUsageWindows(parsed);
      if (windows.length === 0) return base;

      const subType = creds.claudeAiOauth?.subscriptionType;
      const fallbackPlan =
        base.planLabel ??
        (subType ? subType.charAt(0).toUpperCase() + subType.slice(1) : null);

      const resolved: UsageResource = {
        ...base,
        status: "ok",
        planLabel: fallbackPlan,
        message: null,
        observedAt: Date.now(),
        windows,
      };
      cachedClaudeFallback = resolved;
      return resolved;
    } catch {
      return base;
    }
  }

  async function fetchAgyResource(refresh: boolean, signal?: AbortSignal): Promise<UsageResource> {
    if (!refresh && cachedAgyResource) {
      return cachedAgyResource;
    }
    try {
      const { stdout } = await execFileAsync("agy", ["usage", "--json"], {
        shell: process.platform === "win32",
        timeout: 12_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        signal,
      });
      const trimmed = stdout.trim();
      const jsonStart = trimmed.indexOf("{");
      const parsed = agyUsageOutputSchema.parse(
        JSON.parse(jsonStart >= 0 ? trimmed.slice(jsonStart) : trimmed),
      );
      const windows = buildAgyUsageWindows(parsed.command.data.groups);
      const resource: UsageResource = {
        key: AGY_RESOURCE_KEY,
        pluginId: AGY_PLUGIN_ID,
        resourceId: AGY_RESOURCE_ID,
        providerId: "acp-antigravity-acp",
        label: "Antigravity",
        scopeLabel: null,
        status: "ok",
        planLabel: null,
        accountEmail: null,
        message: null,
        observedAt: Date.now(),
        windows,
      };
      cachedAgyResource = resource;
      return resource;
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { stderr?: string };
      const stderr = typeof err.stderr === "string" ? err.stderr : "";
      const isMissing =
        err.code === "ENOENT" ||
        /not recognized as an internal or external command|command not found/i.test(
          `${err.message ?? ""} ${stderr}`,
        );
      if (isMissing) {
        const missing: UsageResource = {
          key: AGY_RESOURCE_KEY,
          pluginId: AGY_PLUGIN_ID,
          resourceId: AGY_RESOURCE_ID,
          providerId: "antigravity-acp",
          label: "Antigravity",
          scopeLabel: null,
          status: "not_installed",
          planLabel: null,
          accountEmail: null,
          message: null,
          observedAt: null,
          windows: [],
        };
        cachedAgyResource = missing;
        return missing;
      }
      const isSignedOut = /not logged in|sign in|login required|unauthorized/i.test(
        `${err.message ?? ""} ${stderr}`,
      );
      if (isSignedOut) {
        const signedOut: UsageResource = {
          key: AGY_RESOURCE_KEY,
          pluginId: AGY_PLUGIN_ID,
          resourceId: AGY_RESOURCE_ID,
          providerId: "antigravity-acp",
          label: "Antigravity",
          scopeLabel: null,
          status: "signed_out",
          planLabel: null,
          accountEmail: null,
          message: null,
          observedAt: null,
          windows: [],
        };
        cachedAgyResource = signedOut;
        return signedOut;
      }
      const failed: UsageResource = {
        key: AGY_RESOURCE_KEY,
        pluginId: AGY_PLUGIN_ID,
        resourceId: AGY_RESOURCE_ID,
        providerId: "antigravity-acp",
        label: "Antigravity",
        scopeLabel: null,
        status: "error",
        planLabel: null,
        accountEmail: null,
        message: err.message || "Failed to read Antigravity usage.",
        observedAt: null,
        windows: [],
      };
      return failed;
    }
  }

  async function discoverResources(signal?: AbortSignal): Promise<ListedResource[]> {
    const methods = await bb.sdk.plugins.experimental_discoverRpc({
      method: "provider-usage.v1.listResources",
      signal,
    });
    const pluginIds = [...new Set(methods.map((m) => m.pluginId))];
    const listed = await Promise.allSettled(
      pluginIds.map(async (pluginId) => {
        const result = await bb.sdk.plugins.callRpc({
          pluginId,
          method: "provider-usage.v1.listResources",
          input: {},
          outputSchema: remoteListResourcesSchema,
          signal,
        });
        return result.resources.map(
          (res): ListedResource => ({
            pluginId,
            resourceId: res.id,
            providerId: res.providerId,
            label: res.label,
            scopeLabel: extractScopeLabel(res.scope),
          }),
        );
      }),
    );

    const out: ListedResource[] = [];
    for (const entry of listed) {
      if (entry.status === "fulfilled") {
        out.push(...entry.value);
      }
    }
    return out;
  }

  async function fetchOneResource(
    item: ListedResource,
    refresh: boolean,
    signal?: AbortSignal,
  ): Promise<UsageResource> {
    const key = `${item.pluginId}:${item.resourceId}`;
    try {
      const response = await bb.sdk.plugins.callRpc({
        pluginId: item.pluginId,
        method: "provider-usage.v1.getResource",
        input: { resourceId: item.resourceId, refresh },
        outputSchema: remoteGetResourceSchema,
        signal,
      });
      const windows = (response.usage.windows ?? []).map((win, index) => ({
        id: win.id ?? `${index}:${win.label}`,
        kind: win.kind ?? "custom",
        label: win.label,
        usedPercent: win.usedPercent,
        resetsAt: win.resetsAt ?? null,
        model: win.model ?? null,
      }));
      const resource: UsageResource = {
        key,
        pluginId: item.pluginId,
        resourceId: item.resourceId,
        providerId: item.providerId,
        label: item.label,
        scopeLabel: item.scopeLabel,
        status: normalizeStatus(response.usage.status),
        planLabel: response.usage.planLabel ?? null,
        accountEmail: response.usage.accountEmail ?? null,
        message: response.usage.message ?? null,
        observedAt: response.observedAt ?? null,
        windows,
      };
      if (
        item.providerId === "claude-code" &&
        (resource.status === "error" || (resource.status === "ok" && resource.windows.length === 0))
      ) {
        return fetchClaudeViaProxyFallback(resource, refresh, signal);
      }
      return resource;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load provider usage.";
      const failed: UsageResource = {
        key,
        pluginId: item.pluginId,
        resourceId: item.resourceId,
        providerId: item.providerId,
        label: item.label,
        scopeLabel: item.scopeLabel,
        status: "error",
        planLabel: null,
        accountEmail: null,
        message,
        observedAt: null,
        windows: [],
      };
      if (item.providerId === "claude-code") {
        return fetchClaudeViaProxyFallback(failed, refresh, signal);
      }
      return failed;
    }
  }

  async function collectSnapshot(refresh: boolean, signal?: AbortSignal): Promise<UsageSnapshot> {
    const [listed, agyResource] = await Promise.all([
      discoverResources(signal),
      fetchAgyResource(refresh, signal),
    ]);
    const results = await Promise.all(
      listed.map((item) => fetchOneResource(item, refresh, signal)),
    );
    const hasExistingAgy = results.some(
      (res) => res.providerId === "acp-antigravity-acp" || res.providerId === "antigravity-acp",
    );
    const combined = hasExistingAgy ? results : [...results, agyResource];
    const snapshot: UsageSnapshot = {
      updatedAt: Date.now(),
      resources: sortResources(combined),
    };
    cachedSnapshot = snapshot;
    return snapshot;
  }

  function loadSnapshot(refresh: boolean, broadcast: boolean): Promise<UsageSnapshot> {
    if (refresh) {
      if (!inFlightLive) {
        inFlightLive = collectSnapshot(true)
          .then((snapshot) => {
            if (broadcast) {
              bb.realtime.publish("usage-updated", { updatedAt: snapshot.updatedAt });
            }
            return snapshot;
          })
          .finally(() => {
            inFlightLive = null;
          });
      }
      return inFlightLive;
    }

    if (cachedSnapshot) {
      return Promise.resolve(cachedSnapshot);
    }

    if (!inFlightCached) {
      inFlightCached = collectSnapshot(false).finally(() => {
        inFlightCached = null;
      });
    }
    return inFlightCached;
  }

  bb.rpc.register(rpcContract, {
    getSnapshot: async (input) => {
      const refresh = input?.refresh === true;
      return loadSnapshot(refresh, refresh);
    },
    refreshResource: async ({ pluginId, resourceId }) => {
      const base = cachedSnapshot ?? (await loadSnapshot(false, false));
      const existing = base.resources.find(
        (res) => res.pluginId === pluginId && res.resourceId === resourceId,
      );
      if (!existing) {
        return loadSnapshot(true, true);
      }
      const updated =
        pluginId === AGY_PLUGIN_ID && resourceId === AGY_RESOURCE_ID
          ? await fetchAgyResource(true)
          : await fetchOneResource(
              {
                pluginId: existing.pluginId,
                resourceId: existing.resourceId,
                providerId: existing.providerId,
                label: existing.label,
                scopeLabel: existing.scopeLabel,
              },
              true,
            );
      const next: UsageSnapshot = {
        updatedAt: Date.now(),
        resources: sortResources(
          base.resources.map((res) => (res.key === updated.key ? updated : res)),
        ),
      };
      cachedSnapshot = next;
      bb.realtime.publish("usage-updated", { updatedAt: next.updatedAt });
      return next;
    },
  });

  bb.events.on("thread.idle", async () => {
    const config = await settings.get();
    if (!config.enabled || !config.refreshOnTurnIdle) return;
    if (idleDebounceTimer) return;
    const elapsed = Date.now() - lastIdleRefreshAt;
    const delay = elapsed < 15_000 ? 15_000 - elapsed : 4_000;
    idleDebounceTimer = setTimeout(() => {
      idleDebounceTimer = null;
      lastIdleRefreshAt = Date.now();
      void loadSnapshot(true, true).catch(() => {});
    }, delay);
  });

  bb.background.service("usage-poller", {
    async start(signal) {
      try {
        await loadSnapshot(false, true);
      } catch {
        // Ignore startup read errors; next cycle will retry.
      }
      await sleep(1_500, signal);
      if (!signal.aborted) {
        try {
          const config = await settings.get();
          if (config.enabled) {
            await loadSnapshot(true, true);
          }
        } catch {
          // Ignore transient provider errors.
        }
      }
      while (!signal.aborted) {
        const config = await settings.get();
        const minutes = Math.max(1, Math.min(60, Math.round(config.refreshIntervalMinutes ?? 5)));
        await sleep(minutes * 60_000, signal);
        if (signal.aborted) break;
        const latest = await settings.get();
        if (!latest.enabled) continue;
        try {
          await loadSnapshot(true, true);
        } catch {
          // Keep polling on transient errors.
        }
      }
    },
  });

  bb.onDispose(() => {
    if (idleDebounceTimer) {
      clearTimeout(idleDebounceTimer);
      idleDebounceTimer = null;
    }
  });
}
