import type { ITheme, Terminal } from "@xterm/xterm";

const ansiKeys = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;

export const followTerminalTheme = (terminal: Terminal, resize: () => void) => {
  const root = document.documentElement;
  const update = () => {
    const styles = getComputedStyle(root);
    const probe = document.createElement("span");
    probe.hidden = true;
    document.body.appendChild(probe);
    const read = (token: string) => {
      const value = styles.getPropertyValue(token).trim();
      if (!value) return;
      probe.style.color = "";
      probe.style.color = value;
      if (!probe.style.color) return;
      return getComputedStyle(probe).color;
    };
    try {
      const background = read("--sidebar");
      const foreground = read("--foreground");
      const selection = read("--terminal-selection-background") ?? read("--muted");
      const theme: ITheme = { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: selection, selectionInactiveBackground: selection };
      ansiKeys.forEach((key, index) => { theme[key] = read("--ansi-" + index); });
      terminal.options.theme = theme;
      const font = styles.getPropertyValue("--font-terminal").trim() || styles.getPropertyValue("--font-mono").trim() || "Consolas, monospace";
      if (terminal.options.fontFamily !== font) {
        terminal.options.fontFamily = font;
        resize();
      }
    } finally { probe.remove(); }
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
  observer.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["href", "media", "disabled"] });
  update();
  return () => observer.disconnect();
};
