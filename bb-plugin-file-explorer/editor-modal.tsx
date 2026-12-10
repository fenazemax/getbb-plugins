import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { CodeEditor, detectLanguage } from "./code-editor";
import type { ChangedFile, FileEntry, rpcContract } from "./contract";
import { UiIcon as Icon } from "./icons";
import { buildWorkspaceTree, fileIconName, statusBadge, type TreeNode } from "./tree";

type EditorTab = {
  path: string;
  content: string;
  savedContent: string;
  sha256: string | null;
  binary: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  conflict: boolean;
  revision: number;
};

export type EditorModalProps = {
  environmentId: string;
  initialPath: string;
  fileEntries: FileEntry[];
  changeStatusByPath: Map<string, ChangedFile>;
  autoSave: boolean;
  onClose: () => void;
  onOpenDiff: (path: string) => void;
  onFileSaved: () => void;
};

export function EditorModal({
  environmentId,
  initialPath,
  fileEntries,
  changeStatusByPath,
  autoSave,
  onClose,
  onOpenDiff,
  onFileSaved,
}: EditorModalProps) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activePath, setActivePath] = useState<string>(initialPath);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [wordWrap, setWordWrap] = useState(false);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [copied, setCopied] = useState(false);
  const [pendingClose, setPendingClose] = useState<{ kind: "modal" } | { kind: "tab"; path: string } | null>(null);

  const tabsRef = useRef<EditorTab[]>(tabs);
  tabsRef.current = tabs;

  const loadTab = useCallback(
    async (filePath: string, reload = false) => {
      setTabs((prev) => {
        const existing = prev.find((tab) => tab.path === filePath);
        if (existing && !reload) return prev;
        if (existing) {
          return prev.map((tab) =>
            tab.path === filePath ? { ...tab, loading: true, error: null, conflict: false } : tab,
          );
        }
        return [
          ...prev,
          {
            path: filePath,
            content: "",
            savedContent: "",
            sha256: null,
            binary: false,
            loading: true,
            saving: false,
            error: null,
            conflict: false,
            revision: 0,
          },
        ];
      });
      setActivePath(filePath);

      try {
        const res = await rpc.call("readFile", { environmentId, relativePath: filePath });
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === filePath
              ? {
                  ...tab,
                  content: res.content ?? "",
                  savedContent: res.content ?? "",
                  sha256: res.sha256,
                  binary: res.binary,
                  loading: false,
                  error: null,
                  conflict: false,
                  revision: tab.revision + 1,
                }
              : tab,
          ),
        );
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === filePath ? { ...tab, loading: false, error: msg } : tab,
          ),
        );
      }
    },
    [environmentId, rpc],
  );

  useEffect(() => {
    void loadTab(initialPath);
  }, [initialPath, loadTab]);

  const saveTab = useCallback(
    async (filePath: string, force = false): Promise<boolean> => {
      const target = tabsRef.current.find((tab) => tab.path === filePath);
      if (!target || target.loading || target.binary || target.saving) return false;
      if (!force && target.content === target.savedContent) return true;

      setTabs((prev) =>
        prev.map((tab) => (tab.path === filePath ? { ...tab, saving: true, error: null } : tab)),
      );
      try {
        const res = await rpc.call("writeFile", {
          environmentId,
          relativePath: filePath,
          content: target.content,
          expectedSha256: target.sha256,
          force,
        });
        if (res.outcome === "conflict") {
          setTabs((prev) =>
            prev.map((tab) => (tab.path === filePath ? { ...tab, saving: false, conflict: true } : tab)),
          );
          return false;
        }
        setTabs((prev) =>
          prev.map((tab) =>
            tab.path === filePath
              ? {
                  ...tab,
                  saving: false,
                  savedContent: target.content,
                  sha256: res.sha256,
                  conflict: false,
                  error: null,
                }
              : tab,
          ),
        );
        onFileSaved();
        return true;
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        setTabs((prev) =>
          prev.map((tab) => (tab.path === filePath ? { ...tab, saving: false, error: msg } : tab)),
        );
        return false;
      }
    },
    [environmentId, rpc, onFileSaved],
  );

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.path === activePath) ?? tabs[0] ?? null,
    [tabs, activePath],
  );

  const isDirty = (tab: EditorTab) => !tab.loading && !tab.binary && tab.content !== tab.savedContent;
  const anyDirty = tabs.some(isDirty);

  // Optional auto-save after 1s pause
  useEffect(() => {
    if (!autoSave || !activeTab || !isDirty(activeTab) || activeTab.conflict || activeTab.saving) return;
    const timer = setTimeout(() => {
      void saveTab(activeTab.path);
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoSave, activeTab, saveTab]);

  const requestCloseModal = useCallback(() => {
    if (tabsRef.current.some((tab) => !tab.loading && !tab.binary && tab.content !== tab.savedContent)) {
      setPendingClose({ kind: "modal" });
    } else {
      onClose();
    }
  }, [onClose]);

  const removeTabNow = useCallback(
    (filePath: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.path === filePath);
        const next = prev.filter((t) => t.path !== filePath);
        if (next.length === 0) {
          queueMicrotask(onClose);
          return next;
        }
        if (activePath === filePath) {
          const fallback = next[Math.min(idx, next.length - 1)];
          setActivePath(fallback.path);
        }
        return next;
      });
    },
    [activePath, onClose],
  );

  const requestCloseTab = useCallback(
    (filePath: string) => {
      const tab = tabsRef.current.find((t) => t.path === filePath);
      if (tab && isDirty(tab)) {
        setActivePath(filePath);
        setPendingClose({ kind: "tab", path: filePath });
      } else {
        removeTabNow(filePath);
      }
    },
    [removeTabNow],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Let CodeMirror search panel handle Escape first if open
        if (document.querySelector(".fe-modal .cm-search")) return;
        event.preventDefault();
        event.stopPropagation();
        if (pendingClose) {
          setPendingClose(null);
        } else {
          requestCloseModal();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [pendingClose, requestCloseModal]);

  const workspaceTree = useMemo(
    () => buildWorkspaceTree(fileEntries, search),
    [fileEntries, search],
  );

  const toggleFolder = (folderPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const renderSidebarNodes = (nodes: TreeNode<FileEntry>[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === "folder") {
        const isClosed = collapsedDirs.has(node.path) && !search.trim();
        return (
          <div key={node.id}>
            <button
              type="button"
              className="fe-row fe-folder"
              style={{ paddingLeft: 8 + depth * 12 }}
              onClick={() => toggleFolder(node.path)}
            >
              <Icon name={isClosed ? "ChevronRight" : "ChevronDown"} className="fe-chev" />
              <Icon name={isClosed ? "Folder" : "FolderOpen"} className="fe-dir-icon" />
              <span className="fe-name">{node.name}</span>
              <span className="fe-count">{node.fileCount}</span>
            </button>
            {!isClosed && renderSidebarNodes(node.children, depth + 1)}
          </div>
        );
      }

      const gitFile = changeStatusByPath.get(node.path);
      const badge = gitFile ? statusBadge(gitFile) : null;
      const active = activeTab?.path === node.path;

      return (
        <button
          key={node.id}
          type="button"
          className={`fe-row fe-file${active ? " is-active" : ""}`}
          style={{ paddingLeft: 12 + depth * 12 }}
          title={node.path}
          onClick={() => void loadTab(node.path)}
        >
          <Icon
            name={fileIconName(node.path)}
            className={`fe-file-icon${gitFile?.origin === "untracked" ? " is-untracked" : ""}`}
          />
          <span className="fe-name">{node.name}</span>
          {badge && (
            <span className="fe-stats">
              <span className={`fe-badge fe-tone-${badge.tone}`}>{badge.letter}</span>
            </span>
          )}
        </button>
      );
    });

  const activeDirty = activeTab ? isDirty(activeTab) : false;
  const activeGitFile = activeTab ? changeStatusByPath.get(activeTab.path) ?? null : null;
  const langLabel = activeTab ? detectLanguage(activeTab.path).label : "";

  const copyPath = async () => {
    if (!activeTab) return;
    try {
      await navigator.clipboard.writeText(activeTab.path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard failures
    }
  };

  return createPortal(
    <div
      className="fe-modal-backdrop"
      data-bb-plugin="file-explorer"
      role="dialog"
      aria-modal="true"
      aria-label="Code Editor"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestCloseModal();
      }}
    >
      <div className="fe-modal bg-background text-foreground">
        <header className="fe-modal-topbar">
          <div className="fe-modal-topbar-left" style={{ flex: 1, minWidth: 0 }}>
            <button
              type="button"
              className="fe-icon-btn"
              title={sidebarOpen ? "Скрыть дерево файлов" : "Показать дерево файлов"}
              aria-label="Toggle file tree"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              <Icon name="PanelLeft" />
            </button>

            <div className="fe-editor-tabs" role="tablist" aria-label="Open files">
              {tabs.map((tab) => {
                const dirty = isDirty(tab);
                const selected = activeTab?.path === tab.path;
                const name = tab.path.slice(tab.path.lastIndexOf("/") + 1);
                return (
                  <div
                    key={tab.path}
                    role="tab"
                    aria-selected={selected}
                    className={`fe-editor-tab${selected ? " is-active" : ""}`}
                    title={tab.path}
                    onClick={() => setActivePath(tab.path)}
                    onMouseDown={(event) => {
                      if (event.button === 1) {
                        event.preventDefault();
                        requestCloseTab(tab.path);
                      }
                    }}
                  >
                    <Icon name={fileIconName(tab.path)} className="fe-file-icon" />
                    <span className="fe-editor-tab-name">{name}</span>
                    {dirty && <span className="fe-dirty-dot" title="Есть несохранённые изменения" />}
                    <button
                      type="button"
                      className="fe-tab-close"
                      aria-label={`Close ${name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        requestCloseTab(tab.path);
                      }}
                    >
                      <Icon name="X" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="fe-modal-topbar-right">
            {autoSave && <span className="fe-pill" title="Автосохранение включено в настройках">Auto</span>}
            <button
              type="button"
              className={`fe-chip-btn${activeDirty ? " is-active" : ""}`}
              disabled={!activeTab || !activeDirty || activeTab.saving}
              title="Сохранить (Ctrl+S)"
              onClick={() => activeTab && void saveTab(activeTab.path)}
            >
              <Icon name="Save" />
              <span>{activeTab?.saving ? "Сохранение…" : "Сохранить"}</span>
            </button>
            <button
              type="button"
              className={`fe-icon-btn${wordWrap ? " is-active" : ""}`}
              title="Перенос строк (Word Wrap)"
              aria-label="Toggle word wrap"
              onClick={() => setWordWrap((v) => !v)}
            >
              <Icon name="WrapText" />
            </button>
            <button
              type="button"
              className="fe-icon-btn"
              aria-label="Close editor"
              title="Закрыть (Esc)"
              onClick={requestCloseModal}
            >
              <Icon name="X" />
            </button>
          </div>
        </header>

        {pendingClose && (
          <div className="fe-banner fe-banner-warn">
            <span>
              {pendingClose.kind === "modal"
                ? "Есть несохранённые изменения в открытых файлах."
                : `В файле ${pendingClose.path} есть несохранённые изменения.`}
            </span>
            <div className="fe-banner-actions">
              <button
                type="button"
                className="fe-chip-btn is-active"
                onClick={async () => {
                  if (pendingClose.kind === "tab") {
                    const ok = await saveTab(pendingClose.path);
                    if (ok) {
                      setPendingClose(null);
                      removeTabNow(pendingClose.path);
                    }
                  } else {
                    const dirtyTabs = tabsRef.current.filter(isDirty);
                    let allOk = true;
                    for (const t of dirtyTabs) {
                      const ok = await saveTab(t.path);
                      if (!ok) allOk = false;
                    }
                    if (allOk) {
                      setPendingClose(null);
                      onClose();
                    }
                  }
                }}
              >
                Сохранить и закрыть
              </button>
              <button
                type="button"
                className="fe-chip-btn is-danger"
                onClick={() => {
                  if (pendingClose.kind === "tab") {
                    const p = pendingClose.path;
                    setPendingClose(null);
                    removeTabNow(p);
                  } else {
                    setPendingClose(null);
                    onClose();
                  }
                }}
              >
                Не сохранять
              </button>
              <button type="button" className="fe-chip-btn" onClick={() => setPendingClose(null)}>
                Отмена
              </button>
            </div>
          </div>
        )}

        <div className="fe-modal-body">
          {sidebarOpen && (
            <aside className="fe-modal-sidebar">
              <div className="fe-search-box">
                <Icon name="Search" className="fe-search-icon" />
                <input
                  type="text"
                  className="fe-search-input"
                  placeholder="Поиск файлов…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    className="fe-icon-btn fe-xs"
                    aria-label="Clear filter"
                    onClick={() => setSearch("")}
                  >
                    <Icon name="X" />
                  </button>
                )}
              </div>
              <div className="fe-tree-scroll">{renderSidebarNodes(workspaceTree, 0)}</div>
            </aside>
          )}

          <main className="fe-modal-main">
            {activeTab ? (
              <>
                <div className="fe-diff-header">
                  <div className="fe-diff-path-wrap">
                    <Icon name={fileIconName(activeTab.path)} className="fe-file-icon" />
                    <span className="fe-diff-path" title={activeTab.path}>
                      {activeTab.path}
                    </span>
                    {activeDirty && <span className="fe-pill">Изменён</span>}
                  </div>

                  <div className="fe-diff-actions">
                    {activeGitFile && (
                      <button
                        type="button"
                        className="fe-chip-btn"
                        title="Открыть Git Diff этого файла"
                        onClick={async () => {
                          if (activeDirty) {
                            const ok = await saveTab(activeTab.path);
                            if (!ok) return;
                          }
                          onOpenDiff(activeTab.path);
                        }}
                      >
                        <Icon name="GitCompare" />
                        <span>Diff</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="fe-icon-btn"
                      title={copied ? "Скопировано!" : "Копировать путь"}
                      aria-label="Copy path"
                      onClick={() => void copyPath()}
                    >
                      <Icon name={copied ? "Check" : "Copy"} />
                    </button>
                    <button
                      type="button"
                      className="fe-icon-btn"
                      title="Перезагрузить файл с диска"
                      aria-label="Reload file"
                      onClick={() => void loadTab(activeTab.path, true)}
                    >
                      <Icon name="RefreshCw" />
                    </button>
                    <button
                      type="button"
                      className="fe-icon-btn"
                      title="Открыть во внешнем редакторе"
                      aria-label="Open externally"
                      onClick={() => {
                        navigate.experimental_openFileExternally({
                          target: { kind: "workspace", environmentId, path: activeTab.path },
                          location: null,
                        });
                      }}
                    >
                      <Icon name="ExternalLink" />
                    </button>
                  </div>
                </div>

                {activeTab.conflict && (
                  <div className="fe-banner fe-banner-warn">
                    <span>Файл был изменён на диске (например, агентом) после открытия.</span>
                    <div className="fe-banner-actions">
                      <button
                        type="button"
                        className="fe-chip-btn"
                        onClick={() => void loadTab(activeTab.path, true)}
                      >
                        Перезагрузить с диска
                      </button>
                      <button
                        type="button"
                        className="fe-chip-btn is-danger"
                        onClick={() => void saveTab(activeTab.path, true)}
                      >
                        Перезаписать мои правки
                      </button>
                    </div>
                  </div>
                )}

                {activeTab.error && (
                  <div className="fe-error-bar" role="alert">
                    <span>{activeTab.error}</span>
                  </div>
                )}

                <div className="fe-editor-surface">
                  {activeTab.loading ? (
                    <div className="fe-empty-state">Загрузка файла…</div>
                  ) : activeTab.binary ? (
                    <div className="fe-empty-state">Бинарный файл — редактирование недоступно.</div>
                  ) : (
                    <CodeEditor
                      fileKey={`${activeTab.path}:${activeTab.revision}`}
                      filePath={activeTab.path}
                      value={activeTab.content}
                      wordWrap={wordWrap}
                      onChange={(next) => {
                        setTabs((prev) =>
                          prev.map((tab) => (tab.path === activeTab.path ? { ...tab, content: next } : tab)),
                        );
                      }}
                      onSave={() => void saveTab(activeTab.path)}
                      onCursorChange={setCursor}
                    />
                  )}
                </div>

                <footer className="fe-editor-statusbar">
                  <span>{langLabel}</span>
                  <span>
                    Ln {cursor.line}, Col {cursor.col}
                  </span>
                  <span>UTF-8</span>
                  <span style={{ marginLeft: "auto" }}>
                    {activeTab.saving
                      ? "Сохранение…"
                      : activeDirty
                        ? "Не сохранено (Ctrl+S)"
                        : anyDirty
                          ? "Файл сохранён"
                          : "Сохранено"}
                  </span>
                </footer>
              </>
            ) : (
              <div className="fe-empty-state">Выберите файл слева для редактирования.</div>
            )}
          </main>
        </div>
      </div>
    </div>,
    document.body,
  );
}
