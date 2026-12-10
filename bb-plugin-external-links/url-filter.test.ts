import { describe, expect, it } from "vitest";
import { parseExternalHttpUrl, validateExternalHttpUrl } from "./url-filter";

const ORIGIN = "http://127.0.0.1:38886";

describe("parseExternalHttpUrl", () => {
  it("accepts external http and https links", () => {
    expect(parseExternalHttpUrl("https://github.com/org/repo?a=1&b=2#top", ORIGIN)).toBe(
      "https://github.com/org/repo?a=1&b=2#top",
    );
    expect(parseExternalHttpUrl("http://example.com/docs", ORIGIN)).toBe(
      "http://example.com/docs",
    );
  });

  it("ignores same-origin BB routes, hashes, and non-http schemes", () => {
    expect(parseExternalHttpUrl("/threads/thr_123", ORIGIN)).toBeNull();
    expect(parseExternalHttpUrl(`${ORIGIN}/settings`, ORIGIN)).toBeNull();
    expect(parseExternalHttpUrl("#section", ORIGIN)).toBeNull();
    expect(parseExternalHttpUrl("file:///C:/Users/maxim/notes.md", ORIGIN)).toBeNull();
    expect(parseExternalHttpUrl("mailto:test@example.com", ORIGIN)).toBeNull();
    expect(parseExternalHttpUrl("javascript:alert(1)", ORIGIN)).toBeNull();
  });
});

describe("validateExternalHttpUrl", () => {
  it("allows http and https URLs", () => {
    expect(validateExternalHttpUrl("https://getbb.app/docs")).toBe("https://getbb.app/docs");
  });

  it("rejects non-http protocols and invalid URLs", () => {
    expect(() => validateExternalHttpUrl("file:///etc/passwd")).toThrow();
    expect(() => validateExternalHttpUrl("javascript:void(0)")).toThrow();
    expect(() => validateExternalHttpUrl("not a url")).toThrow();
  });
});
