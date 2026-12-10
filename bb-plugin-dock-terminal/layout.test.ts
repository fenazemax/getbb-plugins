// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { affectsLayout, findChat, mountLayout, requestLayout } from "./layout";
let cleanups: Array<() => void> = [];
afterEach(() => { cleanups.reverse().forEach((cleanup) => cleanup()); cleanups = []; document.body.replaceChildren(); vi.unstubAllGlobals(); });
const frame = () => new Promise((resolve) => setTimeout(resolve, 30));
it("reserves once in the owning pane, ignores embedded chats and restores styles", async () => {
  document.body.innerHTML = '<div data-split-pane-id="left"><header><span id="anchor"></span></header><main data-thread-window style="padding-bottom: 7px"><div data-thread-window></div></main></div><div data-split-pane-id="right"><main data-thread-window></main></div>';
  const anchor = document.getElementById("anchor")!;
  const chat = document.querySelector<HTMLElement>("main")!;
  vi.spyOn(chat, "getBoundingClientRect").mockReturnValue({ left: 100, right: 700, top: 50, bottom: 650, width: 600, height: 600, x: 100, y: 50, toJSON: () => ({}) });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 1));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  const update = vi.fn();
  expect(findChat(anchor)).toBe(chat);
  const controller = new AbortController();
  cleanups.push(mountLayout({ signal: controller.signal }));
  const release = requestLayout({ anchor, reserved: 280, update });
  cleanups.push(release);
  await frame();
  expect(chat.style.paddingBottom).toBe("287px");
  expect(document.querySelector<HTMLElement>('[data-split-pane-id="right"] main')!.style.paddingBottom).toBe("");
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ left: 100, width: 600, height: 600 }));
  release(); await frame();
  expect(chat.style.paddingBottom).toBe("7px");
});
it("ignores terminal redraws while observing host layout changes", async () => {
  document.body.innerHTML = '<section data-bb-plugin="dock-terminal"><div class="xterm"></div></section><main></main>';
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((items) => records.push(...items));
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  document.querySelector(".xterm")!.appendChild(document.createElement("span"));
  document.querySelector("main")!.className = "resized";
  await Promise.resolve();
  observer.disconnect();
  expect(records.map(affectsLayout)).toEqual([false, true]);
});
