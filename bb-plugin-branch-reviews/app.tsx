import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  definePluginApp,
  experimental_lazy,
  experimental_useThread,
  useSettings,
  type ExperimentalThreadHeaderRowProps,
} from "@get-bb/plugin-sdk/app";
import "./app.css";

let active: { environmentId: string; threadId: string } | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => active;
const toggle = (target: typeof active) => {
  active = target && active?.threadId === target.threadId ? null : target;
  for (const listener of listeners) listener();
};
const openFloating = (target: NonNullable<typeof active>) => {
  active = target;
  for (const listener of listeners) listener();
};

const ReviewWindow = experimental_lazy(() => import("./window"));
const ReviewsPanelLazy = experimental_lazy(() => import("./window").then(mod => ({ default: mod.ReviewsPanel })));

const Overlay = () => {
  const target = useSyncExternalStore(subscribe, read);
  return target ? <ReviewWindow key={target.threadId + ":" + target.environmentId} environmentId={target.environmentId} close={() => toggle(null)} /> : null;
};

const PanelTab = ({ threadId }: { threadId: string }) => {
  const threadState = experimental_useThread(threadId);
  const environmentId = threadState.status === "ready" ? threadState.thread.environmentId : null;
  if (!environmentId) {
    return (
      <section className="br-panel" data-bb-plugin="branch-reviews">
        <p className="br-muted" style={{ padding: 12 }}>У этого треда нет рабочего окружения.</p>
      </section>
    );
  }
  return (
    <ReviewsPanelLazy
      key={threadId + ":" + environmentId}
      environmentId={environmentId}
      onPopOut={() => openFloating({ threadId, environmentId })}
    />
  );
};

const usePanelVisible = () => {
  const settings = useSettings();
  return settings.values?.displayMode !== "floating";
};

const title = "Ветки и ревью";
const tabContent = '[data-secondary-panel-tab-content], [data-testid="thread-secondary-panel-top-chrome"] [data-sidebar-split-tab-group]';
const pane = "[data-split-pane-id]";

const DiffButton = ({ threadId, environment }: ExperimentalThreadHeaderRowProps) => {
  const settings = useSettings();
  const isFloatingMode = settings.values?.displayMode === "floating";
  const anchor = useRef<HTMLSpanElement>(null);
  const [mount, setMount] = useState<HTMLSpanElement | null>(null);
  const environmentId = environment?.id;
  useEffect(() => {
    if (!environmentId || !isFloatingMode) {
      setMount(null);
      return;
    }
    const threadPane = anchor.current?.closest(pane);
    const host = document.createElement("span");
    host.dataset.bbPlugin = "branch-reviews";
    let frame = 0;
    const place = () => {
      const local = threadPane?.querySelectorAll(tabContent);
      const anchors = [...document.querySelectorAll("[data-branch-reviews-anchor]")];
      const focused = anchors.find(marker => marker.closest(pane + '[data-focused="true"]'));
      const shared = focused ?? (anchors.length === 1 ? anchors[0] : null);
      const strips = local?.length ? local : shared === anchor.current ? document.querySelectorAll(tabContent) : null;
      const strip = strips?.length === 1 ? strips[0] : null;
      const item = strip && [...strip.children].find(tab => tab.querySelector('[data-tab-pill] button[aria-label="Show diff panel"]') ||
        tab.querySelector("[data-tab-pill] button span[title]")?.textContent === "Diff");
      if (item && item.nextElementSibling !== host) item.after(host);
      if (!item) host.remove();
      setMount(item ? host : null);
    };
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
    });
    place();
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-focused"] });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); host.remove(); setMount(null); };
  }, [environmentId, isFloatingMode]);
  if (!isFloatingMode) return null;
  const launch = () => { if (environmentId) toggle({ threadId, environmentId }); };
  return <><span ref={anchor} hidden data-branch-reviews-anchor />{mount && createPortal(
    <button className="br-diff-button" type="button" title={title} aria-label={title} onClick={launch}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="18" r="3" />
        <path d="M6 9v6M18 15v-5a4 4 0 0 0-4-4h-3m3-3-3 3 3 3" />
      </svg>
    </button>, mount)}</>;
};

export default definePluginApp(app => {
  app.slots.experimental_tab({
    id: "reviews",
    context: { kind: "thread" },
    availability: "fixed",
    title,
    tooltip: "Ветки, PR/MR и проверки CI",
    icon: "GitPullRequest",
    layout: "flush",
    component: PanelTab,
    useVisible: usePanelVisible,
  });
  app.slots.experimental_threadHeaderRow({ id: "diff-button", component: DiffButton });
  app.slots.experimental_appOverlay({ id: "review-window", component: Overlay });
});
