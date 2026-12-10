export type Rect = { left: number; bottom: number; width: number; height: number };
type Request = { anchor: HTMLElement; reserved: number; update: (rect: Rect | null) => void };
const requests = new Map<object, Request>();
const changes = new EventTarget();
export const requestLayout = (request: Request) => {
  const key = {};
  requests.set(key, request);
  changes.dispatchEvent(new Event("change"));
  return () => { requests.delete(key); changes.dispatchEvent(new Event("change")); };
};
export const findChat = (anchor: HTMLElement): HTMLElement | null => {
  const pane = anchor.closest("[data-split-pane-id]");
  let parent = anchor.parentElement;
  while (parent && parent !== document.body) {
    const candidates = parent.querySelectorAll<HTMLElement>("[data-thread-window]");
    for (const candidate of candidates) {
      if (candidate.closest("[data-split-pane-id]") !== pane || candidate.parentElement?.closest("[data-thread-window]")) continue;
      if (candidate.getBoundingClientRect().height > 0) return candidate;
    }
    if (parent === pane) break;
    parent = parent.parentElement;
  }
  return null;
};
export const mountLayout = ({ signal }: { signal: AbortSignal }) => {
  const originals = new Map<HTMLElement, { value: string; priority: string; computed: number }>();
  let frame = 0;
  const restore = (element: HTMLElement) => {
    const original = originals.get(element);
    if (!original) return;
    if (original.value) element.style.setProperty("padding-bottom", original.value, original.priority);
    else element.style.removeProperty("padding-bottom");
    originals.delete(element);
  };
  const measure = () => {
    frame = 0;
    const used = new Set<HTMLElement>();
    requests.forEach((request) => {
      const chat = request.anchor.isConnected ? findChat(request.anchor) : null;
      if (!chat || chat.closest('[aria-hidden="true"], [inert]')) { request.update(null); return; }
      used.add(chat);
      if (!originals.has(chat)) originals.set(chat, {
        value: chat.style.getPropertyValue("padding-bottom"), priority: chat.style.getPropertyPriority("padding-bottom"),
        computed: Number.parseFloat(getComputedStyle(chat).paddingBottom) || 0,
      });
      const rect = chat.getBoundingClientRect();
      const reserve = Math.min(request.reserved, Math.max(0, rect.height - 100));
      const padding = String(originals.get(chat)!.computed + reserve) + "px";
      if (chat.style.paddingBottom !== padding) chat.style.paddingBottom = padding;
      request.update({ left: rect.left, bottom: window.innerHeight - rect.bottom, width: rect.width, height: rect.height });
    });
    [...originals.keys()].filter((element) => !used.has(element)).forEach(restore);
  };
  const schedule = () => { if (!frame && !signal.aborted) frame = requestAnimationFrame(measure); };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "data-focused", "data-maximized"] });
  const resize = new ResizeObserver(schedule);
  resize.observe(document.body);
  changes.addEventListener("change", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", schedule, true);
  schedule();
  return () => {
    cancelAnimationFrame(frame); observer.disconnect(); resize.disconnect();
    changes.removeEventListener("change", schedule);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    [...originals.keys()].forEach(restore);
    requests.forEach((request) => request.update(null));
  };
};
