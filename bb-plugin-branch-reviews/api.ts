import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { Remote } from "./remote";

const exec = promisify(execFile);
class CommandError extends Error {
  constructor(message: string, readonly status: string | undefined) { super(message); }
}
export const ignoreMissingBranch = (error: unknown) => {
  if (error instanceof CommandError && error.status === "404") return null;
  throw error;
};

const executable = async (tool: string) => {
  const path = Object.entries(process.env).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
  const windows = process.platform === "win32";
  for (const entry of path.split(delimiter)) {
    const directory = entry.trim().replace(/^"|"$/g, "");
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, windows ? tool + ".exe" : tool);
    if (await access(candidate, windows ? constants.F_OK : constants.X_OK).then(() => true, () => false)) return candidate;
  }
  throw new Error("Не найдена команда " + tool + " на машине треда.");
};

export const command = async (cwd: string, signal: AbortSignal, tool: string, args: string[]) => {
  const file = await executable(tool);
  try {
    const { stdout } = await exec(file, args, {
      cwd, signal, windowsHide: true, timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", GLAB_PROMPT_DISABLED: "1", GLAB_NO_UPDATE_NOTIFIER: "1" },
    });
    return stdout.trim();
  } catch (error) {
    const failure = error as { stderr?: string };
    const status = /(?:^|\D)(401|403|404|429)(?:\D|$)/.exec(failure.stderr ?? "")?.[1];
    throw new CommandError(status
      ? tool + " вернул HTTP " + status + ". Проверь подключение и доступ к репозиторию."
      : "Команда " + tool + " не завершилась. Проверь подключение и повтори.", status);
  }
};

export type Api = {
  get<T>(path: string, params?: Record<string, string | number>): Promise<T>;
  pages<T>(path: string, params?: Record<string, string | number>, key?: string): Promise<T[]>;
  graphql<T>(query: string, fields: Record<string, string | number | null>): Promise<T>;
};

export const apiFor = (remote: Remote, cwd: string, signal: AbortSignal): Api => {
  const tool = remote.provider === "github" ? "gh" : "glab";
  const call = async <T>(args: string[]) => JSON.parse(await command(cwd, signal, tool, ["api", "--hostname", remote.host, ...args])) as T;
  const get: Api["get"] = (path, params = {}) => {
    const search = new URLSearchParams(Object.entries(params).map(([name, value]) => [name, String(value)]));
    return call(["--method", "GET", path + (search.size ? "?" + search : "")]);
  };
  return {
    get,
    pages: async <T>(path: string, params = {}, key?: string) => {
      const result: T[] = [];
      for (let page = 1; page <= 25; page += 1) {
        const response = await get<T[] | Record<string, T[]>>(path, { ...params, per_page: 100, page });
        const items = key && !Array.isArray(response) ? response[key] : response;
        if (!Array.isArray(items)) throw new Error("Сервер вернул неожиданный список.");
        result.push(...items);
        if (items.length < 100) return result;
      }
      throw new Error("Сервер вернул больше 2500 записей. Список не удалось загрузить целиком.");
    },
    graphql: async <T>(query: string, fields: Record<string, string | number | null>) => {
      const args = Object.entries(fields).flatMap(([key, value]) => value === null ? [] : [typeof value === "number" ? "-F" : "-f", key + "=" + value]);
      const result = await call<{ data?: T; errors?: unknown[] }>(["graphql", "-f", "query=" + query, ...args]);
      if (!result.data || result.errors?.length) throw new Error("GitHub не вернул данные обсуждений.");
      return result.data;
    },
  };
};
