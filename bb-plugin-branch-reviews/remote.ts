export type Remote = { name: string; provider: "github" | "gitlab"; host: string; path: string };

export const is100up = (value: string | null) =>
  Boolean(value && /(?:^|[\\/:])100up(?:[/\\]|$)|(?:^|[\\/:])100up-salda(?:[.\\/]|$)/i.test(value));

export const parseRemote = (name: string, value: string, gitlabOnly: boolean): Remote | null => {
  const ssh = /^(?:[\w.-]+@)?([\w.-]+):([^/].+)$/.exec(value);
  let url: URL;
  try {
    url = new URL(ssh ? "ssh://" + ssh[1] + "/" + ssh[2] : value);
  } catch {
    return null;
  }
  if (!["https:", "http:", "ssh:"].includes(url.protocol)) return null;
  const path = url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(path) || path.split("/").some(part => part === "." || part === "..")) return null;
  const github = url.hostname.toLowerCase() === "github.com" || url.hostname.toLowerCase() === "ssh.github.com";
  if (github && (gitlabOnly || is100up(path) || path.split("/").length !== 2)) return null;
  return { name, host: github ? "github.com" : url.protocol === "ssh:" ? url.hostname : url.host, path, provider: github ? "github" : "gitlab" };
};

export const date = (value: string | null | undefined) => value ? Date.parse(value) || 0 : 0;
export const elapsed = (start: string | null | undefined, end: string | null | undefined) =>
  date(start) && date(end) >= date(start) ? Math.round((date(end) - date(start)) / 1000) : null;

export const safeLink = (value: string): string => {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
};
