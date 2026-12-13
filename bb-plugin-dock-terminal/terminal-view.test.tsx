// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachClipboardShortcuts, TerminalView } from "./terminal-view";
const mocks = vi.hoisted(() => ({ output: vi.fn(), resize: vi.fn(), input: vi.fn(), opened: vi.fn(), written: vi.fn(), disposed: vi.fn() }));
vi.mock("@get-bb/plugin-sdk/app", () => {
  const sdk = { terminals: mocks };
  return { useSdk: () => sdk, useRpc: vi.fn(), useRealtime: vi.fn() };
});
vi.mock("@xterm/xterm", () => ({ Terminal: class {
  cols = 100; rows = 20; options = { fontFamily: "Consolas, monospace" };
  loadAddon() {} open() { mocks.opened(); } focus() {}
  attachCustomKeyEventHandler() {} hasSelection() { return false; } getSelection() { return ""; } clearSelection() {} paste() {}
  onData() { return { dispose() {} }; } onBinary() { return { dispose() {} }; }
  write(bytes: Uint8Array, callback?: () => void) { mocks.written(bytes); callback?.(); }
  dispose() { mocks.disposed(); }
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
const result = (chunks: Array<{ seq: number; dataBase64: string }> = [], nextSeq = 0) => ({ chunks, nextSeq, truncated: false, status: "exited", exitCode: 0, closeReason: "process-exit" });
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  mocks.resize.mockResolvedValue({}); mocks.output.mockResolvedValue(result());
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("drains a finished PTY until the final empty batch", async () => {
  const chunks = Array.from({ length: 128 }, (_, seq) => ({ seq, dataBase64: btoa("first") }));
  mocks.output.mockResolvedValueOnce(result(chunks, 127)).mockResolvedValueOnce(result([{ seq: 128, dataBase64: btoa("last") }], 128));
  render(<TerminalView id="backlog" />);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(mocks.output).toHaveBeenCalledTimes(3);
  expect(mocks.written).toHaveBeenCalledTimes(2);
  expect(new TextDecoder().decode(mocks.written.mock.calls[0][0])).toBe("first".repeat(128));
  expect(new TextDecoder().decode(mocks.written.mock.calls[1][0])).toBe("last");
  expect(mocks.output.mock.calls[2][0].sinceSeq).toBe(128);
});
it("waits for the initial PTY size before replaying output", async () => {
  let ready!: () => void;
  mocks.resize.mockImplementationOnce(() => new Promise<void>((resolve) => { ready = resolve; }));
  const onSize = vi.fn();
  render(<TerminalView id="sized" onSize={onSize} />);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(onSize).toHaveBeenCalledWith({ cols: 100, rows: 20 });
  expect(mocks.output).not.toHaveBeenCalled();
  await act(async () => ready());
  expect(mocks.output).toHaveBeenCalledTimes(1);
});
it("retries an unchanged resize after a transient failure", async () => {
  mocks.resize.mockRejectedValueOnce(new Error("temporary"));
  render(<TerminalView id="resize" />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(mocks.resize).toHaveBeenCalledTimes(2);
  expect(mocks.resize.mock.calls[0][0]).toEqual(mocks.resize.mock.calls[1][0]);
});
it("allows one view per PTY and transfers ownership when its owner unmounts", async () => {
  const first = render(<TerminalView id="shared" />);
  const second = render(<TerminalView id="shared" />);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(mocks.opened).toHaveBeenCalledTimes(1);
  expect(second.container.textContent).toContain("another view");
  first.unmount();
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(mocks.opened).toHaveBeenCalledTimes(2);
  expect(mocks.disposed).toHaveBeenCalledTimes(1);
});
it("measures a blocked view without issuing competing PTY requests", async () => {
  render(<TerminalView id="occupied" />);
  const onSize = vi.fn();
  render(<TerminalView id="occupied" onSize={onSize} />);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(onSize).toHaveBeenCalledWith({ cols: 100, rows: 20 });
  expect(mocks.resize).toHaveBeenCalledTimes(1);
  expect(mocks.output).toHaveBeenCalledTimes(1);
});

it("handles Windows Ctrl+C/V copy and paste including Russian keyboard layout", async () => {
  let handler!: (event: KeyboardEvent) => boolean;
  let selection = "hello world";
  const paste = vi.fn();
  const clearSelection = vi.fn(() => { selection = ""; });
  const writeText = vi.fn().mockResolvedValue(undefined);
  const readText = vi.fn().mockResolvedValue("pasted text");

  attachClipboardShortcuts(
    {
      attachCustomKeyEventHandler: (fn) => { handler = fn; },
      hasSelection: () => selection.length > 0,
      getSelection: () => selection,
      clearSelection,
      paste,
    },
    { writeText, readText },
  );

  // Ctrl+C with selection copies and does not send SIGINT
  const copyEv = new KeyboardEvent("keydown", { ctrlKey: true, key: "с", code: "KeyC", cancelable: true });
  expect(handler(copyEv)).toBe(false);
  expect(writeText).toHaveBeenCalledWith("hello world");
  expect(clearSelection).toHaveBeenCalledTimes(1);
  expect(copyEv.defaultPrevented).toBe(true);

  // Plain Ctrl+C without selection passes SIGINT through
  const sigintEv = new KeyboardEvent("keydown", { ctrlKey: true, key: "c", code: "KeyC", cancelable: true });
  expect(handler(sigintEv)).toBe(true);

  // Ctrl+V (even on Russian layout) pastes from clipboard
  const pasteEv = new KeyboardEvent("keydown", { ctrlKey: true, key: "м", code: "KeyV", cancelable: true });
  expect(handler(pasteEv)).toBe(false);
  expect(pasteEv.defaultPrevented).toBe(true);
  await Promise.resolve();
  expect(readText).toHaveBeenCalledTimes(1);
  expect(paste).toHaveBeenCalledWith("pasted text");
});
