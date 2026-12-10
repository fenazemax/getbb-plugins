import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  experimental_Icon as Icon,
  experimental_ProviderIcon as ProviderIcon,
  type ExperimentalProviderIconProps,
} from "@get-bb/plugin-sdk/app";
import {
  clampPercent,
  formatResetTime,
  formatUpdatedAt,
  usageTone,
  type UsageResource,
} from "./usage-model";

type UsagePopoverProps = {
  resource: UsageResource;
  providerInfo: ExperimentalProviderIconProps["provider"] | undefined;
  anchorEl: HTMLElement;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
};

const POPOVER_WIDTH = 284;
const VIEWPORT_MARGIN = 10;
const ANCHOR_GAP = 10;

export function UsagePopover({
  resource,
  providerInfo,
  anchorEl,
  refreshing,
  onRefresh,
  onClose,
}: UsagePopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useLayoutEffect(() => {
    const compute = () => {
      if (!anchorEl.isConnected) {
        onClose();
        return;
      }
      const rect = anchorEl.getBoundingClientRect();
      const popHeight = popoverRef.current?.offsetHeight ?? 200;
      const popWidth = popoverRef.current?.offsetWidth ?? POPOVER_WIDTH;

      let left = rect.right + ANCHOR_GAP;
      if (left + popWidth + VIEWPORT_MARGIN > window.innerWidth) {
        left = Math.max(VIEWPORT_MARGIN, rect.left - popWidth - ANCHOR_GAP);
      }

      let top = rect.bottom - popHeight;
      if (top < VIEWPORT_MARGIN) {
        top = VIEWPORT_MARGIN;
      }
      if (top + popHeight + VIEWPORT_MARGIN > window.innerHeight) {
        top = Math.max(VIEWPORT_MARGIN, window.innerHeight - popHeight - VIEWPORT_MARGIN);
      }

      setPos({ left: Math.round(left), top: Math.round(top) });
    };

    compute();
    window.addEventListener("resize", compute);
    window.addEventListener("scroll", compute, true);
    return () => {
      window.removeEventListener("resize", compute);
      window.removeEventListener("scroll", compute, true);
    };
  }, [anchorEl, resource.windows.length, resource.status, onClose]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorEl.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchorEl, onClose]);

  const updatedLabel = formatUpdatedAt(resource.observedAt, nowMs);
  const displayTitle = /^opencode$/i.test(resource.label.trim())
    ? "OpenCode"
    : resource.label;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`${displayTitle} usage details`}
      data-bb-plugin="sidebar-usage-popover"
      className="sbu-popover"
      style={
        pos
          ? { left: `${pos.left}px`, top: `${pos.top}px`, visibility: "visible" }
          : { left: "-9999px", top: "-9999px", visibility: "hidden" }
      }
    >
      <div className="sbu-popover-header">
        <div className="sbu-popover-title-wrap">
          <span className="sbu-provider-icon">
            <ProviderIcon
              providerKind="agent"
              provider={providerInfo ?? { id: resource.providerId }}
              className="size-3.5"
            />
          </span>
          <span className="sbu-popover-title">{displayTitle}</span>
          {resource.planLabel && <span className="sbu-plan-badge">{resource.planLabel}</span>}
        </div>
        <button
          type="button"
          className="sbu-icon-btn"
          aria-label={`Refresh ${displayTitle} usage`}
          title="Обновить"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <svg
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={refreshing ? "sbu-spin" : undefined}
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </button>
      </div>

      {resource.status === "error" || resource.status === "unavailable" ? (
        <div className="sbu-popover-error" role="alert">
          <Icon name="AlertCircle" className="size-3.5 shrink-0" />
          <span>{resource.message ?? "Не удалось получить данные об использовании."}</span>
        </div>
      ) : resource.windows.length === 0 ? (
        <div className="sbu-popover-empty">Нет активных лимитов для этого аккаунта.</div>
      ) : (
        <div className="sbu-popover-windows">
          {resource.windows.map((win) => {
            const pct = clampPercent(win.usedPercent);
            const tone = usageTone(pct);
            const resetLabel = formatResetTime(win.resetsAt, nowMs);
            return (
              <div key={win.id} className="sbu-window-item">
                <div className="sbu-window-top">
                  <span className="sbu-window-label">
                    {win.label}
                    {win.model ? <span className="sbu-window-model"> · {win.model}</span> : null}
                  </span>
                  <span className={`sbu-window-pct sbu-tone-${tone}`}>{pct}%</span>
                </div>
                <div className="sbu-bar-track sbu-bar-track-md">
                  <div
                    className={`sbu-bar-fill sbu-tone-${tone}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {resetLabel && <div className="sbu-window-reset">Сброс: {resetLabel}</div>}
              </div>
            );
          })}
        </div>
      )}

      {(resource.accountEmail || updatedLabel) && (
        <div className="sbu-popover-footer">
          <span className="sbu-popover-email" title={resource.accountEmail ?? undefined}>
            {resource.accountEmail ?? ""}
          </span>
          {updatedLabel && <span className="sbu-popover-updated">{updatedLabel}</span>}
        </div>
      )}
    </div>,
    document.body,
  );
}
