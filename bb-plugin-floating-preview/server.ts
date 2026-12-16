import { execFile } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { rpcContract, type DocKind, type DocLocator, type WorkspaceDocItem } from "./contract";

export { rpcContract };

const execFileAsync = promisify(execFile);

const MAX_PDF_BYTES = 80 * 1024 * 1024; // 80 MB
const MAX_MD_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_WORKSPACE_FILES = 1500;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".turbo",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
]);

export function detectDocKind(filePath: string): DocKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (ext === ".md" || ext === ".markdown" || ext === ".mdx") return "markdown";
  return null;
}

export function normalizeRelativePath(raw: string): string {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Invalid relative path.");
  }
  const segments = cleaned.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Path traversal is not allowed.");
  }
  return cleaned;
}

export function resolveWithinRoot(rootPath: string, relativePath: string): string {
  const safe = normalizeRelativePath(relativePath);
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(resolvedRoot, safe);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path escapes workspace root.");
  }
  return resolvedTarget;
}

async function pickLocalFilesNative(): Promise<{ paths: string[]; cancelled: boolean }> {
  if (process.platform === "win32") {
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "Add-Type -AssemblyName System.Windows.Forms",
      "$dlg = New-Object System.Windows.Forms.OpenFileDialog",
      "$dlg.Title = 'Открыть PDF или Markdown'",
      "$dlg.Filter = 'PDF & Markdown (*.pdf;*.md;*.markdown;*.mdx)|*.pdf;*.md;*.markdown;*.mdx|PDF (*.pdf)|*.pdf|Markdown (*.md;*.markdown;*.mdx)|*.md;*.markdown;*.mdx|All files (*.*)|*.*'",
      "$dlg.Multiselect = $true",
      "$dlg.CheckFileExists = $true",
      "if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {",
      "  $dlg.FileNames | ForEach-Object { Write-Output $_ }",
      "}",
    ].join("; ");
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", psScript],
      {
        windowsHide: true,
        timeout: 180_000,
        maxBuffer: 1024 * 1024,
      },
    );
    const paths = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return { paths, cancelled: paths.length === 0 };
  }

  if (process.platform === "darwin") {
    const script =
      'set chosen to choose file with prompt "Open PDF or Markdown" of type {"pdf", "md", "markdown", "mdx", "public.plain-text"} with multiple selections allowed\nrepeat with f in chosen\nlog POSIX path of f\nend repeat';
    try {
      const { stderr } = await execFileAsync("osascript", ["-e", script], {
        timeout: 180_000,
      });
      const paths = stderr
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      return { paths, cancelled: paths.length === 0 };
    } catch {
      return { paths: [], cancelled: true };
    }
  }

  return { paths: [], cancelled: true };
}

async function scanWorkspaceDocs(rootPath: string): Promise<{ files: WorkspaceDocItem[]; truncated: boolean }> {
  const files: WorkspaceDocItem[] = [];
  let truncated = false;

  const walk = async (dir: string, relPrefix: string) => {
    if (truncated) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(dir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        const kind = detectDocKind(entry.name);
        if (!kind) continue;
        const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        files.push({ path: relPath, name: entry.name, kind });
        if (files.length >= MAX_WORKSPACE_FILES) {
          truncated = true;
          break;
        }
      }
    }
  };

  await walk(rootPath, "");
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
  return { files, truncated };
}

