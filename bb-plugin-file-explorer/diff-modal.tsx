import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  experimental_Diff as Diff,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { UiIcon as Icon } from "./icons";
import { BB_PREVIEW_EDITOR_OPENER } from "./bb-preview-editor";
import type { InitialPatch } from "./git-client";
import type { ChangedFile, DiffTarget, PorcelainStatus, rpcContract } from "./contract";
import { buildCompactTree, fileIconName, filterChangedFiles, statusBadge, type TreeNode } from "./tree";

export type DiffModalProps = {
  environmentId: string;
  target: DiffTarget;
  scopeLabel: string;
  files: ChangedFile[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
  onClose: () => void;
  mergeBaseRef: string | null;
  initialPatches: Map<string, InitialPatch>;
  ignoreWhitespace: boolean;
  onToggleIgnoreWhitespace: () => void;
  viewedMap: Map<string, string>;
  onToggleViewed: (file: ChangedFile, viewed: boolean) => void;
  canRunLocalGit: boolean;
  porcelain: PorcelainStatus;
  onStage: (paths: string[]) => Promise<void>;
  onUnstage: (paths: string[]) => Promise<void>;
  onDiscard: (file: ChangedFile) => Promise<void>;
  onOpenEditor?: (path: string) => void;
};

type LoadedDiff = {
  key: string;
  patch: string;
  truncated: boolean;
  oldContent: string | null;
  newContent: string | null;
};

export function DiffModal(props: DiffModalProps) {
  const {
    environmentId,
    target,
    scopeLabel,
    files,
    selectedPath,
    onSelectPath,
    onClose,
    mergeBaseRef,
    initialPatches,
    ignoreWhitespace,
    onToggleIgnoreWhitespace,
    viewedMap,
    onToggleViewed,
    canRunLocalGit,
    porcelain,
    onStage,
    onUnstage,
    onDiscard,
    onOpenEditor,
  } = props;

  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();

  const [viewMode, setViewMode] = useState<"split" | "unified">("unified");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [loaded, setLoaded] = useState<LoadedDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const filteredFiles = useMemo(() => filterChangedFiles(files, search), [files, search]);
  const tree = useMemo(
    () => buildCompactTree(filteredFiles.map((file) => ({ path: file.path, data: file }))),
    [filteredFiles],
  );

  const currentIndex = useMemo(() => {
    const idx = files.findIndex((file) => file.path === selectedPath);
    return idx >= 0 ? idx : 0;
  }, [files, selectedPath]);

  const currentFile = files[currentIndex] ?? null;

  const totals = useMemo(
    () =>
      files.reduce(
        (acc, file) => ({ additions: acc.additions + file.additions, deletions: acc.deletions + file.deletions }),
        { additions: 0, deletions: 0 },
      ),
    [files],
  );

  const goPrev = useCallback(() => {
    if (files.length <= 1) return;
    const prev = (currentIndex - 1 + files.length) % files.length;
    onSelectPath(files[prev].path);
  }, [files, currentIndex, onSelectPath]);

  const goNext = useCallback(() => {
    if (files.length <= 1) return;
    const next = (currentIndex + 1) % files.length;
    onSelectPath(files[next].path);
  }, [files, currentIndex, onSelectPath]);

  useEffect(() => {
    setConfirmDiscard(false);
  }, [selectedPath]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (event.key === "ArrowUp" && event.altKey) {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowDown" && event.altKey) {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, goPrev, goNext]);

  const loadKey = currentFile
    ? `${environmentId}:${JSON.stringify(target)}:${currentFile.path}:${currentFile.revision}:${ignoreWhitespace}`
    : "";

  useEffect(() => {
    if (!currentFile || currentFile.binary) {
      setLoaded(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const initial = initialPatches.get(currentFile.path);
    if (initial && initial.patch) {
      setLoaded({
        key: loadKey,
        patch: initial.patch,
        truncated: initial.truncated,
        oldContent: null,
        newContent: null,
      });
    } else {
      setLoaded(null);
    }

    setLoading(true);
    setError(null);

    void rpc
      .call("fileDiff", {
        environmentId,
        target,
        path: currentFile.path,
        previousPath: currentFile.previousPath,
        mergeBaseRef,
        ignoreWhitespace,
        origin: currentFile.origin,
      })
      .then((res) => {
        if (cancelled) return;
        setLoaded({
          key: loadKey,
          patch: res.patch || initial?.patch || "",
          truncated: res.truncated,
          oldContent: res.oldContent,
          newContent: res.newContent,
        });
      })
      .catch((cause) => {
        if (cancelled) return;
        if (!initial?.patch) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Depend on primitive loadKey + rpc so parent re-renders don't cancel in-flight diffs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, rpc]);

  const isViewed = currentFile ? viewedMap.get(currentFile.path) === currentFile.revision : false;
  const isStaged = currentFile ? Boolean(porcelain.staged[currentFile.path]) : false;
  const isUnstaged = currentFile
    ? Boolean(porcelain.unstaged[currentFile.path]) || currentFile.origin === "untracked"
    : false;
  const showGitActions = target.type === "uncommitted" && canRunLocalGit && currentFile !== null;

  const copyPath = async () => {
    if (!currentFile) return;
    try {
      await navigator.clipboard.writeText(currentFile.path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard failures
    }
  };

  const openPreview = () => {
    if (!currentFile) return;
    navigate.experimental_openFilePreview({
      target: { kind: "workspace", environmentId, path: currentFile.path },
      location: null,
      opener: BB_PREVIEW_EDITOR_OPENER,
    });
    onClose();
  };

  const toggleFolder = (folderPath: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const renderSidebarNodes = (nodes: TreeNode<ChangedFile>[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === "folder") {
        const isClosed = collapsed.has(node.path) && !search.trim();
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

      const file = node.data;
      const badge = statusBadge(file);
      const active = currentFile?.path === file.path;
      const fileViewed = viewedMap.get(file.path) === file.revision;

      return (
        <button
          key={node.id}
          type="button"
          className={`fe-row fe-file${active ? " is-active" : ""}${fileViewed ? " is-viewed" : ""}`}
          style={{ paddingLeft: 12 + depth * 12 }}
          onClick={() => onSelectPath(file.path)}
          title={file.path}
        >
          <Icon name={fileIconName(file.path)} className="fe-file-icon" />
          <span className="fe-name">{node.name}</span>
          <span className="fe-stats">
            {fileViewed && <Icon name="Check" className="fe-viewed-icon" />}
            {file.additions > 0 && <span className="fe-add">+{file.additions}</span>}
            {file.deletions > 0 && <span className="fe-del">-{file.deletions}</span>}
            <span className={`fe-badge fe-tone-${badge.tone}`}>{badge.letter}</span>
          </span>
        </button>
      );
    });

  const fullFileContents =
    loaded && loaded.key === loadKey && loaded.oldContent !== null && loaded.newContent !== null && currentFile
      ? {
          old: { path: currentFile.previousPath ?? currentFile.path, content: loaded.oldContent },
          new: { path: currentFile.path, content: loaded.newContent },
        }
      : undefined;

  return createPortal(
    <div
      className="fe-modal-backdrop"
      data-bb-plugin="file-explorer"
      role="dialog"
      aria-modal="true"
      aria-label="Git Diff"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="fe-modal bg-background text-foreground">
        <header className="fe-modal-topbar">
          <div className="fe-modal-topbar-left">
            <button
              type="button"
              className="fe-icon-btn"
              title={sidebarOpen ? "Скрыть список файлов" : "Показать список файлов"}
              aria-label="Toggle file list"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              <Icon name="PanelLeft" />
            </button>
            <span className="fe-modal-title">{scopeLabel}</span>
            <span className="fe-pill">{files.length}</span>
            <span className="fe-summary">
              <span className="fe-add">+{totals.additions}</span>
              <span className="fe-del">-{totals.deletions}</span>
            </span>
          </div>

          <div className="fe-modal-topbar-right">
            <div className="fe-segmented" role="group" aria-label="Diff layout">
              <button
                type="button"
                className={viewMode === "split" ? "is-active" : ""}
                onClick={() => setViewMode("split")}
              >
                Split
              </button>
              <button
                type="button"
                className={viewMode === "unified" ? "is-active" : ""}
                onClick={() => setViewMode("unified")}
              >
                Unified
              </button>
            </div>
            <button
              type="button"
              className={`fe-chip-btn${ignoreWhitespace ? " is-active" : ""}`}
              title="Игнорировать изменения пробелов"
              onClick={onToggleIgnoreWhitespace}
            >
              <Icon name="Space" />
              <span>Пробелы</span>
            </button>
            <button
              type="button"
              className="fe-icon-btn"
              aria-label="Close diff"
              title="Закрыть (Esc)"
              onClick={onClose}
            >
              <Icon name="X" />
            </button>
          </div>
        </header>

        <div className="fe-modal-body">
          {sidebarOpen && (
            <aside className="fe-modal-sidebar">
              <div className="fe-search-box">
                <Icon name="Search" className="fe-search-icon" />
                <input
                  type="text"
                  className="fe-search-input"
                  placeholder="Фильтр файлов…"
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
              <div className="fe-tree-scroll">{renderSidebarNodes(tree, 0)}</div>
            </aside>
          )}

          <main className="fe-modal-main">
            {currentFile ? (
              <>
                <div className="fe-diff-header">
                  <div className="fe-diff-path-wrap">
                    <Icon name={fileIconName(currentFile.path)} className="fe-file-icon" />
                    <span className="fe-diff-path" title={currentFile.path}>
                      {currentFile.previousPath ? `${currentFile.previousPath} → ${currentFile.path}` : currentFile.path}
                    </span>
                    <span className="fe-stats">
                      {currentFile.additions > 0 && <span className="fe-add">+{currentFile.additions}</span>}
                      {currentFile.deletions > 0 && <span className="fe-del">-{currentFile.deletions}</span>}
                    </span>
                  </div>

                  <div className="fe-diff-actions">
                    <label className="fe-viewed-toggle">
                      <input
                        type="checkbox"
                        checked={isViewed}
                        onChange={(event) => onToggleViewed(currentFile, event.target.checked)}
                      />
                      <span>Viewed</span>
                    </label>

                    {showGitActions && (
                      <>
                        {isUnstaged && (
                          <button
                            type="button"
                            className="fe-chip-btn"
                            disabled={actionBusy}
                            title="Stage file"
                            onClick={async () => {
                              setActionBusy(true);
                              try {
                                await onStage([currentFile.path]);
                              } finally {
                                setActionBusy(false);
                              }
                            }}
                          >
                            <Icon name="Plus" />
                            <span>Stage</span>
                          </button>
                        )}
                        {isStaged && (
                          <button
                            type="button"
                            className="fe-chip-btn"
                            disabled={actionBusy}
                            title="Unstage file"
                            onClick={async () => {
                              setActionBusy(true);
                              try {
                                await onUnstage([currentFile.path]);
                              } finally {
                                setActionBusy(false);
                              }
                            }}
                          >
                            <Icon name="Minus" />
                            <span>Unstage</span>
                          </button>
                        )}
                        {confirmDiscard ? (
                          <span className="fe-confirm-inline">
                            <button
                              type="button"
                              className="fe-chip-btn is-danger"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await onDiscard(currentFile);
                                  setConfirmDiscard(false);
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Сбросить?
                            </button>
                            <button
                              type="button"
                              className="fe-icon-btn fe-xs"
                              aria-label="Cancel discard"
                              onClick={() => setConfirmDiscard(false)}
                            >
                              <Icon name="X" />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="fe-icon-btn"
                            disabled={actionBusy}
                            title="Откатить изменения файла"
                            aria-label="Discard file changes"
                            onClick={() => setConfirmDiscard(true)}
                          >
                            <Icon name="Undo2" />
                          </button>
                        )}
                      </>
                    )}

                    {onOpenEditor && (
                      <button
                        type="button"
                        className="fe-chip-btn"
                        title="Редактировать файл в модальном редакторе"
                        onClick={() => onOpenEditor(currentFile.path)}
                      >
                        <Icon name="Code2" />
                        <span>Код</span>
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
                      title="Открыть и редактировать в BB"
                      aria-label="Open editable file in BB"
                      onClick={openPreview}
                    >
                      <Icon name="ExternalLink" />
                    </button>

                    <div className="fe-nav-group">
                      <button
                        type="button"
                        className="fe-icon-btn"
                        disabled={files.length <= 1}
                        title="Предыдущий файл (Alt+↑)"
                        aria-label="Previous file"
                        onClick={goPrev}
                      >
                        <Icon name="ChevronUp" />
                      </button>
                      <span className="fe-nav-counter">
                        {currentIndex + 1}/{files.length}
                      </span>
                      <button
                        type="button"
                        className="fe-icon-btn"
                        disabled={files.length <= 1}
                        title="Следующий файл (Alt+↓)"
                        aria-label="Next file"
                        onClick={goNext}
                      >
                        <Icon name="ChevronDown" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="fe-diff-content">
                  {currentFile.binary ? (
                    <div className="fe-empty-state">Бинарный файл — текстовый diff недоступен.</div>
                  ) : error ? (
                    <div className="fe-empty-state fe-error-text">{error}</div>
                  ) : loaded && loaded.key === loadKey && loaded.patch ? (
                    <Diff
                      patch={loaded.patch}
                      path={currentFile.path}
                      view={viewMode}
                      showLineNumbers
                      experimental_fullFileContents={fullFileContents}
                    />
                  ) : loading ? (
                    <div className="fe-empty-state">Загрузка diff…</div>
                  ) : (
                    <div className="fe-empty-state">Нет текстовых изменений для отображения.</div>
                  )}
                </div>
              </>
            ) : (
              <div className="fe-empty-state">Выберите файл слева для просмотра diff.</div>
            )}
          </main>
        </div>
      </div>
    </div>,
    document.body,
  );
}
