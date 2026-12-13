export type UsageWindow = {
  id: string;
  kind: string;
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  model: string | null;
};

export type UsageStatus =
  | "ok"
  | "error"
  | "not_installed"
  | "signed_out"
  | "unavailable"
  | "other";

export type UsageResource = {
  key: string;
  pluginId: string;
  resourceId: string;
  providerId: string;
  label: string;
  scopeLabel: string | null;
  status: UsageStatus;
  planLabel: string | null;
  accountEmail: string | null;
  message: string | null;
  observedAt: number | null;
  windows: UsageWindow[];
};

export type UsageSnapshot = {
  updatedAt: number;
  resources: UsageResource[];
};

export type UsageTone = "normal" | "warning" | "critical";

export type SecondaryWarning = {
  window: UsageWindow;
  tone: "warning" | "critical";
};

export const DEFAULT_WARNING_THRESHOLD = 85;

export function isResourceVisible(resource: UsageResource): boolean {
  if (resource.status === "not_installed" || resource.status === "signed_out") {
    return false;
  }
  if (resource.status === "ok") {
    return resource.windows.length > 0 || Boolean(resource.planLabel);
  }
  return resource.status === "error" || resource.status === "unavailable";
}

function windowDurationRank(window: UsageWindow): number {
  const kind = window.kind.toLowerCase();
  const label = window.label.toLowerCase();

  if (kind === "five-hour" || kind === "session" || kind === "hourly") return 10;
  if (/\b(1|2|3|4|5|6)\s*(h|hr|hour|ч)\b|session|сесси/.test(label)) return 10;

  if (kind === "daily" || kind === "day") return 20;
  if (/\b(day|daily|24\s*h|дн|суточ)/.test(label)) return 20;

  if (kind === "weekly" || kind === "week") return 30;
  if (/week|недел/.test(label)) return 30;

  if (kind === "monthly" || kind === "month") return 40;
  if (/month|месяц|месяч/.test(label)) return 40;

  return 50;
}

export function pickPrimaryWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  if (windows.length === 0) return null;
  let best = windows[0]!;
  let bestPercent = clampPercent(best.usedPercent);
  let bestRank = windowDurationRank(best);
  for (let i = 1; i < windows.length; i += 1) {
    const candidate = windows[i]!;
    const pct = clampPercent(candidate.usedPercent);
    const rank = windowDurationRank(candidate);
    if (pct > bestPercent || (pct === bestPercent && rank < bestRank)) {
      best = candidate;
      bestPercent = pct;
      bestRank = rank;
    }
  }
  return best;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function usageTone(usedPercent: number): UsageTone {
  const pct = clampPercent(usedPercent);
  if (pct >= 90) return "critical";
  if (pct >= 75) return "warning";
  return "normal";
}

export function findSecondaryWarning(
  windows: readonly UsageWindow[],
  primaryWindowId: string | null,
  threshold = DEFAULT_WARNING_THRESHOLD,
): SecondaryWarning | null {
  let worst: UsageWindow | null = null;
  for (const win of windows) {
    if (primaryWindowId !== null && win.id === primaryWindowId) continue;
    const pct = clampPercent(win.usedPercent);
    if (pct < threshold) continue;
    if (!worst || clampPercent(win.usedPercent) > clampPercent(worst.usedPercent)) {
      worst = win;
    }
  }
  if (!worst) return null;
  return {
    window: worst,
    tone: clampPercent(worst.usedPercent) >= 90 ? "critical" : "warning",
  };
}

export function formatShortProviderName(label: string, providerId: string): string {
  const trimmed = label.trim();
  if (/^opencode$/i.test(trimmed) || providerId === "acp-opencode") return "OpenCode";
  if (/^claude code$/i.test(trimmed) || providerId === "claude-code") return "Claude";
  if (/^codex$/i.test(trimmed) || providerId === "codex") return "Codex";
  if (
    /^antigravity$/i.test(trimmed) ||
    providerId === "acp-antigravity-acp" ||
    providerId === "antigravity-acp"
  ) {
    return "Antigravity";
  }
  if (trimmed.length > 0) return trimmed;
  return providerId;
}

export type AgyRawGroup = {
  name: string;
  buckets: Array<{
    id: string;
    name: string;
    window: string;
    remaining_fraction: number;
    reset_time?: string | null;
  }>;
};

function normalizeAgyWindowKind(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === "5h" || lower === "five-hour" || lower === "five_hour") return "five-hour";
  if (lower === "weekly" || lower === "week") return "weekly";
  if (lower === "daily" || lower === "day") return "daily";
  if (lower === "monthly" || lower === "month") return "monthly";
  return lower || "custom";
}

