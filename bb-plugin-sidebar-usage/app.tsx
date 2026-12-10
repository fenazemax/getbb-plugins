import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_ProviderIcon as ProviderIcon,
  experimental_useProviders,
  useRealtime,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { observeSidebarSlot } from "./sidebar-mount";
import {
  clampPercent,
  DEFAULT_WARNING_THRESHOLD,
  findSecondaryWarning,
  formatShortProviderName,
  isResourceVisible,
  pickPrimaryWindow,
  usageTone,
  type UsageResource,
  type UsageSnapshot,
} from "./usage-model";
import { UsagePopover } from "./usage-popover";
import "./app.css";

function SidebarUsageOverlay() {
  const rpc = useRpc<typeof rpcContract>();
  const settings = useSettings();
  const { providers } = experimental_useProviders();

  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const [snapshot, setSnapshot] = useState<UsageSnapshot | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const mountedRef = useRef(true);

  const enabled = settings.values?.enabled !== false;
  const warningThreshold =
    typeof settings.values?.warningThreshold === "number"
      ? settings.values.warningThreshold
      : DEFAULT_WARNING_THRESHOLD;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setHostEl(null);
      return;
    }
    return observeSidebarSlot(setHostEl);
  }, [enabled]);

  const fetchSnapshot = useCallback(
    async (refresh: boolean) => {
      if (refresh) setRefreshingAll(true);
      try {
        const result = await rpc.call("getSnapshot", { refresh });
        if (mountedRef.current) {
          setSnapshot(result);
        }
      } catch {
        // Keep previous snapshot on transient RPC errors.
      } finally {
        if (mountedRef.current && refresh) {
          setRefreshingAll(false);
        }
      }
    },
    [rpc],
  );

  useEffect(() => {
    if (!enabled) return;
    void fetchSnapshot(false);
  }, [enabled, fetchSnapshot]);

  useRealtime("usage-updated", () => {
    if (!enabled) return;
    void fetchSnapshot(false);
  });

  const handleRefreshResource = useCallback(
    async (resource: UsageResource) => {
      setRefreshingKey(resource.key);
      try {
        const result = await rpc.call("refreshResource", {
          pluginId: resource.pluginId,
          resourceId: resource.resourceId,
        });
        if (mountedRef.current) {
          setSnapshot(result);
        }
      } catch {
        // Ignore transient refresh failure.
      } finally {
        if (mountedRef.current) {
          setRefreshingKey(null);
        }
      }
    },
    [rpc],
  );

  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  const resolveProviderIcon = useCallback(
    (resource: UsageResource) => {
      const exact = providerMap.get(resource.providerId);
      if (exact) return exact;
      if (resource.providerId === "acp-antigravity-acp" || resource.providerId === "antigravity-acp") {
        const matched = providers.find((p) => /antigravity|agy/i.test(`${p.id} ${p.displayName}`));
        if (matched) return matched;
        return {
          id: "acp-antigravity-acp",
          icon: { glyph: "provider-acp/registry-antigravity-acp" },
        };
      }
      return { id: resource.providerId };
    },
    [providerMap, providers],
  );
  const visibleResources = useMemo(
    () => (snapshot?.resources ?? []).filter(isResourceVisible),
    [snapshot],
  );

  const activeResource = useMemo(
    () => (openKey ? visibleResources.find((r) => r.key === openKey) ?? null : null),
    [openKey, visibleResources],
  );

  const activeAnchor = openKey ? rowRefs.current.get(openKey) ?? null : null;

  if (!enabled || !hostEl) return null;
  if (snapshot !== null && visibleResources.length === 0) return null;

  return createPortal(
    <section
      className="sbu-root"
      aria-label="Provider usage"
      data-testid="sidebar-usage-widget"
    >
      <div className="sbu-header">
        <span className="sbu-header-title">Usage</span>
        <button
          type="button"
          className="sbu-icon-btn"
          aria-label="Refresh all provider usage"
          title="Обновить все"
          disabled={refreshingAll}
          onClick={() => void fetchSnapshot(true)}
        >
          <svg
            viewBox="0 0 24 24"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={refreshingAll ? "sbu-spin" : undefined}
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </button>
      </div>

      <div className="sbu-list" role="list">
        {snapshot === null ? (
          <div className="sbu-loading">Загрузка…</div>
        ) : (
          visibleResources.map((resource) => {
            const primary = pickPrimaryWindow(resource.windows);
            const secondaryWarning = findSecondaryWarning(
              resource.windows,
              primary?.id ?? null,
              warningThreshold,
            );
            const isError =
              resource.status === "error" || resource.status === "unavailable";
            const pct = primary ? clampPercent(primary.usedPercent) : null;
            const tone = pct !== null ? usageTone(pct) : "normal";
            const shortName = formatShortProviderName(resource.label, resource.providerId);
            const isSelected = openKey === resource.key;

            return (
              <button
                key={resource.key}
                ref={(node) => {
                  if (node) rowRefs.current.set(resource.key, node);
                  else rowRefs.current.delete(resource.key);
                }}
                type="button"
                role="listitem"
                className={isSelected ? "sbu-row sbu-row-active" : "sbu-row"}
                aria-expanded={isSelected}
                aria-label={shortName}
                title={shortName}
                data-provider-id={resource.providerId}
                onClick={() =>
                  setOpenKey((prev) => (prev === resource.key ? null : resource.key))
                }
              >
                <span className="sbu-provider-icon">
                  <ProviderIcon
                    providerKind="agent"
                    provider={resolveProviderIcon(resource)}
                    className="size-3.5"
                  />
                </span>

                {isError ? (
                  <span className="sbu-error-pill" title={resource.message ?? "Ошибка"}>
                    <Icon name="AlertCircle" className="size-3" />
                    <span>Ошибка</span>
                  </span>
                ) : pct !== null ? (
                  <>
                    <div className="sbu-bar-track sbu-bar-track-sm">
                      <div
                        className={`sbu-bar-fill sbu-tone-${tone}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className={`sbu-pct sbu-tone-${tone}`}>{pct}%</span>
                    {secondaryWarning && (
                      <span
                        className={`sbu-warn-dot sbu-tone-${secondaryWarning.tone}`}
                        title={`${secondaryWarning.window.label}: ${clampPercent(secondaryWarning.window.usedPercent)}%`}
                        aria-label={`${secondaryWarning.window.label}: ${clampPercent(secondaryWarning.window.usedPercent)}%`}
                      />
                    )}
                  </>
                ) : (
                  <span className="sbu-muted-value">—</span>
                )}
              </button>
            );
          })
        )}
      </div>

      {activeResource && activeAnchor && (
        <UsagePopover
          resource={activeResource}
          providerInfo={resolveProviderIcon(activeResource)}
          anchorEl={activeAnchor}
          refreshing={refreshingKey === activeResource.key || refreshingAll}
          onRefresh={() => void handleRefreshResource(activeResource)}
          onClose={() => setOpenKey(null)}
        />
      )}
    </section>,
    hostEl,
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "sidebar-usage",
    component: SidebarUsageOverlay,
  });
});
