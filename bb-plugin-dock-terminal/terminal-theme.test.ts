// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { followTerminalTheme } from "./terminal-theme";

const stops: Array<() => void> = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "";
  document.getElementById("bb-app-theme")?.remove();
});
const create = () => {
  const options = { theme: {}, fontFamily: "initial" } as Terminal["options"];
  const resize = vi.fn();
  stops.push(followTerminalTheme({ options } as Terminal, resize));
  return { options, resize };
};
it("resolves all ANSI colors, cursor, selection and font from the app palette", () => {
  const root = document.documentElement;
  root.style.setProperty("--sidebar", "#000000");
  root.style.setProperty("--foreground", "#e6e6e6");
  root.style.setProperty("--muted", "#0f0f0f");
  root.style.setProperty("--terminal-selection-background", "#3a3a3a");
  root.style.setProperty("--font-terminal", "monospace");
  for (let index = 0; index < 16; index++) root.style.setProperty("--ansi-" + index, "#6cb6ff");
  const { options, resize } = create();
  expect(options.theme).toMatchObject({ background: "rgb(0, 0, 0)", foreground: "rgb(230, 230, 230)", cursor: "rgb(230, 230, 230)", cursorAccent: "rgb(0, 0, 0)", selectionBackground: "rgb(58, 58, 58)", selectionInactiveBackground: "rgb(58, 58, 58)" });
  const ansi = Object.entries(options.theme!).filter(([key]) => !["background", "foreground", "cursor", "cursorAccent", "selectionBackground", "selectionInactiveBackground"].includes(key));
  expect(ansi).toHaveLength(16);
  expect(ansi.every(([, value]) => value === "rgb(108, 182, 255)")).toBe(true);
  expect(options.fontFamily).toBe("monospace");
  expect(resize).toHaveBeenCalledOnce();
  expect(document.body.children).toHaveLength(0);
});
it("tracks stylesheet replacements and mode switches, then disconnects", async () => {
  const style = document.createElement("style");
  style.id = "bb-app-theme";
  style.textContent = ":root { --sidebar: #000000; --muted: #0f0f0f; }";
  document.head.appendChild(style);
  const { options, resize } = create();
  expect(options.theme?.background).toBe("rgb(0, 0, 0)");
  expect(options.theme?.selectionBackground).toBe("rgb(15, 15, 15)");
  style.textContent = ":root { --sidebar: #ffffff; --muted: #cccccc; } .dark { --sidebar: #141414; }";
  await Promise.resolve();
  expect(options.theme?.background).toBe("rgb(255, 255, 255)");
  document.documentElement.classList.add("dark");
  await Promise.resolve();
  expect(options.theme?.background).toBe("rgb(20, 20, 20)");
  expect(resize).toHaveBeenCalledOnce();
  stops.pop()!();
  document.documentElement.style.setProperty("--sidebar", "#123456");
  await Promise.resolve();
  expect(options.theme?.background).toBe("rgb(20, 20, 20)");
});
