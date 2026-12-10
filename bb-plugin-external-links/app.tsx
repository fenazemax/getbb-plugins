import { useEffect } from "react";
import { definePluginApp, useRpc, useSettings } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { parseExternalHttpUrl } from "./url-filter";

function ExternalLinksInterceptor() {
  const rpc = useRpc<typeof rpcContract>();
  const settings = useSettings();
  const enabled = settings.values?.enabled !== false;

  useEffect(() => {
    if (!enabled) return;

    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (event.button !== 0) return;
      // Hold Alt to intentionally open in BB's built-in browser.
      if (event.altKey) return;

      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      const externalUrl = parseExternalHttpUrl(rawHref, window.location.origin);
      if (!externalUrl) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      void rpc.call("openUrl", { url: externalUrl }).catch(() => {
        window.open(externalUrl, "_blank", "noopener,noreferrer");
      });
    };

    document.addEventListener("click", handleClick, { capture: true });
    return () => {
      document.removeEventListener("click", handleClick, { capture: true });
    };
  }, [enabled, rpc]);

  return null;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "external-links",
    component: ExternalLinksInterceptor,
  });
});
