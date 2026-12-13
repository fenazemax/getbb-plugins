import { describe, expect, it } from "vitest";
import {
  buildAgyUsageWindows,
  buildClaudeOAuthUsageWindows,
  findSecondaryWarning,
  formatResetTime,
  formatShortProviderName,
  formatUpdatedAt,
  isResourceVisible,
  pickPrimaryWindow,
  usageTone,
  type UsageResource,
  type UsageWindow,
} from "./usage-model";

const opencodeWindows: UsageWindow[] = [
  {
    id: "0:5 hour",
    kind: "five-hour",
    label: "5 hour",
    usedPercent: 0,
    resetsAt: "2026-12-10T17:47:06.514Z",
    model: null,
  },
  {
    id: "1:Weekly",
    kind: "weekly",
    label: "Weekly",
    usedPercent: 0,
    resetsAt: "2026-12-14T00:00:00.000Z",
    model: null,
  },
  {
    id: "2:Monthly",
    kind: "custom",
    label: "Monthly",
    usedPercent: 98,
    resetsAt: "2026-12-12T11:15:47.000Z",
    model: null,
  },
];

describe("pickPrimaryWindow", () => {
  it("picks the window with the highest usedPercent regardless of duration", () => {
    const reversed = [...opencodeWindows].reverse();
    expect(pickPrimaryWindow(reversed)?.id).toBe("2:Monthly");
    expect(pickPrimaryWindow(opencodeWindows)?.id).toBe("2:Monthly");
  });

  it("prefers shorter window as tie-breaker when percentages are equal", () => {
    const equalPercent: UsageWindow[] = [
      { id: "wk", kind: "weekly", label: "Weekly", usedPercent: 0, resetsAt: null, model: null },
      { id: "5h", kind: "five-hour", label: "5 hour", usedPercent: 0, resetsAt: null, model: null },
    ];
    expect(pickPrimaryWindow(equalPercent)?.id).toBe("5h");
  });

  it("returns the single window when provider exposes only one", () => {
    const monthlyOnly = [opencodeWindows[2]!];
    expect(pickPrimaryWindow(monthlyOnly)?.id).toBe("2:Monthly");
  });

  it("returns null for empty list", () => {
    expect(pickPrimaryWindow([])).toBeNull();
  });

  it("picks the most loaded window across all groups and durations", () => {
    const windows = buildAgyUsageWindows([
      {
        name: "Claude and GPT models",
        buckets: [
          { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1 },
          { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1 },
        ],
      },
      {
        name: "Gemini Models",
        buckets: [
          {
            id: "gemini-weekly",
            name: "Weekly Limit Remaining",
            window: "weekly",
            remaining_fraction: 0.32,
            reset_time: "2026-12-13T08:27:24Z",
          },
          {
            id: "gemini-5h",
            name: "Five Hour Limit Remaining",
            window: "5h",
            remaining_fraction: 0.72,
            reset_time: "2026-12-10T17:16:14Z",
          },
        ],
      },
    ]);

    expect(windows).toHaveLength(4);
    expect(windows[0]!.label).toBe("5 hour");
    expect(windows[0]!.model).toBe("Claude and GPT models");
    const primary = pickPrimaryWindow(windows);
    expect(primary?.id).toBe("Gemini Models:gemini-weekly");
    expect(primary?.usedPercent).toBe(68);
  });
});

