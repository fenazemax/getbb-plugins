import { describe, expect, it } from "vitest";
import { buildAddedFilePatch, extractFilePatch, normalizeRelativePath, parsePorcelainZ, resolveWithinRoot } from "./server";

describe("server git & path helpers", () => {
  it("rejects path traversal and normalizes slashes", () => {
    expect(normalizeRelativePath("src\\app.tsx")).toBe("src/app.tsx");
    expect(normalizeRelativePath("/src/app.tsx/")).toBe("src/app.tsx");
    expect(() => normalizeRelativePath("../secret.txt")).toThrow();
    expect(() => normalizeRelativePath("a/../../b")).toThrow();
    expect(() => resolveWithinRoot("/workspace", "../outside")).toThrow();
  });

  it("parses git status --porcelain=v1 -z output", () => {
    const raw = [
      "M  src/staged.ts",
      " M src/unstaged.ts",
      "MM src/both.ts",
      "?? new-file.md",
      "R  src/new-name.ts",
      "src/old-name.ts",
      "",
    ].join("\0");
    const parsed = parsePorcelainZ(raw);
    expect(parsed.staged).toEqual({
      "src/staged.ts": "M",
      "src/both.ts": "M",
      "src/new-name.ts": "R",
    });
    expect(parsed.unstaged).toEqual({
      "src/unstaged.ts": "M",
      "src/both.ts": "M",
    });
    expect(parsed.untracked).toEqual(["new-file.md"]);
  });

  it("extracts a single file patch from a multi-file diff", () => {
    const full = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "diff --git a/b.ts b/b.ts",
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1 +1 @@",
      "-foo",
      "+bar",
    ].join("\n");
    const extracted = extractFilePatch(full, "b.ts");
    expect(extracted).toContain("diff --git a/b.ts b/b.ts");
    expect(extracted).not.toContain("diff --git a/a.ts b/a.ts");
  });

  it("builds a unified patch for untracked files", () => {
    const patch = buildAddedFilePatch("hello.txt", "line1\nline2\n");
    expect(patch).toContain("+++ b/hello.txt");
    expect(patch).toContain("@@ -0,0 +1,2 @@");
    expect(patch).toContain("+line1\n+line2");
  });
});
