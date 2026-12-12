import { useCallback, useEffect, useMemo, useState } from "react";
import {
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  experimental_useThread,
  useRealtime,
  useRpc,
  useSettings,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadContextSegmentInput,
  type ExperimentalThreadContextSegmentProps,
} from "@get-bb/plugin-sdk/app";
import type { ChangedFile, DiffTarget, FileEntry, PorcelainStatus, rpcContract } from "./contract";
import { DiffModal } from "./diff-modal";
import { EditorModal } from "./editor-modal";
import { useGitClient, type InitialPatch } from "./git-client";
import { UiIcon as Icon } from "./icons";
import { fileIconName, statusBadge } from "./tree";

type EnvChangesSnapshot = {
  environmentId: string;
  isGitRepo: boolean;
  mergeBaseBranch: string | null;
  canRunLocalGit: boolean;
  diffTarget: DiffTarget;
  files: ChangedFile[];
  mergeBaseRef: string | null;
  initialPatches: Map<string, InitialPatch>;
  updatedAt: number;
};

type GlobalModalState =
  | { kind: "closed" }
  | { kind: "diff"; environmentId: string; selectedPath: string }
  | { kind: "editor"; environmentId: string; initialPath: string };

const envCache = new Map<string, EnvChangesSnapshot>();
const envInFlight = new Map<string, Promise<EnvChangesSnapshot | null>>();
const envListeners = new Set<() => void>();

let modalState: GlobalModalState = { kind: "closed" };
const modalListeners = new Set<() => void>();

function notifyEnvListeners() {
  for (const listener of envListeners) listener();
}

function notifyModalListeners() {
  for (const listener of modalListeners) listener();
}

export function openGlobalDiffModal(environmentId: string, selectedPath: string) {
  modalState = { kind: "diff", environmentId, selectedPath };
  notifyModalListeners();
}

export function openGlobalEditorModal(environmentId: string, initialPath: string) {
  modalState = { kind: "editor", environmentId, initialPath };
  notifyModalListeners();
}

export function closeGlobalModal() {
  modalState = { kind: "closed" };
  notifyModalListeners();
}

function useGlobalModalState(): GlobalModalState {
  const [state, setState] = useState<GlobalModalState>(modalState);
  useEffect(() => {
    const onChange = () => setState(modalState);
    modalListeners.add(onChange);
    return () => {
      modalListeners.delete(onChange);
    };
  }, []);
  return state;
}

const CACHE_TTL_MS = 2_000;