export default async (bb: BbPluginApi) => {
  async function resolveTargetPath(locator: DocLocator): Promise<{ absPath: string; displayPath: string }> {
    if (locator.source === "local") {
      const cleaned = locator.path.trim().replace(/^["']|["']$/g, "");
      if (!path.isAbsolute(cleaned)) {
        throw new Error("Укажите абсолютный путь к файлу.");
      }
      const absPath = path.resolve(cleaned);
      return { absPath, displayPath: absPath };
    }
    const env = await bb.sdk.environments.get({ environmentId: locator.environmentId });
    if (!env.path) {
      throw new Error("Окружение не имеет локального пути.");
    }
    const absPath = resolveWithinRoot(env.path, locator.path);
    return { absPath, displayPath: absPath };
  }

  bb.rpc.register(rpcContract, {
    pickLocalFiles: async () => {
      return pickLocalFilesNative();
    },

    listWorkspaceDocs: async ({ environmentId }) => {
      const env = await bb.sdk.environments.get({ environmentId });
      if (!env.path) {
        return { rootPath: null, files: [], truncated: false };
      }
      const { files, truncated } = await scanWorkspaceDocs(env.path);
      return { rootPath: env.path, files, truncated };
    },

    readDoc: async (locator) => {
      const { absPath, displayPath } = await resolveTargetPath(locator);
      const kind = detectDocKind(absPath);
      if (!kind) {
        throw new Error("Поддерживаются только файлы .pdf, .md, .markdown и .mdx.");
      }
      const info = await stat(absPath);
      if (!info.isFile()) {
        throw new Error("Указанный путь не является файлом.");
      }
      const name = path.basename(absPath);

      if (kind === "pdf") {
        if (info.size > MAX_PDF_BYTES) {
          throw new Error(`PDF слишком большой (${Math.round(info.size / (1024 * 1024))} МБ, лимит 80 МБ).`);
        }
        const buffer = await readFile(absPath);
        return {
          kind: "pdf" as const,
          displayPath,
          name,
          base64: buffer.toString("base64"),
          mtimeMs: info.mtimeMs,
          sizeBytes: info.size,
        };
      }

      if (info.size > MAX_MD_BYTES) {
        throw new Error(`Markdown-файл слишком большой (${Math.round(info.size / (1024 * 1024))} МБ, лимит 10 МБ).`);
      }
      const content = await readFile(absPath, "utf8");
      return {
        kind: "markdown" as const,
        displayPath,
        name,
        content,
        mtimeMs: info.mtimeMs,
        sizeBytes: info.size,
        writable: true,
      };
    },

    writeMarkdown: async ({ locator, content }) => {
      const { absPath } = await resolveTargetPath(locator);
      const kind = detectDocKind(absPath);
      if (kind !== "markdown") {
        throw new Error("Сохранение поддерживается только для Markdown-файлов.");
      }
      await writeFile(absPath, content, "utf8");
      const info = await stat(absPath);
      return {
        ok: true as const,
        mtimeMs: info.mtimeMs,
        sizeBytes: info.size,
      };
    },
  });

  bb.cli.register({
    name: "floating-preview",
    summary: "Open local PDF or Markdown files in Floating Reader",
    commands: [
      {
        name: "open",
        summary: "Open a local .md/.markdown/.mdx/.pdf file in Floating Reader",
        usage: "bb floating-preview open <path>",
      },
    ],
    async run(argv) {
      const [command, ...rest] = argv;
      if (command !== "open" || rest.length === 0) {
        return {
          exitCode: 1,
          stderr: "Usage: bb floating-preview open <path>",
        };
      }
      const rawPath = rest.join(" ").trim().replace(/^["']|["']$/g, "");
      if (!rawPath) {
        return { exitCode: 1, stderr: "Empty file path." };
      }
      const absPath = path.resolve(rawPath);
      const kind = detectDocKind(absPath);
      if (!kind) {
        return {
          exitCode: 1,
          stderr: "Supported extensions: .pdf, .md, .markdown, .mdx",
        };
      }
      const info = await stat(absPath).catch(() => null);
      if (!info || !info.isFile()) {
        return {
          exitCode: 1,
          stderr: `File not found: ${absPath}`,
        };
      }
      bb.realtime.publish("open-local-file", { path: absPath, kind });
      return {
        exitCode: 0,
        stdout: `Opened in Floating Reader: ${absPath}`,
      };
    },
  });
};
