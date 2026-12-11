import { describe, expect, it } from "vitest";
import {
  adjustWindow,
  basenameOf,
  detectDocKindFromPath,
  fitWindow,
  parseMarkdownHeadings,
} from "./window-bounds";

describe("window-bounds", () => {
  it("clamps window inside viewport", () => {
    const fitted = fitWindow(
      { left: 1500, top: -40, width: 900, height: 700 },
      { width: 1280, height: 800 },
    );
    expect(fitted).toEqual({ left: 380, top: 0, width: 900, height: 700 });
  });

  it("resizes window without exceeding viewport right/bottom", () => {
    const resized = adjustWindow(
      { left: 400, top: 100, width: 500, height: 400 },
      "resize",
      800,
      900,
      { width: 1000, height: 700 },
    );
    expect(resized).toEqual({ left: 400, top: 100, width: 600, height: 600 });
  });

  it("parses markdown headings while ignoring fenced code blocks", () => {
    const md = [
      "# Title",
      "Some text",
      "```go",
      "# Not a heading",
      "```",
      "## Section **One**",
      "### Sub `code` [link](https://example.com)",
    ].join("\n");
    expect(parseMarkdownHeadings(md)).toEqual([
      { level: 1, text: "Title", index: 0 },
      { level: 2, text: "Section One", index: 1 },
      { level: 3, text: "Sub code link", index: 2 },
    ]);
  });

  it("extracts basename and detects doc kind", () => {
    expect(basenameOf("C:\\Users\\maxim\\Desktop\\go-book.pdf")).toBe("go-book.pdf");
    expect(basenameOf("docs/guide.md")).toBe("guide.md");
    expect(detectDocKindFromPath("book.PDF")).toBe("pdf");
    expect(detectDocKindFromPath("notes.mdx")).toBe("markdown");
    expect(detectDocKindFromPath("image.png")).toBeNull();
  });
});
