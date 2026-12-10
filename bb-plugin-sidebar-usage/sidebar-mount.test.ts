// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { observeSidebarSlot, SIDEBAR_SLOT_ATTR } from "./sidebar-mount";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("observeSidebarSlot", () => {
  it("appends slot inside app-sidebar-body in rail layout and removes it on cleanup", () => {
    document.body.innerHTML = `
      <div data-sidebar="sidebar">
        <div data-testid="app-sidebar-body">
          <div data-sidebar="content">threads</div>
        </div>
        <div data-testid="sidebar-footer-body">
          <div data-sidebar="footer">icons</div>
        </div>
      </div>
    `;

    let mountedHost: HTMLElement | null = null;
    const dispose = observeSidebarSlot((host) => {
      mountedHost = host;
    });

    const body = document.querySelector('[data-testid="app-sidebar-body"]')!;
    expect(mountedHost).not.toBeNull();
    expect(body.lastElementChild).toBe(mountedHost);
    expect(mountedHost!.getAttribute(SIDEBAR_SLOT_ATTR)).toBe("true");

    dispose();
    expect(document.querySelector(`[${SIDEBAR_SLOT_ATTR}]`)).toBeNull();
    expect(mountedHost).toBeNull();
  });

  it("inserts slot right before sidebar footer in top-list layout", () => {
    document.body.innerHTML = `
      <div data-sidebar="sidebar">
        <div data-sidebar="content">threads</div>
        <div data-sidebar="footer">icons</div>
      </div>
    `;

    let mountedHost: HTMLElement | null = null;
    const dispose = observeSidebarSlot((host) => {
      mountedHost = host;
    });

    const footer = document.querySelector('[data-sidebar="footer"]')!;
    expect(mountedHost).not.toBeNull();
    expect(mountedHost!.nextElementSibling).toBe(footer);

    dispose();
    expect(document.querySelector(`[${SIDEBAR_SLOT_ATTR}]`)).toBeNull();
  });
});
