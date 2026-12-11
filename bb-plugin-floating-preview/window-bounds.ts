export type WindowBounds = { left: number; top: number; width: number; height: number };
export type Viewport = { width: number; height: number };

const MIN_WIDTH = 420;
const MIN_HEIGHT = 320;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function fitWindow(bounds: WindowBounds, viewport: Viewport): WindowBounds {
  const width = clamp(bounds.width, Math.min(MIN_WIDTH, viewport.width), viewport.width);
  const height = clamp(bounds.height, Math.min(MIN_HEIGHT, viewport.height), viewport.height);
  return {
    left: clamp(bounds.left, 0, Math.max(0, viewport.width - width)),
    top: clamp(bounds.top, 0, Math.max(0, viewport.height - height)),
    width,
    height,
  };
}

export function adjustWindow(
  bounds: WindowBounds,
  kind: "move" | "resize",
  dx: number,
  dy: number,
  viewport: Viewport,
): WindowBounds {
  if (kind === "move") {
    return fitWindow({ ...bounds, left: bounds.left + dx, top: bounds.top + dy }, viewport);
  }
  const availableWidth = viewport.width - bounds.left;
  const availableHeight = viewport.height - bounds.top;
  return fitWindow(
    {
      ...bounds,
      width: clamp(bounds.width + dx, Math.min(MIN_WIDTH, availableWidth), availableWidth),
      height: clamp(bounds.height + dy, Math.min(MIN_HEIGHT, availableHeight), availableHeight),
    },
    viewport,
  );
}

export type MarkdownHeading = {
  level: number;
  text: string;
  index: number;
};

export function parseMarkdownHeadings(markdown: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const text = match[2]!
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_~]/g, "")
      .trim();
    if (!text) continue;
    headings.push({
      level: match[1]!.length,
      text,
      index: headings.length,
    });
  }
  return headings;
}

export function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function detectDocKindFromPath(filePath: string): "pdf" | "markdown" | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".mdx")) return "markdown";
  return null;
}