function useEnvChanges(environmentId: string | null, threadId?: string) {
  const rpc = useRpc<typeof rpcContract>();
  const git = useGitClient();
  const threadState = experimental_useThread(threadId ?? "");
  const threadStatus = threadState.status === "ready" ? threadState.thread.status : null;

  const [, setVersion] = useState(0);

  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    envListeners.add(onChange);
    return () => {
      envListeners.delete(onChange);
    };
  }, []);

  const refresh = useCallback(
    async (force: boolean) => {
      if (!environmentId) return;
      const cached = envCache.get(environmentId);
      if (!force && cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
        return;
      }
      const existing = envInFlight.get(environmentId);
      if (existing) {
        await existing;
        return;
      }
      const task = (async (): Promise<EnvChangesSnapshot | null> => {
        try {
          const info = await rpc.call("workspaceInfo", { environmentId });
          if (!info.isGitRepo) {
            const empty: EnvChangesSnapshot = {
              environmentId,
              isGitRepo: false,
              mergeBaseBranch: null,
              canRunLocalGit: false,
              diffTarget: { type: "uncommitted" },
              files: [],
              mergeBaseRef: null,
              initialPatches: new Map(),
              updatedAt: Date.now(),
            };
            envCache.set(environmentId, empty);
            notifyEnvListeners();
            return empty;
          }
          const diffTarget: DiffTarget = info.mergeBaseBranch
            ? { type: "all", mergeBaseBranch: info.mergeBaseBranch }
            : { type: "uncommitted" };
          const filesRes = await git.fetchFiles(environmentId, diffTarget, false);
          const snap: EnvChangesSnapshot = {
            environmentId,
            isGitRepo: true,
            mergeBaseBranch: info.mergeBaseBranch,
            canRunLocalGit: info.canRunLocalGit,
            diffTarget,
            files: filesRes.outcome === "available" ? filesRes.files : [],
            mergeBaseRef: filesRes.outcome === "available" ? filesRes.mergeBaseRef : null,
            initialPatches: filesRes.outcome === "available" ? filesRes.initialPatches : new Map(),
            updatedAt: Date.now(),
          };
          envCache.set(environmentId, snap);
          notifyEnvListeners();
          return snap;
        } catch {
          return null;
        } finally {
          envInFlight.delete(environmentId);
        }
      })();
      envInFlight.set(environmentId, task);
      await task;
    },
    [environmentId, rpc, git],
  );

  useEffect(() => {
    if (!environmentId) return;
    void refresh(false);
  }, [environmentId, refresh]);

  // Refresh when thread status transitions (e.g. agent finishes a turn)
  useEffect(() => {
    if (!environmentId || !threadStatus) return;
    void refresh(true);
  }, [environmentId, threadStatus, refresh]);

  useRealtime("workspace-changed", (payload) => {
    if (!environmentId) return;
    const targetEnvId =
      payload && typeof payload === "object" && "environmentId" in payload
        ? (payload as { environmentId?: unknown }).environmentId
        : null;
    if (targetEnvId && targetEnvId !== environmentId) return;
    void refresh(true);
  });

  useEffect(() => {
    if (!environmentId) return;
    const onFocus = () => void refresh(false);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [environmentId, refresh]);

  const snapshot = environmentId ? envCache.get(environmentId) ?? null : null;
  return { snapshot, refresh };
}

function summarizeFiles(files: ChangedFile[]) {
  let additions = 0;
  let deletions = 0;
  for (const f of files) {
    additions += f.additions;
    deletions += f.deletions;
  }
  return { count: files.length, additions, deletions };
}

function formatFileCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} файл`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} файла`;
  return `${count} файлов`;
}

export function useChangedFilesBannerVisible(input: ExperimentalThreadContextSegmentInput): boolean {
  const envId = input.environment?.id ?? null;
  const { snapshot } = useEnvChanges(envId, input.threadId);
  return Boolean(snapshot && snapshot.isGitRepo && snapshot.files.length > 0);
}

export function ChangedFilesBannerSummary(props: ExperimentalThreadContextSegmentProps) {
  const envId = props.environment?.id ?? null;
  const { snapshot } = useEnvChanges(envId, props.threadId);
  if (!snapshot || snapshot.files.length === 0) return null;

  const { count, additions, deletions } = summarizeFiles(snapshot.files);
  const label = formatFileCount(count);

  return (
    <button
      ref={props.toggleRef}
      type="button"
      className="fe-banner-toggle"
      aria-expanded={props.isExpanded}
      aria-label={`Изменённые файлы: ${label}, +${additions} −${deletions}`}
      onClick={props.onToggle}
    >
      <Icon name="GitCompare" className="fe-banner-icon" />
      <span className="fe-banner-label">{label}</span>
      <span className="fe-banner-stats">
        {additions > 0 && <span className="fe-add">+{additions}</span>}
        {deletions > 0 && <span className="fe-del">−{deletions}</span>}
      </span>
      <Icon name={props.isExpanded ? "ChevronUp" : "ChevronDown"} className="fe-banner-chevron" />
    </button>
  );
}

