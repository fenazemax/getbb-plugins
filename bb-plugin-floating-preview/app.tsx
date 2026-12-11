import { definePluginApp, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { FloatingReaderOverlay } from "./floating-reader";
import { openBbOpenerTab, toggleReaderWindow } from "./reader-store";
import { detectDocKindFromPath } from "./window-bounds";
import "./app.css";

function PopOutFileOpener({ path, source, Original }: PluginFileOpenerProps) {
  const kind = detectDocKindFromPath(path) ?? "markdown";

  return (
    <div className="fr-opener-host">
      <button
        type="button"
        className="fr-popout-fab"
        title="Открыть в плавающем окне поверх BB"
        onClick={() => openBbOpenerTab(path, source, kind)}
      >
        В окно ↗
      </button>
      <div className="fr-opener-original">
        <Original />
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.fileOpener({
    id: "floating-pdf-opener",
    title: "Floating Reader (PDF)",
    extensions: ["pdf"],
    component: PopOutFileOpener,
  });

  app.slots.fileOpener({
    id: "floating-md-opener",
    title: "Floating Reader (Markdown)",
    extensions: ["md", "markdown", "mdx"],
    component: PopOutFileOpener,
  });

  app.slots.sidebarFooterAction({
    id: "floating-reader-toggle",
    title: "Плавающий ридер (PDF / Markdown)",
    icon: "BookOpen",
    run: () => {
      toggleReaderWindow();
    },
  });

  app.commands.register({
    id: "toggle-floating-reader",
    title: "Toggle Floating Reader (PDF & Markdown)",
    defaultShortcut: { key: "r", mod: true, shift: true },
    run: () => {
      toggleReaderWindow();
    },
  });

  app.slots.experimental_appOverlay({
    id: "floating-reader-overlay",
    component: FloatingReaderOverlay,
  });
});