describe("findSecondaryWarning", () => {
  it("detects secondary warning when another window crosses threshold", () => {
    const windows: UsageWindow[] = [
      { id: "5h", kind: "five-hour", label: "5h", usedPercent: 95, resetsAt: null, model: null },
      { id: "mo", kind: "custom", label: "Monthly", usedPercent: 92, resetsAt: null, model: null },
    ];
    const primary = pickPrimaryWindow(windows);
    expect(primary?.id).toBe("5h");
    const warning = findSecondaryWarning(windows, primary?.id ?? null, 85);
    expect(warning).not.toBeNull();
    expect(warning?.window.id).toBe("mo");
    expect(warning?.tone).toBe("critical");
  });

  it("returns warning tone between threshold and 89%", () => {
    const windows: UsageWindow[] = [
      { id: "5h", kind: "five-hour", label: "5h", usedPercent: 10, resetsAt: null, model: null },
      { id: "wk", kind: "weekly", label: "Weekly", usedPercent: 86, resetsAt: null, model: null },
    ];
    const warning = findSecondaryWarning(windows, "5h", 85);
    expect(warning?.tone).toBe("warning");
    expect(warning?.window.id).toBe("wk");
  });

  it("ignores primary window even if it is 100%", () => {
    const windows: UsageWindow[] = [
      { id: "5h", kind: "five-hour", label: "5h", usedPercent: 100, resetsAt: null, model: null },
      { id: "wk", kind: "weekly", label: "Weekly", usedPercent: 16, resetsAt: null, model: null },
    ];
    expect(findSecondaryWarning(windows, "5h", 85)).toBeNull();
  });
});

describe("isResourceVisible", () => {
  const base: UsageResource = {
    key: "p:r",
    pluginId: "p",
    resourceId: "r",
    providerId: "codex",
    label: "Codex",
    scopeLabel: null,
    status: "ok",
    planLabel: "Plus",
    accountEmail: null,
    message: null,
    observedAt: null,
    windows: opencodeWindows,
  };

  it("hides not_installed and signed_out", () => {
    expect(isResourceVisible({ ...base, status: "not_installed", windows: [] })).toBe(false);
    expect(isResourceVisible({ ...base, status: "signed_out", windows: [] })).toBe(false);
  });

  it("shows ok and error resources", () => {
    expect(isResourceVisible(base)).toBe(true);
    expect(
      isResourceVisible({
        ...base,
        status: "error",
        message: "Failed to read usage",
        windows: [],
      }),
    ).toBe(true);
  });
});

describe("formatting helpers", () => {
  it("formats short provider names cleanly", () => {
    expect(formatShortProviderName("opencode", "acp-opencode")).toBe("OpenCode");
    expect(formatShortProviderName("Claude Code", "claude-code")).toBe("Claude");
    expect(formatShortProviderName("Codex", "codex")).toBe("Codex");
  });

  it("formats dual reset times for same day, multi-day, and past", () => {
    const now = new Date(2026, 11, 10, 12, 0, 0).getTime();
    const inTwoHours = new Date(2026, 11, 10, 14, 15, 0).toISOString();
    expect(formatResetTime(inTwoHours, now)).toBe("через 2ч 15м · 14:15");

    const inDays = new Date(2026, 11, 12, 15, 30, 0).toISOString();
    expect(formatResetTime(inDays, now)).toBe("через 2д 3ч · 12 дек, 15:30");

    const past = new Date(2026, 11, 10, 11, 0, 0).toISOString();
    expect(formatResetTime(past, now)).toBe("сброшен · 11:00");
  });

  it("maps usage tones and updated timestamps", () => {
    expect(usageTone(20)).toBe("normal");
    expect(usageTone(75)).toBe("warning");
    expect(usageTone(90)).toBe("critical");
    expect(formatUpdatedAt(10_000, 20_000)).toBe("только что");
    expect(formatUpdatedAt(10_000, 190_000)).toBe("3м назад");
  });

  it("parses Claude OAuth usage payload into five-hour and weekly windows", () => {
    const windows = buildClaudeOAuthUsageWindows({
      five_hour: { utilization: 17.0, resets_at: "2026-12-10T17:20:00Z" },
      seven_day: { utilization: 12.0, resets_at: "2026-12-17T03:00:00Z" },
      seven_day_sonnet: null,
      seven_day_opus: null,
    });
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({ kind: "five-hour", usedPercent: 17 });
    expect(windows[1]).toMatchObject({ kind: "weekly", usedPercent: 12 });
    expect(pickPrimaryWindow(windows)?.usedPercent).toBe(17);
  });
});
