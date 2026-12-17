import { useCallback, useEffect, useMemo, useState } from "react";
import {
  definePluginApp,
  experimental_THREAD_INFO_ROW_GROUPS,
  experimental_useThread,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSdk,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { FolderTreeSvg, UiIcon as Icon } from "./icons";
import {
  ChangedFilesBannerAction,
  ChangedFilesBannerDetails,
  ChangedFilesBannerSummary,
  ChangedFilesCardRow,
  GlobalDiffOverlay,
  useChangedFilesBannerVisible,
} from "./changed-banner";
import { BB_PREVIEW_EDITOR_OPENER, BbPreviewEditor } from "./bb-preview-editor";
import { DiffModal } from "./diff-modal";
import { EditorModal } from "./editor-modal";
import { useGitClient, type InitialPatch } from "./git-client";
import type { ChangedFile, DiffTarget, FileEntry, PorcelainStatus, rpcContract } from "./contract";
import {
  buildCompactTree,
  buildWorkspaceTree,
  collectFolderPaths,
  fileIconName,
  filterChangedFiles,
  statusBadge,
  type TreeNode,
} from "./tree";
import "./app.css";

type ScopeMode = "all" | "uncommitted" | "branch_committed";

const SCOPE_LABELS: Record<ScopeMode, string> = {
  all: "Все изменения",
  uncommitted: "Незакоммиченные",
  branch_committed: "Коммиты ветки",
};

type PromptState =
  | { kind: "create-file"; value: string }
  | { kind: "create-folder"; value: string }
  | { kind: "rename"; sourcePath: string; value: string }
  | null;

const emptyPorcelain: PorcelainStatus = { available: false, staged: {}, unstaged: {}, untracked: [] };

function ExplorerPanel({ threadId }: { threadId: string }) {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const git = useGitClient();
  const settings = useSettings();
  const openFilesInModal = settings.values?.fileOpenMode !== "bb-preview";
  const autoSave = settings.values?.autoSave === true;

  const [mode, setMode] = useState<"changes" | "files">("changes");
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [mergeBaseBranch, setMergeBaseBranch] = useState<string | null>(null);
  const [canRunLocalGit, setCanRunLocalGit] = useState(false);
  const [isGitRepo, setIsGitRepo] = useState(true);

  // Changes state
  const [scope, setScope] = useState<ScopeMode>("all");
  const [flatList, setFlatList] = useState(false);
  const [showChangeSearch, setShowChangeSearch] = useState(false);
  const [changeQuery, setChangeQuery] = useState("");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [changedFiles, setChangedFiles] = useState<ChangedFile[]>([]);
  const [mergeBaseRef, setMergeBaseRef] = useState<string | null>(null);
  const [initialPatches, setInitialPatches] = useState<Map<string, InitialPatch>>(() => new Map());
  const [viewedMap, setViewedMap] = useState<Map<string, string>>(() => new Map());
  const [porcelain, setPorcelain] = useState<PorcelainStatus>(emptyPorcelain);
  const [collapsedChangeDirs, setCollapsedChangeDirs] = useState<Set<string>>(() => new Set());
  const [confirmDiscardPath, setConfirmDiscardPath] = useState<string | null>(null);
  const [modalPath, setModalPath] = useState<string | null>(null);
  const [editorPath, setEditorPath] = useState<string | null>(null);

  // Files state
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);
  const [filesTruncated, setFilesTruncated] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [collapsedFileDirs, setCollapsedFileDirs] = useState<Set<string>>(() => new Set());
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  // Shared UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Resolve thread -> environmentId + workspace metadata
  useEffect(() => {
    let cancelled = false;
    setEnvironmentId(null);
    setError(null);
    void sdk.threads
      .get({ threadId })
      .then(async (thread) => {
        if (cancelled) return;
        const envId = thread.environmentId ?? null;
        setEnvironmentId(envId);
        if (!envId) return;
        const info = await rpc.call("workspaceInfo", { environmentId: envId });
        if (cancelled) return;
        setMergeBaseBranch(info.mergeBaseBranch);
        setCanRunLocalGit(info.canRunLocalGit);
        setIsGitRepo(info.isGitRepo);
        if (!info.isGitRepo) setMode("files");
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [sdk, rpc, threadId]);

  const diffTarget: DiffTarget = useMemo(() => {
    if (scope === "uncommitted" || !mergeBaseBranch) {
      return { type: "uncommitted" };
    }
    return { type: scope, mergeBaseBranch };
  }, [scope, mergeBaseBranch]);

  const loadChanges = useCallback(
    async (silent = false) => {
      if (!environmentId || !isGitRepo) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [filesRes, viewed, status] = await Promise.all([
          git.fetchFiles(environmentId, diffTarget, ignoreWhitespace),
          git.fetchViewed(environmentId, diffTarget),
          rpc.call("porcelainStatus", { environmentId }),
        ]);
        if (filesRes.outcome === "available") {
          setChangedFiles(filesRes.files);
          setMergeBaseRef(filesRes.mergeBaseRef);
          setInitialPatches(filesRes.initialPatches);
        } else {
          setChangedFiles([]);
          if (filesRes.message) setError(filesRes.message);
        }
        setViewedMap(viewed);
        setPorcelain(status);
      } catch (cause) {
        if (!silent) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [environmentId, isGitRepo, diffTarget, ignoreWhitespace, git, rpc],
  );

  const loadWorkspaceFiles = useCallback(
    async (silent = false) => {
      if (!environmentId) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await rpc.call("listFiles", { environmentId });
        setFileEntries(res.entries);
        setFilesTruncated(res.truncated);
      } catch (cause) {
        if (!silent) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [environmentId, rpc],
  );

  const refreshAll = useCallback(
    async (silent = false) => {
      if (mode === "changes") {
        await loadChanges(silent);
      } else {
        await Promise.all([
          loadWorkspaceFiles(silent),
          isGitRepo ? loadChanges(silent) : Promise.resolve(),
        ]);
      }
    },
    [mode, loadChanges, loadWorkspaceFiles, isGitRepo],
  );

  const threadState = experimental_useThread(threadId);
  const threadStatus = threadState.status === "ready" ? threadState.thread.status : null;

  useEffect(() => {
    if (!environmentId) return;
    void loadChanges(false);
  }, [environmentId, loadChanges]);

  useEffect(() => {
    if (!environmentId || !threadStatus) return;
    void refreshAll(true);
  }, [environmentId, threadStatus, refreshAll]);

  useEffect(() => {
    if (!environmentId || mode !== "files") return;
    void loadWorkspaceFiles(false);
  }, [environmentId, mode, loadWorkspaceFiles]);

  useEffect(() => {
    if (!environmentId) return;
    const onFocus = () => void refreshAll(true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [environmentId, refreshAll]);

  useRealtime("workspace-changed", (payload) => {
    const targetEnvId =
      payload && typeof payload === "object" && "environmentId" in payload
        ? (payload as { environmentId?: unknown }).environmentId
        : null;
    if (targetEnvId && environmentId && targetEnvId !== environmentId) return;
    void refreshAll(true);
  });

  // Git actions
  const handleStage = useCallback(
    async (paths: string[]) => {
      if (!environmentId || paths.length === 0) return;
      try {
        await rpc.call("gitStage", { environmentId, paths });
        await loadChanges();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [environmentId, rpc, loadChanges],
  );

  const handleUnstage = useCallback(
    async (paths: string[]) => {
      if (!environmentId || paths.length === 0) return;
      try {
        await rpc.call("gitUnstage", { environmentId, paths });
        await loadChanges();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [environmentId, rpc, loadChanges],
  );

  const handleDiscard = useCallback(
    async (file: ChangedFile) => {
      if (!environmentId) return;
      try {
        await rpc.call("gitDiscard", {
          environmentId,
          path: file.path,
          untracked: file.origin === "untracked",
        });
        setConfirmDiscardPath(null);
        await loadChanges();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [environmentId, rpc, loadChanges],
  );

  const handleToggleViewed = useCallback(
    async (file: ChangedFile, viewed: boolean) => {
      if (!environmentId) return;
      setViewedMap((prev) => {
        const next = new Map(prev);
        if (viewed) next.set(file.path, file.revision);
        else next.delete(file.path);
        return next;
      });
      try {
        await git.setViewed(environmentId, diffTarget, file.path, file.revision, viewed);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [environmentId, diffTarget, git],
  );

  // Workspace file mutations
  const submitPrompt = async () => {
    if (!environmentId || !prompt) return;
    const value = prompt.value.trim();
    if (!value) {
      setPrompt(null);
      return;
    }
    try {
      if (prompt.kind === "create-file") {
        const res = await rpc.call("createFile", { environmentId, relativePath: value, content: "" });
        setPrompt(null);
        await loadWorkspaceFiles();
        if (openFilesInModal) {
          setEditorPath(res.path);
        } else {
          navigate.experimental_openFilePreview({
            target: { kind: "workspace", environmentId, path: res.path },
            location: null,
            opener: BB_PREVIEW_EDITOR_OPENER,
          });
        }
      } else if (prompt.kind === "create-folder") {
        await rpc.call("createFolder", { environmentId, relativePath: value });
        setPrompt(null);
        await loadWorkspaceFiles();
      } else {
        await rpc.call("renamePath", {
          environmentId,
          sourceRelativePath: prompt.sourcePath,
          destinationRelativePath: value,
        });
        setPrompt(null);
        await loadWorkspaceFiles();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleDeletePath = async (relativePath: string) => {
    if (!environmentId) return;
    try {
      await rpc.call("deletePath", { environmentId, relativePath, recursive: true });
      setConfirmDeletePath(null);
      await loadWorkspaceFiles();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  // Filtered & grouped changes
  const filteredChanges = useMemo(
    () => filterChangedFiles(changedFiles, changeQuery),
    [changedFiles, changeQuery],
  );

  const stagedFiles = useMemo(
    () =>
      diffTarget.type === "uncommitted" && porcelain.available
        ? filteredChanges.filter((file) => Boolean(porcelain.staged[file.path]))
        : [],
    [diffTarget.type, porcelain, filteredChanges],
  );

  const unstagedFiles = useMemo(
    () =>
      diffTarget.type === "uncommitted" && porcelain.available && stagedFiles.length > 0
        ? filteredChanges.filter(
            (file) => Boolean(porcelain.unstaged[file.path]) || file.origin === "untracked" || !porcelain.staged[file.path],
          )
        : filteredChanges,
    [diffTarget.type, porcelain, stagedFiles.length, filteredChanges],
  );

  const changeStatusByPath = useMemo(() => {
    const map = new Map<string, ChangedFile>();
    for (const file of changedFiles) map.set(file.path, file);
    return map;
  }, [changedFiles]);

  const workspaceTree = useMemo(
    () => buildWorkspaceTree(fileEntries, fileQuery),
    [fileEntries, fileQuery],
  );

  const renderChangeFileRow = (file: ChangedFile, depth: number, group: "staged" | "unstaged" | "all", displayName?: string) => {
    const badge = statusBadge(file);
    const isViewed = viewedMap.get(file.path) === file.revision;
    const isUnstagedOrUntracked = Boolean(porcelain.unstaged[file.path]) || file.origin === "untracked";
    const isStaged = Boolean(porcelain.staged[file.path]);
    const canAct = canRunLocalGit && (diffTarget.type === "uncommitted" || isUnstagedOrUntracked || isStaged);
    const confirming = confirmDiscardPath === `${group}:${file.path}`;
    const lastSlash = file.path.lastIndexOf("/");
    const name = displayName ?? (lastSlash >= 0 ? file.path.slice(lastSlash + 1) : file.path);
    const dirPart = flatList && lastSlash >= 0 ? file.path.slice(0, lastSlash) : "";

    return (
      <div
        key={`${group}:${file.path}`}
        className={`fe-row-wrap${confirming ? " has-confirm" : ""}`}
      >
        <button
          type="button"
          className={`fe-row fe-file${isViewed ? " is-viewed" : ""}`}
          style={{ paddingLeft: flatList ? 12 : 12 + depth * 14 }}
          title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
          onClick={() => setModalPath(file.path)}
        >
          <Icon
            name={fileIconName(file.path)}
            className={`fe-file-icon${file.origin === "untracked" ? " is-untracked" : ""}`}
          />
          <span className="fe-name">
            {name}
            {dirPart && <span className="fe-subpath">{dirPart}</span>}
          </span>
          <span className={`fe-stats${canAct ? " fe-hide-on-hover" : ""}`}>
            {isViewed && <Icon name="Check" className="fe-viewed-icon" />}
            {file.additions > 0 && <span className="fe-add">+{file.additions}</span>}
            {file.deletions > 0 && <span className="fe-del">-{file.deletions}</span>}
            <span className={`fe-badge fe-tone-${badge.tone}`} title={badge.label}>
              {badge.letter}
            </span>
          </span>
        </button>

        {canAct && (
          <div className="fe-hover-actions">
            {confirming ? (
              <span className="fe-confirm-inline">
                <button
                  type="button"
                  className="fe-chip-btn is-danger"
                  onClick={() => void handleDiscard(file)}
                >
                  Откатить
                </button>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  aria-label="Cancel discard"
                  onClick={() => setConfirmDiscardPath(null)}
                >
                  <Icon name="X" />
                </button>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  title="Откатить изменения файла"
                  aria-label={`Discard ${file.path}`}
                  onClick={() => setConfirmDiscardPath(`${group}:${file.path}`)}
                >
                  <Icon name="Undo2" />
                </button>
                {group === "staged" || (isStaged && !isUnstagedOrUntracked) ? (
                  <button
                    type="button"
                    className="fe-icon-btn fe-xs"
                    title="Unstage file"
                    aria-label={`Unstage ${file.path}`}
                    onClick={() => void handleUnstage([file.path])}
                  >
                    <Icon name="Minus" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="fe-icon-btn fe-xs"
                    title="Stage file"
                    aria-label={`Stage ${file.path}`}
                    onClick={() => void handleStage([file.path])}
                  >
                    <Icon name="Plus" />
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderChangeTree = (files: ChangedFile[], group: "staged" | "unstaged" | "all") => {
    if (flatList) {
      return files.map((file) => renderChangeFileRow(file, 0, group));
    }
    const nodes = buildCompactTree(files.map((file) => ({ path: file.path, data: file })));
    const walk = (list: TreeNode<ChangedFile>[], depth: number): React.ReactNode =>
      list.map((node) => {
        if (node.kind === "folder") {
          const dirKey = `${group}:${node.path}`;
          const isClosed = collapsedChangeDirs.has(dirKey) && !changeQuery.trim();
          return (
            <div key={dirKey}>
              <button
                type="button"
                className="fe-row fe-folder"
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() =>
                  setCollapsedChangeDirs((prev) => {
                    const next = new Set(prev);
                    if (next.has(dirKey)) next.delete(dirKey);
                    else next.add(dirKey);
                    return next;
                  })
                }
              >
                <Icon name={isClosed ? "ChevronRight" : "ChevronDown"} className="fe-chev" />
                <Icon name={isClosed ? "Folder" : "FolderOpen"} className="fe-dir-icon" />
                <span className="fe-name">{node.name}</span>
                <span className="fe-count">{node.fileCount}</span>
              </button>
              {!isClosed && walk(node.children, depth + 1)}
            </div>
          );
        }
        return renderChangeFileRow(node.data, depth, group, node.name);
      });
    return walk(nodes, 0);
  };

  const renderWorkspaceNodes = (nodes: TreeNode<FileEntry>[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (node.kind === "folder") {
        const isClosed = collapsedFileDirs.has(node.path) && !fileQuery.trim();
        const confirming = confirmDeletePath === node.path;
        return (
          <div key={node.id}>
            <div className={`fe-row-wrap${confirming ? " has-confirm" : ""}`}>
              <button
                type="button"
                className="fe-row fe-folder"
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() =>
                  setCollapsedFileDirs((prev) => {
                    const next = new Set(prev);
                    if (next.has(node.path)) next.delete(node.path);
                    else next.add(node.path);
                    return next;
                  })
                }
              >
                <Icon name={isClosed ? "ChevronRight" : "ChevronDown"} className="fe-chev" />
                <Icon name={isClosed ? "Folder" : "FolderOpen"} className="fe-dir-icon" />
                <span className="fe-name">{node.name}</span>
                <span className="fe-count fe-hide-on-hover">{node.fileCount}</span>
              </button>
              <div className="fe-hover-actions">
                {confirming ? (
                  <span className="fe-confirm-inline">
                    <button
                      type="button"
                      className="fe-chip-btn is-danger"
                      onClick={() => void handleDeletePath(node.path)}
                    >
                      Удалить
                    </button>
                    <button
                      type="button"
                      className="fe-icon-btn fe-xs"
                      onClick={() => setConfirmDeletePath(null)}
                    >
                      <Icon name="X" />
                    </button>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="fe-icon-btn fe-xs"
                      title="Создать файл здесь"
                      onClick={() => setPrompt({ kind: "create-file", value: `${node.path}/` })}
                    >
                      <Icon name="FilePlus" />
                    </button>
                    <button
                      type="button"
                      className="fe-icon-btn fe-xs"
                      title="Переименовать"
                      onClick={() => setPrompt({ kind: "rename", sourcePath: node.path, value: node.path })}
                    >
                      <Icon name="Pencil" />
                    </button>
                    <button
                      type="button"
                      className="fe-icon-btn fe-xs"
                      title="Удалить папку"
                      onClick={() => setConfirmDeletePath(node.path)}
                    >
                      <Icon name="Trash2" />
                    </button>
                  </>
                )}
              </div>
            </div>
            {!isClosed && renderWorkspaceNodes(node.children, depth + 1)}
          </div>
        );
      }

      const gitFile = changeStatusByPath.get(node.path);
      const badge = gitFile ? statusBadge(gitFile) : null;
      const confirming = confirmDeletePath === node.path;

      return (
        <div key={node.id} className={`fe-row-wrap${confirming ? " has-confirm" : ""}`}>
          <button
            type="button"
            className="fe-row fe-file"
            style={{ paddingLeft: 12 + depth * 14 }}
            title={node.path}
            onClick={() => {
              if (!environmentId) return;
              if (openFilesInModal) {
                setEditorPath(node.path);
              } else {
                navigate.experimental_openFilePreview({
                  target: { kind: "workspace", environmentId, path: node.path },
                  location: null,
                  opener: BB_PREVIEW_EDITOR_OPENER,
                });
              }
            }}
          >
            <Icon
              name={fileIconName(node.path)}
              className={`fe-file-icon${gitFile?.origin === "untracked" ? " is-untracked" : ""}`}
            />
            <span className="fe-name">{node.name}</span>
            {badge && (
              <span className="fe-stats fe-hide-on-hover">
                <span className={`fe-badge fe-tone-${badge.tone}`} title={badge.label}>
                  {badge.letter}
                </span>
              </span>
            )}
          </button>

          <div className="fe-hover-actions">
            {confirming ? (
              <span className="fe-confirm-inline">
                <button
                  type="button"
                  className="fe-chip-btn is-danger"
                  onClick={() => void handleDeletePath(node.path)}
                >
                  Удалить
                </button>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  onClick={() => setConfirmDeletePath(null)}
                >
                  <Icon name="X" />
                </button>
              </span>
            ) : (
              <>
                {gitFile && (
                  <button
                    type="button"
                    className="fe-icon-btn fe-xs"
                    title="Открыть Git Diff"
                    onClick={() => setModalPath(node.path)}
                  >
                    <Icon name="GitCompare" />
                  </button>
                )}
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  title="Открыть во внешнем редакторе"
                  onClick={() => {
                    if (!environmentId) return;
                    navigate.experimental_openFileExternally({
                      target: { kind: "workspace", environmentId, path: node.path },
                      location: null,
                    });
                  }}
                >
                  <Icon name="ExternalLink" />
                </button>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  title="Копировать путь"
                  onClick={() => void navigator.clipboard?.writeText(node.path)}
                >
                  <Icon name="Copy" />
                </button>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  title="Переименовать"
                  onClick={() => setPrompt({ kind: "rename", sourcePath: node.path, value: node.path })}
                >
                  <Icon name="Pencil" />
                </button>
                <button
                  type="button"
                  className="fe-icon-btn fe-xs"
                  title="Удалить файл"
                  onClick={() => setConfirmDeletePath(node.path)}
                >
                  <Icon name="Trash2" />
                </button>
              </>
            )}
          </div>
        </div>
      );
    });

  const totalDiffStats = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const file of changedFiles) {
      additions += file.additions;
      deletions += file.deletions;
    }
    return { additions, deletions };
  }, [changedFiles]);

  if (!environmentId) {
    return (
      <div className="fe-panel" data-bb-plugin="file-explorer">
        <div className="fe-empty-state">У этого треда нет рабочего окружения.</div>
      </div>
    );
  }

  return (
    <div className="fe-panel" data-bb-plugin="file-explorer">
      <div className="fe-mode-bar" role="tablist" aria-label="Explorer mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "changes"}
          className={`fe-mode-tab${mode === "changes" ? " is-active" : ""}`}
          onClick={() => setMode("changes")}
        >
          <Icon name="GitCompare" />
          <span>Изменения</span>
          {changedFiles.length > 0 && <span className="fe-pill">{changedFiles.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "files"}
          className={`fe-mode-tab${mode === "files" ? " is-active" : ""}`}
          onClick={() => setMode("files")}
        >
          <Icon name="FolderTree" />
          <span>Файлы</span>
        </button>
        {changedFiles.length > 0 && (totalDiffStats.additions > 0 || totalDiffStats.deletions > 0) && (
          <div
            className="fe-mode-totals"
            title={`Добавлено строк: ${totalDiffStats.additions}, удалено строк: ${totalDiffStats.deletions}`}
          >
            {totalDiffStats.additions > 0 && <span className="fe-add">+{totalDiffStats.additions}</span>}
            {totalDiffStats.deletions > 0 && <span className="fe-del">−{totalDiffStats.deletions}</span>}
          </div>
        )}
      </div>

      {error && (
        <div className="fe-error-bar" role="alert">
          <span>{error}</span>
          <button type="button" className="fe-icon-btn fe-xs" onClick={() => setError(null)}>
            <Icon name="X" />
          </button>
        </div>
      )}

      {mode === "changes" ? (
        <>
          <div className="fe-toolbar">
            <div className="fe-toolbar-left">
              <select
                aria-label="Diff scope"
                className="fe-scope-select"
                value={scope}
                onChange={(event) => setScope(event.target.value as ScopeMode)}
              >
                <option value="all">{SCOPE_LABELS.all}</option>
                <option value="uncommitted">{SCOPE_LABELS.uncommitted}</option>
                {mergeBaseBranch && <option value="branch_committed">{SCOPE_LABELS.branch_committed}</option>}
              </select>
              <span className="fe-count">{filteredChanges.length}</span>
            </div>

            <div className="fe-toolbar-right">
              <button
                type="button"
                className={`fe-icon-btn${showChangeSearch ? " is-active" : ""}`}
                title="Поиск по изменениям"
                aria-label="Search changes"
                onClick={() => {
                  setShowChangeSearch((v) => !v);
                  if (showChangeSearch) setChangeQuery("");
                }}
              >
                <Icon name="Search" />
              </button>
              <button
                type="button"
                className={`fe-icon-btn${flatList ? " is-active" : ""}`}
                title={flatList ? "Показать деревом" : "Показать списком"}
                aria-label="Toggle tree or list"
                onClick={() => setFlatList((v) => !v)}
              >
                <Icon name={flatList ? "FolderTree" : "List"} />
              </button>
              <button
                type="button"
                className="fe-icon-btn"
                title={collapsedChangeDirs.size > 0 ? "Развернуть все папки" : "Свернуть все папки"}
                aria-label="Collapse or expand all"
                onClick={() => {
                  if (collapsedChangeDirs.size > 0) {
                    setCollapsedChangeDirs(new Set());
                  } else {
                    const allDirs = new Set<string>();
                    const addDirs = (list: ChangedFile[], grp: string) => {
                      for (const p of collectFolderPaths(buildCompactTree(list.map((f) => ({ path: f.path, data: f }))))) {
                        allDirs.add(`${grp}:${p}`);
                      }
                    };
                    if (stagedFiles.length > 0) {
                      addDirs(stagedFiles, "staged");
                      addDirs(unstagedFiles, "unstaged");
                    } else {
                      addDirs(filteredChanges, "all");
                    }
                    setCollapsedChangeDirs(allDirs);
                  }
                }}
              >
                <Icon name="ChevronsDownUp" />
              </button>
              <button
                type="button"
                className="fe-icon-btn"
                title="Обновить"
                aria-label="Refresh changes"
                onClick={() => void loadChanges()}
              >
                <Icon name="RefreshCw" />
              </button>
            </div>
          </div>

          {showChangeSearch && (
            <div className="fe-search-box">
              <Icon name="Search" className="fe-search-icon" />
              <input
                type="text"
                autoFocus
                className="fe-search-input"
                placeholder="Фильтр изменённых файлов…"
                value={changeQuery}
                onChange={(event) => setChangeQuery(event.target.value)}
              />
              {changeQuery && (
                <button type="button" className="fe-icon-btn fe-xs" onClick={() => setChangeQuery("")}>
                  <Icon name="X" />
                </button>
              )}
            </div>
          )}

          <div className="fe-tree-scroll">
            {loading && changedFiles.length === 0 ? (
              <div className="fe-empty-state">Загрузка изменений…</div>
            ) : filteredChanges.length === 0 ? (
              <div className="fe-empty-state">
                {changeQuery ? "Ничего не найдено." : "Нет изменений в рабочем дереве."}
              </div>
            ) : stagedFiles.length > 0 ? (
              <>
                <div className="fe-section-header">
                  <span>Staged ({stagedFiles.length})</span>
                  {canRunLocalGit && (
                    <div className="fe-section-actions">
                      <button
                        type="button"
                        className="fe-icon-btn fe-xs"
                        title="Unstage all"
                        onClick={() => void handleUnstage(stagedFiles.map((f) => f.path))}
                      >
                        <Icon name="Minus" />
                      </button>
                    </div>
                  )}
                </div>
                {renderChangeTree(stagedFiles, "staged")}

                {unstagedFiles.length > 0 && (
                  <>
                    <div className="fe-section-header">
                      <span>Changes ({unstagedFiles.length})</span>
                      {canRunLocalGit && (
                        <div className="fe-section-actions">
                          <button
                            type="button"
                            className="fe-icon-btn fe-xs"
                            title="Stage all"
                            onClick={() => void handleStage(unstagedFiles.map((f) => f.path))}
                          >
                            <Icon name="Plus" />
                          </button>
                        </div>
                      )}
                    </div>
                    {renderChangeTree(unstagedFiles, "unstaged")}
                  </>
                )}
              </>
            ) : (
              renderChangeTree(filteredChanges, "all")
            )}
          </div>
        </>
      ) : (
        <>
          <div className="fe-toolbar">
            <div className="fe-search-box" style={{ flex: 1, borderBottom: "none", padding: 0 }}>
              <Icon name="Search" className="fe-search-icon" />
              <input
                type="text"
                className="fe-search-input"
                placeholder="Поиск файлов…"
                value={fileQuery}
                onChange={(event) => setFileQuery(event.target.value)}
              />
              {fileQuery && (
                <button type="button" className="fe-icon-btn fe-xs" onClick={() => setFileQuery("")}>
                  <Icon name="X" />
                </button>
              )}
            </div>
            <div className="fe-toolbar-right">
              <button
                type="button"
                className="fe-icon-btn"
                title="Новый файл"
                aria-label="New file"
                onClick={() => setPrompt({ kind: "create-file", value: "" })}
              >
                <Icon name="FilePlus" />
              </button>
              <button
                type="button"
                className="fe-icon-btn"
                title="Новая папка"
                aria-label="New folder"
                onClick={() => setPrompt({ kind: "create-folder", value: "" })}
              >
                <Icon name="FolderPlus" />
              </button>
              <button
                type="button"
                className="fe-icon-btn"
                title={collapsedFileDirs.size > 0 ? "Развернуть все" : "Свернуть все"}
                aria-label="Collapse or expand workspace folders"
                onClick={() => {
                  if (collapsedFileDirs.size > 0) setCollapsedFileDirs(new Set());
                  else setCollapsedFileDirs(new Set(collectFolderPaths(workspaceTree)));
                }}
              >
                <Icon name="ChevronsDownUp" />
              </button>
              <button
                type="button"
                className="fe-icon-btn"
                title="Обновить"
                aria-label="Refresh files"
                onClick={() => void loadWorkspaceFiles()}
              >
                <Icon name="RefreshCw" />
              </button>
            </div>
          </div>

          {prompt && (
            <form
              className="fe-inline-prompt"
              onSubmit={(event) => {
                event.preventDefault();
                void submitPrompt();
              }}
            >
              <input
                type="text"
                autoFocus
                placeholder={
                  prompt.kind === "create-file"
                    ? "Путь нового файла (например src/utils.ts)"
                    : prompt.kind === "create-folder"
                      ? "Путь новой папки"
                      : "Новый путь"
                }
                value={prompt.value}
                onChange={(event) => setPrompt({ ...prompt, value: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setPrompt(null);
                }}
              />
              <button type="submit" className="fe-icon-btn fe-xs" title="Подтвердить">
                <Icon name="Check" />
              </button>
              <button type="button" className="fe-icon-btn fe-xs" title="Отмена" onClick={() => setPrompt(null)}>
                <Icon name="X" />
              </button>
            </form>
          )}

          <div className="fe-tree-scroll">
            {loading && fileEntries.length === 0 ? (
              <div className="fe-empty-state">Загрузка файлов…</div>
            ) : workspaceTree.length === 0 ? (
              <div className="fe-empty-state">{fileQuery ? "Файлы не найдены." : "Папка пуста."}</div>
            ) : (
              <>
                {renderWorkspaceNodes(workspaceTree, 0)}
                {filesTruncated && (
                  <div className="fe-empty-state">Показаны первые 5000 элементов. Используйте поиск.</div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {modalPath !== null && (
        <DiffModal
          environmentId={environmentId}
          target={diffTarget}
          scopeLabel={SCOPE_LABELS[scope]}
          files={changedFiles}
          selectedPath={modalPath}
          onSelectPath={setModalPath}
          onClose={() => setModalPath(null)}
          mergeBaseRef={mergeBaseRef}
          initialPatches={initialPatches}
          ignoreWhitespace={ignoreWhitespace}
          onToggleIgnoreWhitespace={() => setIgnoreWhitespace((v) => !v)}
          viewedMap={viewedMap}
          onToggleViewed={(file, viewed) => void handleToggleViewed(file, viewed)}
          canRunLocalGit={canRunLocalGit}
          porcelain={porcelain}
          onStage={handleStage}
          onUnstage={handleUnstage}
          onDiscard={handleDiscard}
          onOpenEditor={(filePath) => {
            setModalPath(null);
            if (fileEntries.length === 0) void loadWorkspaceFiles();
            setEditorPath(filePath);
          }}
        />
      )}

      {editorPath !== null && (
        <EditorModal
          environmentId={environmentId}
          initialPath={editorPath}
          fileEntries={fileEntries}
          changeStatusByPath={changeStatusByPath}
          autoSave={autoSave}
          onClose={() => setEditorPath(null)}
          onOpenDiff={(filePath) => {
            setEditorPath(null);
            setModalPath(filePath);
          }}
          onFileSaved={() => {
            void loadChanges();
          }}
        />
      )}
    </div>
  );
}

const HIDE_BUILTIN_DIFF_CSS = `
div:has(> button[aria-label="Show diff panel"]),
button[aria-label="Show diff panel"],
[data-bb-plugin="bb--git"]:has(#thread-prompt-banner-git-toggle),
[data-bb-plugin="bb--git"]:has(#thread-prompt-banner-git-body),
[data-bb-plugin="bb--git"]:has([title^="All changes:"]) {
  display: none !important;
}
`;

export default definePluginApp((app) => {
  app.experimental_icons.register({ name: "file-explorer/folder-tree", component: FolderTreeSvg });
  app.slots.fileOpener({
    id: BB_PREVIEW_EDITOR_OPENER,
    title: "File Explorer Editor",
    extensions: [],
    component: BbPreviewEditor,
  });
  app.contentScripts.register({
    id: "hide-builtin-diff-tab",
    mount: ({ signal }) => {
      const style = document.createElement("style");
      style.dataset.bbPlugin = "file-explorer-hide-diff";
      style.textContent = HIDE_BUILTIN_DIFF_CSS;
      document.head.appendChild(style);
      const cleanup = () => {
        style.remove();
      };
      signal.addEventListener("abort", cleanup, { once: true });
      return cleanup;
    },
  });
  app.slots.experimental_tab({
    id: "explorer",
    context: { kind: "thread" },
    availability: "fixed",
    title: "Files & Diff",
    tooltip: "Проводник файлов и Git Diff",
    icon: "file-explorer/folder-tree",
    layout: "flush",
    component: ExplorerPanel,
  });
  app.slots.experimental_threadContextItem({
    id: "fe-changed-files",
    title: "Changed files",
    group: experimental_THREAD_INFO_ROW_GROUPS.git,
    order: 10,
    banner: {
      summary: ChangedFilesBannerSummary,
      action: ChangedFilesBannerAction,
      details: ChangedFilesBannerDetails,
      useVisible: useChangedFilesBannerVisible,
    },
    card: {
      row: ChangedFilesCardRow,
    },
  });
  app.slots.experimental_appOverlay({
    id: "fe-diff-overlay",
    component: GlobalDiffOverlay,
  });
});
