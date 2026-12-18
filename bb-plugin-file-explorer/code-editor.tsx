import { useEffect, useRef } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import { go } from "@codemirror/lang-go";
import { rust } from "@codemirror/lang-rust";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { tags as t } from "@lezer/highlight";

export function detectLanguage(filePath: string): { label: string; extension: Extension | null } {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".tsx")) return { label: "TypeScript React", extension: javascript({ typescript: true, jsx: true }) };
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) {
    return { label: "TypeScript", extension: javascript({ typescript: true }) };
  }
  if (lower.endsWith(".jsx")) return { label: "JavaScript React", extension: javascript({ jsx: true }) };
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return { label: "JavaScript", extension: javascript() };
  }
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return { label: "JSON", extension: json() };
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return { label: "CSS", extension: css() };
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".svg") || lower.endsWith(".xml")) {
    return { label: "HTML", extension: html() };
  }
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return { label: "Markdown", extension: markdown() };
  if (lower.endsWith(".py")) return { label: "Python", extension: python() };
  if (lower.endsWith(".sql")) return { label: "SQL", extension: sql() };
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return { label: "YAML", extension: yaml() };
  if (lower.endsWith(".go")) return { label: "Go", extension: go() };
  if (lower.endsWith(".rs")) return { label: "Rust", extension: rust() };
  if (lower.endsWith(".toml")) return { label: "TOML", extension: StreamLanguage.define(toml) };
  return { label: "Plain Text", extension: null };
}

const oledEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "var(--editor-surface, var(--background))",
      color: "var(--foreground)",
      fontSize: "13px",
      fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
    },
    ".cm-scroller": {
      overflow: "auto",
      lineHeight: "1.55",
      fontFamily: "inherit",
    },
    ".cm-content": {
      caretColor: "var(--foreground)",
      padding: "10px 0 60px",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--foreground)",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "var(--terminal-selection-background, rgba(120, 160, 255, 0.25))",
      },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in srgb, var(--foreground) 4%, transparent)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--editor-surface, var(--background))",
      color: "var(--muted-foreground)",
      borderRight: "1px solid color-mix(in srgb, var(--border) 70%, transparent)",
      paddingRight: "4px",
      userSelect: "none",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "color-mix(in srgb, var(--foreground) 6%, transparent)",
      color: "var(--foreground)",
    },
    ".cm-foldPlaceholder": {
      backgroundColor: "color-mix(in srgb, var(--foreground) 10%, transparent)",
      border: "1px solid var(--border)",
      color: "var(--muted-foreground)",
      borderRadius: "4px",
      padding: "0 4px",
    },
    ".cm-panels": {
      backgroundColor: "var(--surface-raised, var(--background))",
      color: "var(--foreground)",
      borderBottom: "1px solid var(--border)",
      borderTop: "1px solid var(--border)",
    },
    ".cm-panels input, .cm-panels button": {
      backgroundColor: "var(--background)",
      color: "var(--foreground)",
      border: "1px solid var(--border)",
      borderRadius: "4px",
      padding: "2px 6px",
      fontSize: "12px",
    },
    ".cm-panels button:hover": {
      backgroundColor: "color-mix(in srgb, var(--foreground) 10%, transparent)",
    },
    ".cm-searchMatch": {
      backgroundColor: "rgba(234, 179, 8, 0.28)",
      outline: "1px solid rgba(234, 179, 8, 0.55)",
    },
    ".cm-searchMatch.cm-searchMatch-selected": {
      backgroundColor: "rgba(96, 165, 250, 0.35)",
    },
    ".cm-matchingBracket": {
      backgroundColor: "color-mix(in srgb, var(--foreground) 14%, transparent)",
      outline: "1px solid color-mix(in srgb, var(--foreground) 30%, transparent)",
    },
  },
  { dark: true },
);

const oledHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword], color: "#d68cff" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "#85e0a8" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#ffdc7a" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#7a7a7a", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#6cb6ff" },
  { tag: [t.typeName, t.className, t.namespace, t.macroName], color: "#4fd6d6" },
  { tag: [t.propertyName, t.attributeName], color: "#99ccff" },
  { tag: [t.tagName], color: "#ff8f8f" },
  { tag: [t.operator, t.punctuation], color: "#a3a3a3" },
  { tag: [t.heading], color: "#ffffff", fontWeight: "700" },
  { tag: [t.link], color: "#6cb6ff", textDecoration: "underline" },
  { tag: [t.invalid], color: "#ff6b6b" },
]);

export type CodeEditorProps = {
  fileKey: string;
  filePath: string;
  value: string;
  wordWrap: boolean;
  onChange: (next: string) => void;
  onSave: () => void;
  onCursorChange?: (pos: { line: number; col: number }) => void;
};

export function CodeEditor({
  fileKey,
  filePath,
  value,
  wordWrap,
  onChange,
  onSave,
  onCursorChange,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const wrapCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onCursorRef = useRef(onCursorChange);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onCursorRef.current = onCursorChange;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const lang = detectLanguage(filePath);
    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          onSaveRef.current();
          return true;
        },
      },
    ]);

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(oledHighlight, { fallback: true }),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      oledEditorTheme,
      wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
      saveKeymap,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(update.state.doc.toString());
        }
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          onCursorRef.current?.({ line: line.number, col: head - line.from + 1 });
        }
      }),
    ];
    if (lang.extension) extensions.push(lang.extension);

    const view = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent: container,
    });
    viewRef.current = view;
    view.focus();

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor cleanly when switching tabs or reloading from disk (fileKey changes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey, filePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartment.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  return <div ref={hostRef} className="fe-cm-host" />;
}
