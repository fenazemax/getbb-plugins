import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc, useSettings, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { CodeEditor, detectLanguage } from "./code-editor";
import type { rpcContract } from "./contract";

export const BB_PREVIEW_EDITOR_OPENER = "bb-preview-editor";

export function BbPreviewEditor({ path, source, Original }: PluginFileOpenerProps) {
  const rpc = useRpc<typeof rpcContract>();
  const settings = useSettings();
  const autoSave = settings.values?.autoSave === true;
  const environmentId = source.kind === "workspace" ? source.environmentId : null;
  const filePath = path.replace(/\\/g, "/");

  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [sha256, setSha256] = useState<string | null>(null);
  const [binary, setBinary] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [revision, setRevision] = useState(0);
  const [wordWrap, setWordWrap] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });

  const latest = useRef({ content, savedContent, sha256, binary, loading, saving });
  latest.current = { content, savedContent, sha256, binary, loading, saving };

  const load = useCallback(async () => {
    if (!environmentId) return;
    setLoading(true);
    setError(null);
    setConflict(false);
    try {
      const res = await rpc.call("readFile", { environmentId, relativePath: filePath });
      setContent(res.content ?? "");
      setSavedContent(res.content ?? "");
      setSha256(res.sha256);
      setBinary(res.binary);
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [environmentId, filePath, rpc]);

  useEffect(() => {
    setContent("");
    setSavedContent("");
    setSha256(null);
    setBinary(false);
    setCursor({ line: 1, col: 1 });
    void load();
  }, [load]);

  const save = useCallback(
    async (force = false): Promise<boolean> => {
      const current = latest.current;
      if (!environmentId || current.loading || current.binary || current.saving) return false;
      if (!force && current.content === current.savedContent) return true;
      setSaving(true);
      setError(null);
      try {
        const res = await rpc.call("writeFile", {
          environmentId,
          relativePath: filePath,
          content: current.content,
          expectedSha256: current.sha256,
          force,
        });
        if (res.outcome === "conflict") {
          setConflict(true);
          return false;
        }
        setSavedContent(current.content);
        setSha256(res.sha256);
        setConflict(false);
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [environmentId, filePath, rpc],
  );

  const dirty = !loading && !binary && content !== savedContent;

  useEffect(() => {
    if (!autoSave || !dirty || conflict || saving || error) return;
    const timer = window.setTimeout(() => {
      void save();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoSave, dirty, conflict, saving, error, content, savedContent, save]);

  if (!environmentId) return <Original />;

  const language = detectLanguage(filePath).label;

  return (
    <div className="fe-preview-editor">
      <div className="fe-preview-toolbar">
        <span className="fe-preview-path" title={filePath}>
          {filePath}
        </span>
        <div className="fe-preview-actions">
          <button
            type="button"
            className={`fe-chip-btn${wordWrap ? " is-active" : ""}`}
            title="Переносить длинные строки"
            onClick={() => setWordWrap((value) => !value)}
          >
            Перенос
          </button>
          <button
            type="button"
            className={`fe-chip-btn${dirty ? " is-active" : ""}`}
            disabled={saving || loading || binary || !dirty}
            title="Сохранить (Ctrl+S)"
            onClick={() => void save()}
          >
            {saving ? "Сохранение…" : dirty ? "Сохранить" : "Сохранено"}
          </button>
        </div>
      </div>

      {conflict && (
        <div className="fe-banner fe-banner-warn">
          <span>Файл изменился на диске. Сохранить поверх или перезагрузить?</span>
          <div className="fe-banner-actions">
            <button type="button" className="fe-chip-btn" onClick={() => void load()}>
              Перезагрузить
            </button>
            <button type="button" className="fe-chip-btn is-danger" onClick={() => void save(true)}>
              Перезаписать
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="fe-error-bar" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="fe-editor-surface">
        {loading ? (
          <div className="fe-empty-state">Загрузка файла…</div>
        ) : binary ? (
          <div className="fe-empty-state">Бинарный файл — редактирование недоступно.</div>
        ) : (
          <CodeEditor
            fileKey={`${filePath}:${revision}`}
            filePath={filePath}
            value={content}
            wordWrap={wordWrap}
            onChange={(next) => {
              setContent(next);
              if (error) setError(null);
            }}
            onSave={() => void save()}
            onCursorChange={setCursor}
          />
        )}
      </div>

      <footer className="fe-editor-statusbar">
        <span>{language}</span>
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
        <span>UTF-8</span>
        <span style={{ marginLeft: "auto" }}>
          {saving ? "Сохранение…" : dirty ? "Не сохранено (Ctrl+S)" : "Сохранено"}
        </span>
      </footer>
    </div>
  );
}