export function ChangedFilesBannerAction(props: ExperimentalThreadContextSegmentProps) {
  const envId = props.environment?.id ?? null;
  const { snapshot } = useEnvChanges(envId, props.threadId);
  if (!envId || !snapshot || snapshot.files.length === 0) return null;

  const firstPath = snapshot.files[0]!.path;
  return (
    <button
      type="button"
      className="fe-banner-action"
      title="Открыть Diff"
      onClick={() => openGlobalDiffModal(envId, firstPath)}
    >
      <Icon name="GitCompare" className="fe-banner-action-icon" />
      <span>Diff</span>
    </button>
  );
}

export function ChangedFilesBannerDetails(props: ExperimentalThreadContextSegmentProps) {
  const envId = props.environment?.id ?? null;
  const { snapshot } = useEnvChanges(envId, props.threadId);
  if (!props.isExpanded || !envId || !snapshot || snapshot.files.length === 0) return null;

  return (
    <div className="fe-banner-details">
      <ul className="fe-banner-file-list">
        {snapshot.files.map((file) => {
          const badge = statusBadge(file);
          const slashIdx = file.path.lastIndexOf("/");
          const fileName = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path;
          const dirPath = slashIdx >= 0 ? file.path.slice(0, slashIdx) : "";
          return (
            <li key={file.path}>
              <button
                type="button"
                className="fe-banner-file-row"
                title={file.path}
                onClick={() => openGlobalDiffModal(envId, file.path)}
              >
                <Icon name={fileIconName(fileName)} className="fe-banner-file-icon" />
                <span className="fe-banner-file-name">{fileName}</span>
                {dirPath && <span className="fe-banner-file-dir">{dirPath}</span>}
                <span className="fe-banner-file-right">
                  {file.additions > 0 && <span className="fe-add">+{file.additions}</span>}
                  {file.deletions > 0 && <span className="fe-del">−{file.deletions}</span>}
                  <span className={`fe-badge fe-tone-${badge.tone}`}>{badge.letter}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="fe-banner-details-footer">
        <button
          ref={props.collapseRef}
          type="button"
          className="fe-banner-collapse"
          onClick={props.onToggle}
        >
          Свернуть
        </button>
      </div>
    </div>
  );
}

export function ChangedFilesCardRow(props: ExperimentalThreadContextCardProps) {
  const envId = props.environment?.id ?? null;
  const { snapshot } = useEnvChanges(envId, props.threadId);
  if (!envId || !snapshot || snapshot.files.length === 0) return null;

  const { count, additions, deletions } = summarizeFiles(snapshot.files);
  const firstPath = snapshot.files[0]!.path;

  return (
    <ThreadContextCardRow
      icon="FileDiff"
      label={`Изменения (${count})`}
      title={`Открыть Diff (${formatFileCount(count)}, +${additions} −${deletions})`}
      trailing={
        <span className="fe-banner-stats">
          {additions > 0 && <span className="fe-add">+{additions}</span>}
          {deletions > 0 && <span className="fe-del">−{deletions}</span>}
        </span>
      }
      onClick={() => openGlobalDiffModal(envId, firstPath)}
    />
  );
}

const emptyPorcelain: PorcelainStatus = { available: false, staged: {}, unstaged: {}, untracked: [] };

export function GlobalDiffOverlay() {
  const state = useGlobalModalState();
  const rpc = useRpc<typeof rpcContract>();
  const git = useGitClient();
  const settings = useSettings();
  const autoSave = settings.values?.autoSave === true;

  const environmentId = state.kind === "closed" ? null : state.environmentId;
  const { snapshot, refresh } = useEnvChanges(environmentId);

  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [files, setFiles] = useState<ChangedFile[]>([]);
  const [mergeBaseRef, setMergeBaseRef] = useState<string | null>(null);
  const [initialPatches, setInitialPatches] = useState<Map<string, InitialPatch>>(() => new Map());
  const [viewedMap, setViewedMap] = useState<Map<string, string>>(() => new Map());
  const [porcelain, setPorcelain] = useState<PorcelainStatus>(emptyPorcelain);
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);

  const diffTarget: DiffTarget = useMemo(
    () => snapshot?.diffTarget ?? { type: "uncommitted" },
    [snapshot?.diffTarget],
  );
  const scopeLabel = diffTarget.type === "all" ? "Все изменения" : "Незакоммиченные";
  const canRunLocalGit = snapshot?.canRunLocalGit ?? false;

  const loadFullState = useCallback(async () => {
    if (!environmentId) return;
    try {
      const [filesRes, viewed, status] = await Promise.all([
        git.fetchFiles(environmentId, diffTarget, ignoreWhitespace),
        git.fetchViewed(environmentId, diffTarget),
        rpc.call("porcelainStatus", { environmentId }),
      ]);
      if (filesRes.outcome === "available") {
        setFiles(filesRes.files);
        setMergeBaseRef(filesRes.mergeBaseRef);
        setInitialPatches(filesRes.initialPatches);
      } else {
        setFiles([]);
      }
      setViewedMap(viewed);
      setPorcelain(status);
    } catch {
      // Keep previous state on transient errors.
    }
  }, [environmentId, diffTarget, ignoreWhitespace, git, rpc]);

  useEffect(() => {
    if (state.kind === "closed" || !environmentId) return;
    if (snapshot) {
      setFiles(snapshot.files);
      setMergeBaseRef(snapshot.mergeBaseRef);
      setInitialPatches(snapshot.initialPatches);
    }
    void loadFullState();
  }, [state.kind, environmentId, snapshot, loadFullState]);

  useEffect(() => {
    if (state.kind !== "editor" || !environmentId) return;
    void rpc
      .call("listFiles", { environmentId })
      .then((res) => setFileEntries(res.entries))
      .catch(() => {});
  }, [state.kind, environmentId, rpc]);

  const handleStage = useCallback(
    async (paths: string[]) => {
      if (!environmentId || paths.length === 0) return;
      await rpc.call("gitStage", { environmentId, paths });
      await Promise.all([loadFullState(), refresh(true)]);
    },
    [environmentId, rpc, loadFullState, refresh],
  );

  const handleUnstage = useCallback(
    async (paths: string[]) => {
      if (!environmentId || paths.length === 0) return;
      await rpc.call("gitUnstage", { environmentId, paths });
      await Promise.all([loadFullState(), refresh(true)]);
    },
    [environmentId, rpc, loadFullState, refresh],
  );

  const handleDiscard = useCallback(
    async (file: ChangedFile) => {
      if (!environmentId) return;
      await rpc.call("gitDiscard", {
        environmentId,
        path: file.path,
        untracked: file.origin === "untracked",
      });
      await Promise.all([loadFullState(), refresh(true)]);
    },
    [environmentId, rpc, loadFullState, refresh],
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
      } catch {
        // Ignore transient viewed error.
      }
    },
    [environmentId, diffTarget, git],
  );

  const changeStatusByPath = useMemo(() => {
    const map = new Map<string, ChangedFile>();
    for (const file of files) map.set(file.path, file);
    return map;
  }, [files]);

  if (state.kind === "closed" || !environmentId) return null;

  if (state.kind === "diff") {
    return (
      <DiffModal
        environmentId={environmentId}
        target={diffTarget}
        scopeLabel={scopeLabel}
        files={files}
        selectedPath={state.selectedPath}
        onSelectPath={(path) => openGlobalDiffModal(environmentId, path)}
        onClose={closeGlobalModal}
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
        onOpenEditor={(filePath) => openGlobalEditorModal(environmentId, filePath)}
      />
    );
  }

  return (
    <EditorModal
      environmentId={environmentId}
      initialPath={state.initialPath}
      fileEntries={fileEntries}
      changeStatusByPath={changeStatusByPath}
      autoSave={autoSave}
      onClose={closeGlobalModal}
      onOpenDiff={(filePath) => openGlobalDiffModal(environmentId, filePath)}
      onFileSaved={() => {
        void loadFullState();
        void refresh(true);
      }}
    />
  );
}
