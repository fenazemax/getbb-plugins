import { useSyncExternalStore } from "react";
import type { PluginFileOpenerSource } from "@get-bb/plugin-sdk/app";
import type { DocKind } from "./contract";
import { basenameOf, fitWindow, type WindowBounds } from "./window-bounds";

export type MarkdownViewMode = "preview" | "raw" | "edit";

export type ReaderTab =
  | {
      id: string;
      kind: DocKind;
      origin: "local";
      path: string;
      title: string;
      viewMode: MarkdownViewMode;
    }
  | {
      id: string;
      kind: DocKind;
      origin: "workspace";
      environmentId: string;
      path: string;
      title: string;
      viewMode: MarkdownViewMode;
    }
  | {
      id: string;
      kind: DocKind;
      origin: "bb-opener";
      path: string;
      source: PluginFileOpenerSource;
      title: string;
      viewMode: MarkdownViewMode;
    };

export type WindowMode = "closed" | "open" | "minimized";

export type ReaderState = {
  mode: WindowMode;
  maximized: boolean;
  tabs: ReaderTab[];
  activeTabId: string | null;
  bounds: WindowBounds;
  showToc: boolean;
};

const STORAGE_KEY = "bb.floating-preview.state.v1";

function defaultBounds(): WindowBounds {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const width = Math.min(920, Math.max(520, vw - 80));
  const height = Math.min(680, Math.max(420, vh - 80));
  return fitWindow(
    {
      left: Math.round((vw - width) / 2),
      top: Math.round((vh - height) / 2),
      width,
      height,
    },
    { width: vw, height: vh },
  );
}

function loadInitialState(): ReaderState {
  const fallback: ReaderState = {
    mode: "closed",
    maximized: false,
    tabs: [],
    activeTabId: null,
    bounds: defaultBounds(),
    showToc: false,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ReaderState>;
    const tabs = Array.isArray(parsed.tabs) ? parsed.tabs.filter((t) => t && typeof t.id === "string") : [];
    const activeTabId =
      typeof parsed.activeTabId === "string" && tabs.some((t) => t.id === parsed.activeTabId)
        ? parsed.activeTabId
        : tabs[0]?.id ?? null;
    const bounds =
      parsed.bounds &&
      typeof parsed.bounds.left === "number" &&
      typeof parsed.bounds.top === "number" &&
      typeof parsed.bounds.width === "number" &&
      typeof parsed.bounds.height === "number"
        ? fitWindow(parsed.bounds, { width: window.innerWidth, height: window.innerHeight })
        : defaultBounds();
    return {
      mode: parsed.mode === "open" || parsed.mode === "minimized" ? parsed.mode : "closed",
      maximized: Boolean(parsed.maximized),
      tabs,
      activeTabId,
      bounds,
      showToc: Boolean(parsed.showToc),
    };
  } catch {
    return fallback;
  }
}

let state: ReaderState = loadInitialState();
const listeners = new Set<() => void>();

function persist() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors.
  }
}

function emit(next: ReaderState) {
  state = next;
  persist();
  listeners.forEach((l) => l());
}

export function useReaderState(): ReaderState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function openLocalTab(filePath: string, kind: DocKind) {
  const normalized = filePath.trim();
  const id = `local:${normalized.toLowerCase()}`;
  const existing = state.tabs.find((t) => t.id === id);
  if (existing) {
    emit({ ...state, mode: "open", activeTabId: existing.id });
    return;
  }
  const tab: ReaderTab = {
    id,
    kind,
    origin: "local",
    path: normalized,
    title: basenameOf(normalized),
    viewMode: "preview",
  };
  emit({
    ...state,
    mode: "open",
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
  });
}

export function openWorkspaceTab(environmentId: string, relPath: string, kind: DocKind) {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const id = `ws:${environmentId}:${normalized}`;
  const existing = state.tabs.find((t) => t.id === id);
  if (existing) {
    emit({ ...state, mode: "open", activeTabId: existing.id });
    return;
  }
  const tab: ReaderTab = {
    id,
    kind,
    origin: "workspace",
    environmentId,
    path: normalized,
    title: basenameOf(normalized),
    viewMode: "preview",
  };
  emit({
    ...state,
    mode: "open",
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
  });
}

export function openBbOpenerTab(filePath: string, source: PluginFileOpenerSource, kind: DocKind) {
  if (source.kind === "workspace" && source.environmentId) {
    openWorkspaceTab(source.environmentId, filePath, kind);
    return;
  }
  const key = `${source.kind}:${source.environmentId ?? ""}:${source.projectId ?? ""}:${source.threadId ?? ""}:${filePath}`;
  const id = `bb:${key}`;
  const existing = state.tabs.find((t) => t.id === id);
  if (existing) {
    emit({ ...state, mode: "open", activeTabId: existing.id });
    return;
  }
  const tab: ReaderTab = {
    id,
    kind,
    origin: "bb-opener",
    path: filePath,
    source,
    title: basenameOf(filePath),
    viewMode: "preview",
  };
  emit({
    ...state,
    mode: "open",
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
  });
}

export function setActiveTab(tabId: string) {
  if (state.activeTabId === tabId) return;
  emit({ ...state, activeTabId: tabId });
}

export function closeTab(tabId: string) {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const nextTabs = state.tabs.filter((t) => t.id !== tabId);
  let nextActive = state.activeTabId;
  if (state.activeTabId === tabId) {
    const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)];
    nextActive = fallback ? fallback.id : null;
  }
  emit({ ...state, tabs: nextTabs, activeTabId: nextActive });
}

export function setTabViewMode(tabId: string, viewMode: MarkdownViewMode) {
  emit({
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, viewMode } : t)),
  });
}

export function toggleReaderWindow() {
  if (state.mode === "open") {
    emit({ ...state, mode: "minimized" });
  } else {
    emit({ ...state, mode: "open" });
  }
}

export function openReaderWindow() {
  emit({ ...state, mode: "open" });
}

export function minimizeReaderWindow() {
  emit({ ...state, mode: "minimized" });
}

export function closeReaderWindow() {
  emit({ ...state, mode: "closed" });
}

export function toggleMaximizeWindow() {
  emit({ ...state, maximized: !state.maximized });
}

export function setWindowBounds(bounds: WindowBounds) {
  emit({ ...state, bounds });
}

export function toggleToc() {
  emit({ ...state, showToc: !state.showToc });
}
