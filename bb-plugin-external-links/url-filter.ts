export function parseExternalHttpUrl(
  rawHref: string | null | undefined,
  currentOrigin: string,
): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, currentOrigin);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.origin === currentOrigin) {
    return null;
  }

  return parsed.href;
}

export function validateExternalHttpUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are allowed.");
  }
  return parsed.href;
}
