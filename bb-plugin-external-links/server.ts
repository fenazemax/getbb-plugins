import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { validateExternalHttpUrl } from "./url-filter";

const execFileAsync = promisify(execFile);

export const rpcContract = defineRpcContract({
  openUrl: {
    input: z.object({ url: z.string().min(1) }),
    output: z.object({ opened: z.boolean() }),
  },
});

async function openInSystemBrowser(url: string): Promise<void> {
  if (process.platform === "win32") {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Start-Process -FilePath $args[0]", url],
      { windowsHide: true, timeout: 10_000 },
    );
    return;
  }
  if (process.platform === "darwin") {
    await execFileAsync("open", [url], { timeout: 10_000 });
    return;
  }
  await execFileAsync("xdg-open", [url], { timeout: 10_000 });
}

export default async function externalLinksPlugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Open external links in system browser",
      description:
        "Intercept clicks on external http(s) links and open them in the OS default browser. Hold Alt while clicking to use BB's built-in browser.",
      default: true,
    },
  });

  bb.rpc.register(rpcContract, {
    openUrl: async ({ url }) => {
      const config = await settings.get();
      if (!config.enabled) {
        return { opened: false };
      }
      const safeUrl = validateExternalHttpUrl(url);
      await openInSystemBrowser(safeUrl);
      return { opened: true };
    },
  });
}
