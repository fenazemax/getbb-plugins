import type { ChangedFile, FileEntry } from "./contract";

export type TreeNode<T> =
  | {
      kind: "folder";
      id: string;
      name: string;
      path: string;
      fileCount: number;
      children: TreeNode<T>[];
    }
  | {
      kind: "file";
      id: string;
      name: string;
      path: string;
      data: T;
    };

type MutableFolder<T> = {
  kind: "folder";
  name: string;
  path: string;
  folders: Map<string, MutableFolder<T>>;
  files: Array<{ name: string; path: string; data: T }>;
};

const compareNames = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

export function buildCompactTree<T>(
  items: Array<{ path: string; data: T }>,
  options?: { extraDirs?: string[]; compact?: boolean },
): TreeNode<T>[] {
  const compact = options?.compact ?? true;
  const root: MutableFolder<T> = { kind: "folder", name: "", path: "", folders: new Map(), files: [] };

  const ensureFolder = (segments: string[]): MutableFolder<T> => {
    let cursor = root;
    let currentPath = "";
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let next = cursor.folders.get(seg);
      if (!next) {
        next = { kind: "folder", name: seg, path: currentPath, folders: new Map(), files: [] };
        cursor.folders.set(seg, next);
      }
      cursor = next;
    }
    return cursor;
  };

  if (options?.extraDirs) {
    for (const dir of options.extraDirs) {
      const normalized = dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (normalized) ensureFolder(normalized.split("/"));
    }
  }

  for (const item of items) {
    const normalized = item.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!normalized) continue;
    const segments = normalized.split("/");
    const fileName = segments.pop()!;
    const folder = ensureFolder(segments);
    folder.files.push({ name: fileName, path: normalized, data: item.data });
  }

  const finalize = (folder: MutableFolder<T>): TreeNode<T>[] => {
    const folderNodes: Array<Extract<TreeNode<T>, { kind: "folder" }>> = [];
    for (const child of folder.folders.values()) {
      let current = child;
      let label = child.name;
      while (compact && current.files.length === 0 && current.folders.size === 1) {
        const only = current.folders.values().next().value!;
        label = `${label}/${only.name}`;
        current = only;
      }
      const children = finalize(current);
      const fileCount = children.reduce((sum, node) => sum + (node.kind === "folder" ? node.fileCount : 1), 0);
      folderNodes.push({
        kind: "folder",
        id: `dir:${current.path}`,
        name: label,
        path: current.path,
        fileCount,
        children,
      });
    }
    folderNodes.sort((a, b) => compareNames(a.name, b.name));

    const fileNodes: Array<Extract<TreeNode<T>, { kind: "file" }>> = folder.files
      .map((file) => ({
        kind: "file" as const,
        id: `file:${file.path}`,
        name: file.name,
        path: file.path,
        data: file.data,
      }))
      .sort((a, b) => compareNames(a.name, b.name));

    return [...folderNodes, ...fileNodes];
  };

  return finalize(root);
}

export function buildWorkspaceTree(entries: FileEntry[], query = ""): TreeNode<FileEntry>[] {
  const q = query.trim().toLowerCase();
  const files: Array<{ path: string; data: FileEntry }> = [];
  const dirs: string[] = [];

  for (const entry of entries) {
    if (entry.kind === "file") {
      if (!q || entry.path.toLowerCase().includes(q)) {
        files.push({ path: entry.path, data: entry });
      }
    } else if (!q) {
      dirs.push(entry.path);
    }
  }

  return buildCompactTree(files, { extraDirs: dirs, compact: true });
}

export function filterChangedFiles(files: ChangedFile[], query: string): ChangedFile[] {
  const q = query.trim().toLowerCase();
  if (!q) return files;
  return files.filter(
    (file) =>
      file.path.toLowerCase().includes(q) ||
      (file.previousPath && file.previousPath.toLowerCase().includes(q)),
  );
}

export function collectFolderPaths<T>(nodes: TreeNode<T>[]): string[] {
  const out: string[] = [];
  const walk = (list: TreeNode<T>[]) => {
    for (const node of list) {
      if (node.kind === "folder") {
        out.push(node.path);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

export type StatusBadge = {
  letter: string;
  tone: "modified" | "added" | "deleted" | "renamed";
  label: string;
};

export function statusBadge(file: Pick<ChangedFile, "changeKind" | "origin">): StatusBadge {
  if (file.origin === "untracked") return { letter: "U", tone: "added", label: "Untracked" };
  switch (file.changeKind) {
    case "added":
      return { letter: "A", tone: "added", label: "Added" };
    case "deleted":
      return { letter: "D", tone: "deleted", label: "Deleted" };
    case "renamed":
      return { letter: "R", tone: "renamed", label: "Renamed" };
    case "copied":
      return { letter: "C", tone: "renamed", label: "Copied" };
    case "type_changed":
      return { letter: "T", tone: "modified", label: "Type changed" };
    default:
      return { letter: "M", tone: "modified", label: "Modified" };
  }
}

export function fileIconName(filePath: string): "FileCode" | "FileJson" | "FileText" | "FileImage" | "File" {
  const lower = filePath.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp)$/.test(lower)) return "FileImage";
  if (/\.(json|jsonc|jsonl)$/.test(lower)) return "FileJson";
  if (/\.(md|mdx|txt|rst|log)$/.test(lower)) return "FileText";
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|c|cpp|h|hpp|cs|rb|php|sh|ps1|css|scss|html|xml|yaml|yml|toml|sql)$/.test(lower)) {
    return "FileCode";
  }
  return "File";
}
