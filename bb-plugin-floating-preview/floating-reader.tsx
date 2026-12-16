import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Markdown,
  experimental_appendQuoteToDraft,
  experimental_useActiveComposer,
  useBbContext,
  useRealtime,
  useRpc,
  useSdk,
  type PluginFileOpenerSource,
} from "@get-bb/plugin-sdk/app";
import type { DocLocator, WorkspaceDocItem, rpcContract } from "./contract";
import {
  closeReaderWindow,
  closeTab,
  minimizeReaderWindow,
  openLocalTab,
  openReaderWindow,
  openWorkspaceTab,
  setActiveTab,
  setTabViewMode,
  setWindowBounds,
  toggleMaximizeWindow,
  toggleToc,
  useReaderState,
  type MarkdownViewMode,
  type ReaderTab,
} from "./reader-store";
import {
  adjustWindow,
  detectDocKindFromPath,
  fitWindow,
  parseMarkdownHeadings,
  type WindowBounds,
} from "./window-bounds";

type LoadedDoc =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      kind: "markdown";
      displayPath: string;
      content: string;
      writable: boolean;
      mtimeMs: number;
    }
  | {
      status: "ready";
      kind: "pdf";
      displayPath: string;
      blobUrl: string;
      sizeBytes: number;
    };

function encodePathSegments(filePath: string): string {
  return filePath
    .replace(/^\/+/u, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}

function buildBbFileUrl(filePath: string, source: PluginFileOpenerSource): string | null {
  const encoded = encodePathSegments(filePath);
  switch (source.kind) {
    case "workspace":
      if (source.environmentId !== null) {
        return `/api/v1/environments/${encodeURIComponent(source.environmentId)}/files/${encoded}`;
      }
      if (source.projectId !== null) {
        const base = `/api/v1/projects/${encodeURIComponent(source.projectId)}`;
        return source.experimental_hostId
          ? `${base}/hosts/${encodeURIComponent(source.experimental_hostId)}/files/${encoded}`
          : `${base}/files/${encoded}`;
      }
      return null;
    case "host":
      return source.experimental_hostId
        ? `/api/v1/hosts/${encodeURIComponent(source.experimental_hostId)}/files/${encoded}`
        : source.threadId === null
          ? null
          : `/api/v1/threads/${encodeURIComponent(source.threadId)}/host-files/${encoded}`;
    case "thread-storage":
      return source.threadId === null
        ? null
        : `/api/v1/threads/${encodeURIComponent(source.threadId)}/thread-storage/files/${encoded}`;
  }
}

function base64ToPdfBlobUrl(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "application/pdf" });
  return URL.createObjectURL(blob);
}

function tabToLocator(tab: ReaderTab): DocLocator | null {
  if (tab.origin === "local") {
    return { source: "local", path: tab.path };
  }
  if (tab.origin === "workspace") {
    return { source: "workspace", environmentId: tab.environmentId, path: tab.path };
  }
  return null;
}

type Gesture = {
  kind: "move" | "resize";
  pointerId: number;
  startX: number;
  startY: number;
  bounds: WindowBounds;
};

const getViewport = () => ({ width: window.innerWidth, height: window.innerHeight });

