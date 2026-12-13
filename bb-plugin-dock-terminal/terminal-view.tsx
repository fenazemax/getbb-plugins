import { useEffect, useRef, useState } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { message, useTerminalLease } from "./model";
import type { Grid } from "./model";
import { attachInput } from "./input";
import "@xterm/xterm/css/xterm.css";
import { followTerminalTheme } from "./terminal-theme";

const decode = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
export const combineOutput = (chunks: Array<{ dataBase64: string }>) => {
  const decoded = chunks.map((chunk) => decode(chunk.dataBase64));
  const bytes = new Uint8Array(decoded.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  decoded.forEach((chunk) => { bytes.set(chunk, offset); offset += chunk.length; });
  return bytes;
};
export const attachClipboardShortcuts = (
  terminal: Pick<Terminal, "attachCustomKeyEventHandler" | "hasSelection" | "getSelection" | "clearSelection" | "paste">,
  clipboard: Pick<Clipboard, "readText" | "writeText"> | undefined = globalThis.navigator?.clipboard,
) => {
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown") return true;
    if (!event.ctrlKey || event.altKey || event.metaKey) return true;
    const key = event.key.toLowerCase();
    const isCopy = event.code === "KeyC" || key === "c";
    const isPaste = event.code === "KeyV" || key === "v";

    if (isCopy) {
      if (terminal.hasSelection()) {
        const text = terminal.getSelection();
        if (text && clipboard?.writeText) {
          void clipboard.writeText(text).catch(() => {});
        }
        terminal.clearSelection();
        event.preventDefault();
        return false;
      }
      return !event.shiftKey;
    }

    if (isPaste) {
      if (clipboard?.readText) {
        event.preventDefault();
        void clipboard.readText().then((text) => {
          if (text) terminal.paste(text);
        }).catch(() => {});
      }
      return false;
    }

    return true;
  });
};

export const TerminalView = ({ id, onSize, owner }: { id: string; onSize?: (size: Grid) => void; owner?: symbol }) => {
  const sdk = useSdk();
  const owned = useTerminalLease(id, owner);
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState(id ? "Connecting…" : "");
  useEffect(() => {
    const element = container.current;
    if (!element || (!owned && !onSize)) return;
    const controller = new AbortController();
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: "Consolas, monospace", scrollback: 5000 });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    attachClipboardShortcuts(terminal);
    let timer: ReturnType<typeof setTimeout>;
    let resizeTimer: ReturnType<typeof setTimeout>;
    let cursor: number | undefined;
    let resizeQueue: Promise<unknown> = Promise.resolve();
    let previousSize = "";
    let started = false;
    let polling = false;
    let wakePending = false;
    let finished = false;
    let burstUntil = 0;
    let activeUntil = Date.now() + 1000;
    const report = (cause: unknown) => { if (!controller.signal.aborted) setStatus(message(cause)); };
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (!controller.signal.aborted && !finished) timer = setTimeout(poll, delay);
    };
    const wake = () => {
      const now = Date.now();
      burstUntil = now + 80;
      activeUntil = now + 1000;
      if (!started || finished) return;
      if (polling) wakePending = true; else schedule(0);
    };
    const poll = async () => {
      if (polling || controller.signal.aborted || finished) return;
      polling = true;
      let delay = 64;
      try {
        const result = await sdk.terminals.output({ terminalId: id, sinceSeq: cursor, tailBytes: cursor === undefined ? 262144 : undefined, limitChunks: 128, signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.truncated && cursor !== undefined) terminal.write("\r\n[Earlier output is no longer available]\r\n");
        if (result.chunks.length) {
          await new Promise<void>((resolve) => terminal.write(combineOutput(result.chunks), resolve));
          const now = Date.now();
          burstUntil = Math.max(burstUntil, now + 40);
          activeUntil = now + 300;
        }
        if (controller.signal.aborted) return;
        cursor = result.nextSeq;
        finished = !result.chunks.length && (result.status === "exited" || result.status === "disconnected");
        setStatus(result.status === "running" ? "" : result.status + (result.exitCode === null ? "" : " (" + result.exitCode + ")"));
        const now = Date.now();
        delay = result.chunks.length === 128 ? 0 : now < burstUntil ? 4 : now < activeUntil ? 16 : 64;
      } catch (cause) {
        if (controller.signal.aborted) return;
        report(cause); delay = 1000;
      } finally {
        polling = false;
        schedule(wakePending ? 0 : delay);
        wakePending = false;
      }
    };
    const resize = () => {
      clearTimeout(resizeTimer);
      resizeQueue = resizeQueue.then(async () => {
        if (controller.signal.aborted || element.clientWidth < 10 || element.clientHeight < 10) return;
        fit.fit();
        const grid = { cols: terminal.cols, rows: terminal.rows };
        onSize?.(grid);
        if (!id || !owned) return;
        const size = grid.cols + ":" + grid.rows;
        if (size !== previousSize) {
          await sdk.terminals.resize({ terminalId: id, ...grid });
          previousSize = size;
        }
        if (!started) { started = true; void poll(); }
      }).catch((cause) => { report(cause); if (!controller.signal.aborted) resizeTimer = setTimeout(resize, 750); });
    };
    const observeResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 32); };
    const channel = id && owned ? attachInput(id, sdk.terminals, { error: report, activity: wake }) : null;
    const input = terminal.onData((data) => channel?.send(new TextEncoder().encode(data)));
    const binary = terminal.onBinary((data) => channel?.send(Uint8Array.from(data, (character) => character.charCodeAt(0))));
    const observer = new ResizeObserver(observeResize);
    observer.observe(element);
    const stopTheme = followTerminalTheme(terminal, resize);
    resize(); if (owned) terminal.focus();
    return () => {
      controller.abort(); clearTimeout(timer); clearTimeout(resizeTimer);
      stopTheme(); observer.disconnect(); input.dispose(); binary.dispose(); channel?.dispose(); terminal.dispose();
    };
  }, [sdk, id, owned, onSize]);
  return <div className="dt-terminal"><div ref={container} className="dt-screen" />{(!owned || status) && <div role="status" className="dt-status">{owned ? status : "This session is open in another view. Choose another session or press +."}</div>}</div>;
};
