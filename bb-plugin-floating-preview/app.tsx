import { definePluginApp, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { FloatingReaderOverlay } from "./floating-reader";
import { openBbOpenerTab, toggleReaderWindow } from "./reader-store";
import { detectDocKindFromPath } from "./window-bounds";
import "./app.css";

function BookOpenSvg({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 7v14" />
      <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
    </svg>
  );
}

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
  app.experimental_icons.register({
    name: "floating-preview/book-open",
    component: BookOpenSvg,
  });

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
    icon: "floating-preview/book-open",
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