export function FloatingReaderOverlay() {
  const state = useReaderState();
  const rpc = useRpc<typeof rpcContract>();
  const sdk = useSdk();
  const bbCtx = useBbContext();
  const activeComposer = experimental_useActiveComposer();

  useRealtime("open-local-file", (payload) => {
    if (
      payload &&
      typeof payload === "object" &&
      "path" in payload &&
      typeof (payload as { path?: unknown }).path === "string"
    ) {
      const filePath = (payload as { path: string }).path;
      const rawKind = (payload as { kind?: unknown }).kind;
      const kind =
        rawKind === "pdf" || rawKind === "markdown"
          ? rawKind
          : detectDocKindFromPath(filePath) ?? "markdown";
      openLocalTab(filePath, kind);
    }
  });

  const [docsByTab, setDocsByTab] = useState<Map<string, LoadedDoc>>(() => new Map());
  const [draftsByTab, setDraftsByTab] = useState<Map<string, string>>(() => new Map());
  const [savingTabId, setSavingTabId] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [chatToast, setChatToast] = useState<string | null>(null);
  const [isInteracting, setIsInteracting] = useState(false);

  // "+" file picker popover state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [workspaceDocs, setWorkspaceDocs] = useState<WorkspaceDocItem[]>([]);
  const [workspaceEnvId, setWorkspaceEnvId] = useState<string | null>(null);
  const [workspaceFilter, setWorkspaceFilter] = useState("");
  const [loadingWorkspaceDocs, setLoadingWorkspaceDocs] = useState(false);

  const gestureRef = useRef<Gesture | null>(null);
  const blobUrlsRef = useRef<Map<string, string>>(new Map());
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const activeTab = useMemo(
    () => state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0] ?? null,
    [state.tabs, state.activeTabId],
  );

  // Clean up blob URLs for closed tabs
  useEffect(() => {
    const activeIds = new Set(state.tabs.map((t) => t.id));
    for (const [tabId, url] of blobUrlsRef.current.entries()) {
      if (!activeIds.has(tabId)) {
        URL.revokeObjectURL(url);
        blobUrlsRef.current.delete(tabId);
      }
    }
  }, [state.tabs]);

  // Clean up all blob URLs on unmount
  useEffect(() => {
    return () => {
      for (const url of blobUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      blobUrlsRef.current.clear();
    };
  }, []);

  // Clamp bounds on window resize
  useLayoutEffect(() => {
    const onResize = () => {
      gestureRef.current = null;
      setIsInteracting(false);
      setWindowBounds(fitWindow(state.bounds, getViewport()));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [state.bounds]);

  // Close picker on outside click
  useEffect(() => {
    if (!pickerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [pickerOpen]);

  // Load current thread's workspace docs when picker opens
  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    const threadId = bbCtx.threadId;
    if (!threadId) {
      setWorkspaceEnvId(null);
      setWorkspaceDocs([]);
      return;
    }
    setLoadingWorkspaceDocs(true);
    void sdk.threads
      .get({ threadId })
      .then(async (thread) => {
        if (cancelled) return;
        const envId = thread.environmentId ?? null;
        setWorkspaceEnvId(envId);
        if (!envId) {
          setWorkspaceDocs([]);
          return;
        }
        const res = await rpc.call("listWorkspaceDocs", { environmentId: envId });
        if (!cancelled) {
          setWorkspaceDocs(res.files);
        }
      })
      .catch(() => {
        if (!cancelled) setWorkspaceDocs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingWorkspaceDocs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pickerOpen, bbCtx.threadId, sdk, rpc]);

  const loadTabContent = useCallback(
    async (tab: ReaderTab) => {
      setDocsByTab((prev) => {
        const next = new Map(prev);
        next.set(tab.id, { status: "loading" });
        return next;
      });

      try {
        const locator = tabToLocator(tab);
        if (locator) {
          const result = await rpc.call("readDoc", locator);
          if (result.kind === "pdf") {
            const prevUrl = blobUrlsRef.current.get(tab.id);
            if (prevUrl) URL.revokeObjectURL(prevUrl);
            const blobUrl = base64ToPdfBlobUrl(result.base64);
            blobUrlsRef.current.set(tab.id, blobUrl);
            setDocsByTab((prev) => {
              const next = new Map(prev);
              next.set(tab.id, {
                status: "ready",
                kind: "pdf",
                displayPath: result.displayPath,
                blobUrl,
                sizeBytes: result.sizeBytes,
              });
              return next;
            });
          } else {
            setDocsByTab((prev) => {
              const next = new Map(prev);
              next.set(tab.id, {
                status: "ready",
                kind: "markdown",
                displayPath: result.displayPath,
                content: result.content,
                writable: result.writable,
                mtimeMs: result.mtimeMs,
              });
              return next;
            });
            setDraftsByTab((prev) => {
              const next = new Map(prev);
              next.delete(tab.id);
              return next;
            });
          }
          return;
        }

        // BB fileOpener source (host / thread-storage / project)
        if (tab.origin === "bb-opener") {
          const url = buildBbFileUrl(tab.path, tab.source);
          if (!url) throw new Error("Не удалось построить URL файла BB.");
          const res = await fetch(url, { credentials: "same-origin" });
          if (!res.ok) throw new Error(`Ошибка загрузки файла (${res.status}).`);
          if (tab.kind === "pdf") {
            const blob = await res.blob();
            const prevUrl = blobUrlsRef.current.get(tab.id);
            if (prevUrl) URL.revokeObjectURL(prevUrl);
            const blobUrl = URL.createObjectURL(blob);
            blobUrlsRef.current.set(tab.id, blobUrl);
            setDocsByTab((prev) => {
              const next = new Map(prev);
              next.set(tab.id, {
                status: "ready",
                kind: "pdf",
                displayPath: tab.path,
                blobUrl,
                sizeBytes: blob.size,
              });
              return next;
            });
          } else {
            const text = await res.text();
            setDocsByTab((prev) => {
              const next = new Map(prev);
              next.set(tab.id, {
                status: "ready",
                kind: "markdown",
                displayPath: tab.path,
                content: text,
                writable: false,
                mtimeMs: Date.now(),
              });
              return next;
            });
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDocsByTab((prev) => {
          const next = new Map(prev);
          next.set(tab.id, { status: "error", message });
          return next;
        });
      }
    },
    [rpc],
  );

  // Auto-load active tab when opened or switched
  useEffect(() => {
    if (state.mode !== "open" || !activeTab) return;
    if (!docsByTab.has(activeTab.id)) {
      void loadTabContent(activeTab);
    }
  }, [state.mode, activeTab, docsByTab, loadTabContent]);

  const activeDoc = activeTab ? docsByTab.get(activeTab.id) ?? { status: "loading" as const } : null;
  const activeDraft = activeTab ? draftsByTab.get(activeTab.id) : undefined;
  const activeMarkdownContent =
    activeDoc?.status === "ready" && activeDoc.kind === "markdown"
      ? activeDraft ?? activeDoc.content
      : "";
  const isDirty =
    Boolean(activeTab) &&
    activeDoc?.status === "ready" &&
    activeDoc.kind === "markdown" &&
    activeDraft !== undefined &&
    activeDraft !== activeDoc.content;

  const headings = useMemo(() => {
    if (!activeTab || activeTab.kind !== "markdown") return [];
    return parseMarkdownHeadings(activeMarkdownContent);
  }, [activeTab, activeMarkdownContent]);

  const handleSaveMarkdown = useCallback(async () => {
    if (!activeTab || activeDoc?.status !== "ready" || activeDoc.kind !== "markdown") return;
    const locator = tabToLocator(activeTab);
    if (!locator) return;
    const nextContent = draftsByTab.get(activeTab.id);
    if (nextContent === undefined || nextContent === activeDoc.content) return;

    setSavingTabId(activeTab.id);
    try {
      const res = await rpc.call("writeMarkdown", { locator, content: nextContent });
      setDocsByTab((prev) => {
        const next = new Map(prev);
        next.set(activeTab.id, {
          ...activeDoc,
          content: nextContent,
          mtimeMs: res.mtimeMs,
        });
        return next;
      });
      setDraftsByTab((prev) => {
        const next = new Map(prev);
        next.delete(activeTab.id);
        return next;
      });
      setSaveToast("Сохранено ✓");
      window.setTimeout(() => setSaveToast(null), 1800);
    } catch (err) {
      setSaveToast(err instanceof Error ? err.message : "Ошибка сохранения");
      window.setTimeout(() => setSaveToast(null), 3000);
    } finally {
      setSavingTabId(null);
    }
  }, [activeTab, activeDoc, draftsByTab, rpc]);

  const handleSendToChat = useCallback(async () => {
    if (!activeComposer || !activeTab) {
      setChatToast("Откройте тред с чатом");
      window.setTimeout(() => setChatToast(null), 2000);
      return;
    }

    let selected = window.getSelection()?.toString().trim() ?? "";
    if (!selected && activeTab.kind === "pdf") {
      try {
        selected = (await navigator.clipboard.readText()).trim();
      } catch {
        // Clipboard permission denied or unavailable.
      }
    }

    const displayName = activeTab.title;
    const quoteText = selected
      ? `Из \`${displayName}\`:\n${selected}`
      : `Посмотри файл \`${activeDoc?.status === "ready" ? activeDoc.displayPath : activeTab.path}\``;

    activeComposer.replace((current) => experimental_appendQuoteToDraft(current, quoteText));
    setChatToast(selected ? "Цитата добавлена в чат ✓" : "Путь добавлен в чат ✓");
    window.setTimeout(() => setChatToast(null), 2000);
  }, [activeComposer, activeTab, activeDoc]);

  const handlePickFromDisk = useCallback(async () => {
    setPickerError(null);
    try {
      const res = await rpc.call("pickLocalFiles", {});
      if (res.cancelled || res.paths.length === 0) return;
      for (const filePath of res.paths) {
        const kind = detectDocKindFromPath(filePath);
        if (kind) {
          openLocalTab(filePath, kind);
        }
      }
      setPickerOpen(false);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : String(err));
    }
  }, [rpc]);

  const handleOpenManualPath = useCallback(() => {
    const cleaned = manualPath.trim().replace(/^["']|["']$/g, "");
    if (!cleaned) return;
    const kind = detectDocKindFromPath(cleaned);
    if (!kind) {
      setPickerError("Поддерживаются только .pdf, .md, .markdown и .mdx");
      return;
    }
    setPickerError(null);
    openLocalTab(cleaned, kind);
    setManualPath("");
    setPickerOpen(false);
  }, [manualPath]);

  const scrollToHeading = useCallback((headingIndex: number) => {
    const container = previewContainerRef.current;
    if (!container) return;
    const nodes = container.querySelectorAll("h1, h2, h3, h4");
    const target = nodes[headingIndex];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const beginGesture = (kind: Gesture["kind"], e: ReactPointerEvent<HTMLElement>) => {
    if (state.maximized) return;
    if (e.button !== 0 || !e.isPrimary) return;
    if (kind === "move" && (e.target as Element).closest("button, input, textarea, [data-no-drag]")) {
      return;
    }
    gestureRef.current = {
      kind,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      bounds: state.bounds,
    };
    setIsInteracting(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const updateGesture = (e: ReactPointerEvent<HTMLElement>) => {
    const active = gestureRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    const nextBounds = adjustWindow(
      active.bounds,
      active.kind,
      e.clientX - active.startX,
      e.clientY - active.startY,
      getViewport(),
    );
    setWindowBounds(nextBounds);
  };

  const endGesture = (e: ReactPointerEvent<HTMLElement>) => {
    if (gestureRef.current?.pointerId === e.pointerId) {
      gestureRef.current = null;
      setIsInteracting(false);
    }
  };

  const handleEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void handleSaveMarkdown();
      return;
    }
    if (e.key === "Tab" && activeTab) {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = `${target.value.slice(0, start)}  ${target.value.slice(end)}`;
      setDraftsByTab((prev) => {
        const next = new Map(prev);
        next.set(activeTab.id, nextValue);
        return next;
      });
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  const filteredWorkspaceDocs = useMemo(() => {
    const q = workspaceFilter.trim().toLowerCase();
    if (!q) return workspaceDocs.slice(0, 60);
    return workspaceDocs.filter((d) => d.path.toLowerCase().includes(q)).slice(0, 60);
  }, [workspaceDocs, workspaceFilter]);

  if (state.mode === "closed") return null;

  if (state.mode === "minimized") {
    return (
      <div className="fr-minimized-chip" role="region" aria-label="Свёрнутый ридер">
        <button type="button" className="fr-chip-main" onClick={openReaderWindow}>
          <span className="fr-chip-icon" aria-hidden="true">
            {activeTab?.kind === "pdf" ? "📄" : "📝"}
          </span>
          <span className="fr-chip-title">{activeTab ? activeTab.title : "Ридер PDF / MD"}</span>
          {state.tabs.length > 1 && <span className="fr-chip-count">{state.tabs.length}</span>}
        </button>
        <button
          type="button"
          className="fr-chip-close"
          title="Закрыть ридер"
          aria-label="Закрыть ридер"
          onClick={closeReaderWindow}
        >
          ×
        </button>
      </div>
    );
  }

  const windowStyle = state.maximized
    ? { left: 12, top: 12, width: "calc(100vw - 24px)", height: "calc(100vh - 24px)" }
    : state.bounds;

  return (
    <section
      className={`fr-window${state.maximized ? " is-maximized" : ""}${isInteracting ? " is-interacting" : ""}`}
      style={windowStyle}
      role="dialog"
      aria-label="Плавающий ридер PDF и Markdown"
    >
      {/* Top tab bar & drag handle */}
      <header
        className="fr-titlebar"
        onPointerDown={(e) => beginGesture("move", e)}
        onPointerMove={updateGesture}
        onLostPointerCapture={endGesture}
        onDoubleClick={(e) => {
          if (!(e.target as Element).closest("button")) toggleMaximizeWindow();
        }}
      >
        <div className="fr-tabs-strip" role="tablist" aria-label="Открытые файлы">
          {state.tabs.map((tab) => {
            const isActive = activeTab?.id === tab.id;
            const doc = docsByTab.get(tab.id);
            const draft = draftsByTab.get(tab.id);
            const tabDirty =
              doc?.status === "ready" &&
              doc.kind === "markdown" &&
              draft !== undefined &&
              draft !== doc.content;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`fr-tab${isActive ? " is-active" : ""}`}
                title={tab.path}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.id);
                  }
                }}
              >
                <button
                  type="button"
                  className="fr-tab-btn"
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span className={`fr-tab-badge is-${tab.kind}`}>
                    {tab.kind === "pdf" ? "PDF" : "MD"}
                  </span>
                  <span className="fr-tab-label">{tab.title}</span>
                  {tabDirty && <span className="fr-tab-dirty" title="Есть несохранённые изменения" />}
                </button>
                <button
                  type="button"
                  className="fr-tab-close"
                  title="Закрыть вкладку"
                  aria-label={`Закрыть ${tab.title}`}
                  onClick={() => closeTab(tab.id)}
                >
                  ×
                </button>
              </div>
            );
          })}

          <div className="fr-add-wrap" ref={pickerRef} data-no-drag>
            <button
              type="button"
              className="fr-icon-btn fr-add-btn"
              title="Открыть PDF или Markdown"
              aria-label="Открыть файл"
              onClick={() => setPickerOpen((v) => !v)}
            >
              +
            </button>

            {pickerOpen && (
              <div className="fr-picker-popover">
                <button type="button" className="fr-picker-primary" onClick={() => void handlePickFromDisk()}>
                  Выбрать файл с диска…
                </button>

                <div className="fr-picker-manual">
                  <input
                    type="text"
                    className="fr-input"
                    placeholder="Путь к .pdf или .md (например C:\...\book.pdf)"
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleOpenManualPath();
                    }}
                  />
                  <button type="button" className="fr-btn-sm" onClick={handleOpenManualPath}>
                    Открыть
                  </button>
                </div>

                {pickerError && <div className="fr-picker-error">{pickerError}</div>}

                {workspaceEnvId && (
                  <div className="fr-picker-workspace">
                    <div className="fr-picker-section-header">
                      <span>Файлы текущего проекта</span>
                      {workspaceDocs.length > 6 && (
                        <input
                          type="text"
                          className="fr-input fr-input-xs"
                          placeholder="Фильтр…"
                          value={workspaceFilter}
                          onChange={(e) => setWorkspaceFilter(e.target.value)}
                        />
                      )}
                    </div>
                    {loadingWorkspaceDocs ? (
                      <div className="fr-picker-empty">Сканирование…</div>
                    ) : filteredWorkspaceDocs.length === 0 ? (
                      <div className="fr-picker-empty">Нет .pdf / .md файлов</div>
                    ) : (
                      <ul className="fr-picker-list">
                        {filteredWorkspaceDocs.map((item) => (
                          <li key={item.path}>
                            <button
                              type="button"
                              className="fr-picker-item"
                              title={item.path}
                              onClick={() => {
                                openWorkspaceTab(workspaceEnvId, item.path, item.kind);
                                setPickerOpen(false);
                              }}
                            >
                              <span className={`fr-tab-badge is-${item.kind}`}>
                                {item.kind === "pdf" ? "PDF" : "MD"}
                              </span>
                              <span className="fr-picker-item-path">{item.path}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="fr-window-controls">
          <button
            type="button"
            className="fr-chat-btn"
            title={
              activeTab?.kind === "pdf"
                ? "Вставить скопированный из PDF текст (или путь) в активный чат"
                : "Вставить выделенный текст (или путь) в активный чат"
            }
            onClick={() => void handleSendToChat()}
            disabled={!activeTab}
          >
            В чат
          </button>
          <button
            type="button"
            className="fr-icon-btn"
            title={state.maximized ? "Восстановить размер" : "Развернуть на весь экран"}
            aria-label={state.maximized ? "Восстановить размер" : "Развернуть"}
            onClick={toggleMaximizeWindow}
          >
            {state.maximized ? "❐" : "⤢"}
          </button>
          <button
            type="button"
            className="fr-icon-btn"
            title="Свернуть в угол"
            aria-label="Свернуть"
            onClick={minimizeReaderWindow}
          >
            —
          </button>
          <button
            type="button"
            className="fr-icon-btn fr-close-btn"
            title="Закрыть окно"
            aria-label="Закрыть"
            onClick={closeReaderWindow}
          >
            ×
          </button>
        </div>
      </header>

      {/* Secondary toolbar for active tab */}
      {activeTab && (
        <div className="fr-subbar">
          <span
            className="fr-path"
            title="Нажмите, чтобы скопировать путь"
            onClick={() => {
              const p = activeDoc?.status === "ready" ? activeDoc.displayPath : activeTab.path;
              void navigator.clipboard.writeText(p).catch(() => {});
              setSaveToast("Путь скопирован");
              window.setTimeout(() => setSaveToast(null), 1500);
            }}
          >
            {activeDoc?.status === "ready" ? activeDoc.displayPath : activeTab.path}
          </span>

          <div className="fr-subbar-actions">
            {(saveToast || chatToast) && (
              <span className="fr-toast">{saveToast ?? chatToast}</span>
            )}

            <button
              type="button"
              className="fr-icon-btn"
              title="Обновить файл"
              aria-label="Обновить файл"
              onClick={() => void loadTabContent(activeTab)}
            >
              ↻
            </button>

            {activeTab.kind === "markdown" && (
              <>
                <div className="fr-mode-group" role="group" aria-label="Режим просмотра Markdown">
                  {(
                    [
                      ["raw", "Raw"],
                      ["edit", "Edit"],
                      ["preview", "Preview"],
                    ] as Array<[MarkdownViewMode, string]>
                  ).map(([mode, label]) => {
                    const disabled =
                      mode === "edit" &&
                      activeDoc?.status === "ready" &&
                      activeDoc.kind === "markdown" &&
                      !activeDoc.writable;
                    return (
                      <button
                        key={mode}
                        type="button"
                        disabled={disabled}
                        className={`fr-mode-btn${activeTab.viewMode === mode ? " is-active" : ""}`}
                        onClick={() => setTabViewMode(activeTab.id, mode)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {activeTab.viewMode === "edit" && (
                  <button
                    type="button"
                    className="fr-btn-sm fr-save-btn"
                    disabled={!isDirty || savingTabId === activeTab.id}
                    title="Сохранить (Ctrl+S)"
                    onClick={() => void handleSaveMarkdown()}
                  >
                    {savingTabId === activeTab.id ? "…" : "Сохранить"}
                  </button>
                )}

                {activeTab.viewMode === "preview" && headings.length > 0 && (
                  <button
                    type="button"
                    className={`fr-icon-btn${state.showToc ? " is-active" : ""}`}
                    title="Оглавление (ToC)"
                    aria-label="Оглавление"
                    onClick={toggleToc}
                  >
                    ☰
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="fr-body">
        {!activeTab ? (
          <div className="fr-empty">
            <div className="fr-empty-title">Нет открытых файлов</div>
            <div className="fr-empty-desc">
              Откройте PDF-книгу или Markdown-файл с диска, из текущего проекта или кнопкой «В окно» в правом превью BB.
            </div>
            <button type="button" className="fr-picker-primary" onClick={() => void handlePickFromDisk()}>
              Выбрать PDF / Markdown с диска…
            </button>
          </div>
        ) : activeDoc?.status === "loading" ? (
          <div className="fr-empty">Загрузка {activeTab.title}…</div>
        ) : activeDoc?.status === "error" ? (
          <div className="fr-empty fr-error-state">
            <div className="fr-empty-title">Не удалось открыть файл</div>
            <div className="fr-empty-desc">{activeDoc.message}</div>
            <button type="button" className="fr-btn-sm" onClick={() => void loadTabContent(activeTab)}>
              Повторить
            </button>
          </div>
        ) : activeDoc?.status === "ready" && activeDoc.kind === "pdf" ? (
          <div className="fr-pdf-wrap">
            <iframe
              src={activeDoc.blobUrl}
              title={activeTab.title}
              className="fr-pdf-frame"
            />
          </div>
        ) : activeDoc?.status === "ready" && activeDoc.kind === "markdown" ? (
          <div className="fr-md-layout">
            {activeTab.viewMode === "preview" && state.showToc && headings.length > 0 && (
              <aside className="fr-toc" aria-label="Оглавление">
                <div className="fr-toc-title">Оглавление</div>
                <ul className="fr-toc-list">
                  {headings.map((h) => (
                    <li key={`${h.index}:${h.text}`}>
                      <button
                        type="button"
                        className={`fr-toc-item level-${h.level}`}
                        title={h.text}
                        onClick={() => scrollToHeading(h.index)}
                      >
                        {h.text}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}

            {activeTab.viewMode === "preview" ? (
              <div className="fr-md-preview" ref={previewContainerRef}>
                <Markdown content={activeMarkdownContent} />
              </div>
            ) : activeTab.viewMode === "raw" ? (
              <pre className="fr-md-raw">
                <code>{activeMarkdownContent}</code>
              </pre>
            ) : (
              <textarea
                className="fr-md-editor"
                value={activeMarkdownContent}
                spellCheck={false}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftsByTab((prev) => {
                    const next = new Map(prev);
                    next.set(activeTab.id, val);
                    return next;
                  });
                }}
                onKeyDown={handleEditorKeyDown}
              />
            )}
          </div>
        ) : null}
      </div>

      {/* Bottom-right resize handle */}
      {!state.maximized && (
        <button
          type="button"
          className="fr-resize-handle"
          title="Изменить размер окна"
          aria-label="Изменить размер окна"
          onPointerDown={(e) => beginGesture("resize", e)}
          onPointerMove={updateGesture}
          onLostPointerCapture={endGesture}
        >
          ◢
        </button>
      )}
    </section>
  );
}
