import { useEffect, useRef, useState } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { message, useTerminalLease } from "./model";
import "@xterm/xterm/css/xterm.css";
import { followTerminalTheme } from "./terminal-theme";

const encode = (text: string) => {
  let binary = "";
  new TextEncoder().encode(text).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};
const decode = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
export const TerminalView = ({ id }: { id: string }) => {
  const sdk = useSdk();
  const owned = useTerminalLease(id);
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Connecting…");
  useEffect(() => {
    const element = container.current;
    if (!element || !owned) return;
    const controller = new AbortController();
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: "Consolas, monospace", scrollback: 5000 });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    let timer: ReturnType<typeof setTimeout>;
    let resizeTimer: ReturnType<typeof setTimeout>;
    let cursor: number | undefined;
    let inputQueue: Promise<unknown> = Promise.resolve();
    let resizeQueue: Promise<unknown> = Promise.resolve();
    let previousSize = "";
    const report = (cause: unknown) => { if (!controller.signal.aborted) setStatus(message(cause)); };
    const resize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeQueue = resizeQueue.then(async () => {
          if (controller.signal.aborted || element.clientWidth < 10 || element.clientHeight < 10) return;
          fit.fit();
          const size = terminal.cols + ":" + terminal.rows;
          if (size === previousSize) return;
          await sdk.terminals.resize({ terminalId: id, cols: terminal.cols, rows: terminal.rows });
          previousSize = size;
        }).catch((cause) => { report(cause); if (!controller.signal.aborted) resizeTimer = setTimeout(resize, 750); });
      }, 60);
    };
    const send = (dataBase64: string) => {
      inputQueue = inputQueue.then(() => {
        if (!controller.signal.aborted) return sdk.terminals.input({ terminalId: id, dataBase64 });
      }).catch(report);
    };
    const input = terminal.onData((data) => send(encode(data)));
    const binary = terminal.onBinary((data) => send(btoa(data)));
    const poll = async () => {
      try {
        const result = await sdk.terminals.output({ terminalId: id, sinceSeq: cursor, tailBytes: cursor === undefined ? 262144 : undefined, limitChunks: 128, signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.truncated && cursor !== undefined) terminal.write("\r\n[Earlier output is no longer available]\r\n");
        for (const chunk of result.chunks) {
          if (controller.signal.aborted) return;
          await new Promise<void>((resolve) => terminal.write(decode(chunk.dataBase64), resolve));
        }
        cursor = result.nextSeq;
        setStatus(result.status === "running" ? "" : result.status + (result.exitCode === null ? "" : " (" + result.exitCode + ")"));
        if (result.chunks.length || (result.status !== "exited" && result.status !== "disconnected")) timer = setTimeout(poll, result.chunks.length ? 80 : 250);
      } catch (cause) {
        if (controller.signal.aborted) return;
        report(cause); timer = setTimeout(poll, 1500);
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const stopTheme = followTerminalTheme(terminal, resize);
    resize(); terminal.focus(); void poll();
    return () => {
      controller.abort(); clearTimeout(timer); clearTimeout(resizeTimer);
      stopTheme(); observer.disconnect(); input.dispose(); binary.dispose(); terminal.dispose();
    };
  }, [sdk, id, owned]);
  return <div className="dt-terminal"><div ref={container} className="dt-screen" />{(!owned || status) && <div role="status" className="dt-status">{owned ? status : "This session is open in another view. Choose another session or press +."}</div>}</div>;
};