function formatAgyWindowLabel(kind: string, fallbackName: string): string {
  if (kind === "five-hour") return "5 hour";
  if (kind === "weekly") return "Weekly";
  if (kind === "daily") return "Daily";
  if (kind === "monthly") return "Monthly";
  return fallbackName.replace(/\s*Limit Remaining\s*$/i, "").trim() || fallbackName;
}

export function buildAgyUsageWindows(groups: readonly AgyRawGroup[]): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const group of groups) {
    const groupWindows: UsageWindow[] = group.buckets.map((bucket) => {
      const kind = normalizeAgyWindowKind(bucket.window);
      const remaining = Number.isFinite(bucket.remaining_fraction)
        ? Math.max(0, Math.min(1, bucket.remaining_fraction))
        : 1;
      const usedPercent = Math.round((1 - remaining) * 100);
      return {
        id: `${group.name}:${bucket.id}`,
        kind,
        label: formatAgyWindowLabel(kind, bucket.name),
        usedPercent,
        resetsAt: bucket.reset_time ?? null,
        model: group.name,
      };
    });
    groupWindows.sort((a, b) => windowDurationRank(a) - windowDurationRank(b));
    windows.push(...groupWindows);
  }
  return windows;
}

export type ClaudeOAuthBucket = {
  utilization: number;
  resets_at?: string | null;
};

export type ClaudeOAuthUsagePayload = {
  five_hour?: ClaudeOAuthBucket | null;
  seven_day?: ClaudeOAuthBucket | null;
  seven_day_sonnet?: ClaudeOAuthBucket | null;
  seven_day_opus?: ClaudeOAuthBucket | null;
};

export function buildClaudeOAuthUsageWindows(payload: ClaudeOAuthUsagePayload): UsageWindow[] {
  const windows: UsageWindow[] = [];
  const pushBucket = (
    id: string,
    kind: string,
    label: string,
    model: string | null,
    bucket: ClaudeOAuthBucket | null | undefined,
  ) => {
    if (!bucket || !Number.isFinite(bucket.utilization)) return;
    windows.push({
      id,
      kind,
      label,
      usedPercent: clampPercent(bucket.utilization),
      resetsAt: bucket.resets_at ?? null,
      model,
    });
  };

  pushBucket("0:five_hour", "five-hour", "Current session", null, payload.five_hour);
  pushBucket("1:seven_day", "weekly", "Weekly", null, payload.seven_day);
  pushBucket("2:seven_day_sonnet", "weekly", "Weekly", "Sonnet", payload.seven_day_sonnet);
  pushBucket("3:seven_day_opus", "weekly", "Weekly", "Opus", payload.seven_day_opus);
  return windows;
}

const SHORT_MONTHS_RU = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatResetTime(resetsAt: string | null, nowMs = Date.now()): string | null {
  if (!resetsAt) return null;
  const targetMs = Date.parse(resetsAt);
  if (!Number.isFinite(targetMs)) return null;

  const targetDate = new Date(targetMs);
  const nowDate = new Date(nowMs);
  const sameDay =
    targetDate.getFullYear() === nowDate.getFullYear() &&
    targetDate.getMonth() === nowDate.getMonth() &&
    targetDate.getDate() === nowDate.getDate();

  const timePart = `${pad2(targetDate.getHours())}:${pad2(targetDate.getMinutes())}`;
  const absolute = sameDay
    ? timePart
    : `${targetDate.getDate()} ${SHORT_MONTHS_RU[targetDate.getMonth()] ?? ""}, ${timePart}`;

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return `сброшен · ${absolute}`;
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  let relative: string;
  if (totalMinutes < 1) {
    relative = "через <1м";
  } else if (totalMinutes < 60) {
    relative = `через ${totalMinutes}м`;
  } else {
    const totalHours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    if (totalHours < 24) {
      relative = remMinutes > 0 ? `через ${totalHours}ч ${remMinutes}м` : `через ${totalHours}ч`;
    } else {
      const days = Math.floor(totalHours / 24);
      const remHours = totalHours % 24;
      relative = remHours > 0 ? `через ${days}д ${remHours}ч` : `через ${days}д`;
    }
  }

  return `${relative} · ${absolute}`;
}

export function formatUpdatedAt(timestampMs: number | null, nowMs = Date.now()): string | null {
  if (timestampMs === null || !Number.isFinite(timestampMs)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return "только что";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}м назад`;
  const date = new Date(timestampMs);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
