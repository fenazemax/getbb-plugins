import { describe, expect, it } from "vitest";
import { buildCompactTree, buildWorkspaceTree, collectFolderPaths, statusBadge } from "./tree";

describe("buildCompactTree", () => {
  it("collapses single-child folder chains and counts nested files", () => {
    const tree = buildCompactTree([
      { path: "next-16-5-157216.md", data: 1 },
      { path: "docs/agent/architecture.md", data: 2 },
      { path: "docs/agent/testing-and-git.md", data: 3 },
      { path: "src/shared/api/new-car/dto.ts", data: 4 },
      { path: "src/shared/lib/lead/a.ts", data: 5 },
      { path: "src/shared/lib/seo/robots.ts", data: 6 },
    ]);

    expect(tree.map((n) => n.name)).toEqual(["docs/agent", "src/shared", "next-16-5-157216.md"]);
    const docs = tree[0];
    expect(docs.kind).toBe("folder");
    if (docs.kind === "folder") {
      expect(docs.fileCount).toBe(2);
      expect(docs.children.map((c) => c.name)).toEqual(["architecture.md", "testing-and-git.md"]);
    }

    const srcShared = tree[1];
    expect(srcShared.kind).toBe("folder");
    if (srcShared.kind === "folder") {
      expect(srcShared.fileCount).toBe(3);
      expect(srcShared.children.map((c) => c.name)).toEqual(["api/new-car", "lib"]);
    }
  });

  it("collects all collapsed folder paths", () => {
    const tree = buildCompactTree([
      { path: "a/b/c.ts", data: 1 },
      { path: "a/d.ts", data: 2 },
    ]);
    expect(collectFolderPaths(tree)).toEqual(["a", "a/b"]);
  });

  it("filters workspace entries by query while keeping matching files", () => {
    const tree = buildWorkspaceTree(
      [
        { path: "src", kind: "directory" },
        { path: "src/empty", kind: "directory" },
        { path: "src/app.tsx", kind: "file" },
        { path: "README.md", kind: "file" },
      ],
      "app",
    );
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe("src");
  });

  it("maps git statuses to compact badges", () => {
    expect(statusBadge({ changeKind: "added", origin: "untracked" }).letter).toBe("U");
    expect(statusBadge({ changeKind: "modified", origin: "tracked" }).letter).toBe("M");
    expect(statusBadge({ changeKind: "deleted", origin: "tracked" }).letter).toBe("D");
    expect(statusBadge({ changeKind: "renamed", origin: "tracked" }).letter).toBe("R");
  });
});
