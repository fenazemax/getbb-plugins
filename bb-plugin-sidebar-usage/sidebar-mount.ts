export const SIDEBAR_SLOT_ATTR = "data-bb-sidebar-usage-slot";

function findMountTarget(doc: Document): { parent: HTMLElement; before: ChildNode | null } | null {
  const railBody = doc.querySelector<HTMLElement>('[data-testid="app-sidebar-body"]');
  if (railBody) {
    return { parent: railBody, before: null };
  }

  const footer = doc.querySelector<HTMLElement>('[data-sidebar="footer"]');
  if (footer?.parentElement) {
    const insideRailFooter = footer.closest('[data-testid="sidebar-footer-body"]');
    if (!insideRailFooter) {
      return { parent: footer.parentElement, before: footer };
    }
  }

  const sidebar = doc.querySelector<HTMLElement>('[data-sidebar="sidebar"]');
  if (sidebar) {
    const directFooter = Array.from(sidebar.children).find(
      (child) => child instanceof HTMLElement && child.getAttribute("data-sidebar") === "footer",
    );
    return { parent: sidebar, before: directFooter ?? null };
  }

  return null;
}

function isOwnNode(node: Node | null): boolean {
  if (!node) return false;
  const el = node instanceof Element ? node : node.parentElement;
  return Boolean(
    el?.closest(`[${SIDEBAR_SLOT_ATTR}]`) || el?.closest('[data-bb-plugin="sidebar-usage-popover"]'),
  );
}

export function observeSidebarSlot(
  onHostChange: (host: HTMLElement | null) => void,
  doc: Document = document,
): () => void {
  let slotEl: HTMLElement | null = null;
  let frame = 0;
  let disposed = false;

  const ensureMounted = () => {
    frame = 0;
    if (disposed) return;

    const target = findMountTarget(doc);
    if (!target) {
      if (slotEl) {
        slotEl.remove();
        slotEl = null;
        onHostChange(null);
      }
      return;
    }

    if (!slotEl) {
      slotEl = doc.createElement("div");
      slotEl.setAttribute(SIDEBAR_SLOT_ATTR, "true");
      slotEl.setAttribute("data-bb-plugin", "sidebar-usage");
      slotEl.className = "sbu-slot-host";
    }

    const expectedNext = target.before;
    const alreadyPositioned =
      slotEl.parentElement === target.parent &&
      (expectedNext ? slotEl.nextSibling === expectedNext : slotEl.nextSibling === null);

    if (!alreadyPositioned) {
      if (expectedNext && expectedNext.parentNode === target.parent) {
        target.parent.insertBefore(slotEl, expectedNext);
      } else {
        target.parent.appendChild(slotEl);
      }
      onHostChange(slotEl);
    }
  };

  const schedule = () => {
    if (!frame && !disposed) {
      frame = requestAnimationFrame(ensureMounted);
    }
  };

  const observer = new MutationObserver((records) => {
    const relevant = records.some((record) => {
      if (isOwnNode(record.target)) return false;
      const changed = [...record.addedNodes, ...record.removedNodes];
      if (changed.length === 0) return true;
      return changed.some((node) => !isOwnNode(node));
    });
    if (relevant) schedule();
  });

  if (doc.body) {
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  ensureMounted();

  return () => {
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    observer.disconnect();
    if (slotEl) {
      slotEl.remove();
      slotEl = null;
    }
    onHostChange(null);
  };
}
