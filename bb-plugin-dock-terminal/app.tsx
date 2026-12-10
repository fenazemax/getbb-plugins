import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { definePluginApp, experimental_useAppPanel, useSettings } from "@get-bb/plugin-sdk/app";
import type { ExperimentalThreadHeaderRowProps, ExperimentalPanelController, JsonValue } from "@get-bb/plugin-sdk/app";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { bounds, placement, shellName, usePlacement, useSessions } from "./model";
import { mountLayout, requestLayout } from "./layout";
import type { Rect } from "./layout";
import { TerminalView } from "./terminal-view";
import "./app.css";

type Anchor = { node: HTMLElement; threadId: string; enabled: boolean; show: (id?: string) => void; toggle: () => void };
const anchors = new Set<Anchor>();
const activeAnchor = (threadId: string | null) => {
  const candidates = [...anchors].filter((anchor) => anchor.enabled && anchor.node.isConnected && (!threadId || anchor.threadId === threadId));
  return candidates.find((anchor) => anchor.node.closest('[data-split-pane-id][data-focused="true"]')) ?? candidates[0];
};
const openTab = (panel: ExperimentalPanelController, environmentId: string, id: string, title: string) => panel.openTab({
  tab: { id: "terminal", context: { kind: "thread" }, availability: "action" }, params: { environmentId, terminalId: id }, title,
});
const Dock = ({ environmentId, node, panel, selected, onSelect, onHide }: {
  environmentId: string; node: HTMLElement; panel: ExperimentalPanelController;
  selected: string | null; onSelect: (id: string | null) => void; onHide: () => void;
}) => {
  const { sessions, loaded, error, busy, create, terminate } = useSessions(environmentId);
  const settings = useSettings();
  const [shell, setShell] = useState<"bash" | "powershell">(settings.values?.defaultShell === "powershell" ? "powershell" : "bash");
  const [rect, setRect] = useState<Rect | null>(null);
  const [height, setHeight] = useState(280);
  const [transferError, setTransferError] = useState<string | null>(null);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const focusBefore = useRef(document.activeElement);
  const initialized = useRef(false);
  usePlacement();
  const available = sessions.filter((session) => !placement.has(session.id));
  const current = available.find((session) => session.id === selected) ?? available[0];
  const updateRect = useCallback((next: Rect | null) => setRect((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next), []);
  useEffect(() => requestLayout({ anchor: node, reserved: 280, update: updateRect }), [node, updateRect]);
  useEffect(() => () => { if (focusBefore.current instanceof HTMLElement && focusBefore.current.isConnected) focusBefore.current.focus(); }, []);
  useEffect(() => { if (current && current.id !== selected) onSelect(current.id); }, [current?.id, selected, onSelect]);
  useEffect(() => {
    if (!loaded || initialized.current) return;
    initialized.current = true;
    if (sessions.length === 0) void create().then((session) => { if (session) onSelect(session.id); });
  }, [loaded, sessions.length, create, onSelect]);
  const add = async () => { const session = await create(shell); if (session) onSelect(session.id); };
  const selectShell = (event: ChangeEvent<HTMLSelectElement>) => setShell(event.target.value === "powershell" ? "powershell" : "bash");
  const selectSession = (event: MouseEvent<HTMLButtonElement>) => onSelect(event.currentTarget.dataset.session ?? null);
  const transfer = () => {
    if (!current) return;
    if (openTab(panel, environmentId, current.id, current.title)) { placement.set(current.id, true); onSelect(null); onHide(); }
    else setTransferError("The right panel could not open this terminal. Try again from the active thread.");
  };
  const finish = () => { if (current) void terminate(current.id); };
  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); drag.current = { y: event.clientY, height: bounds(height, rect?.height ?? 280) };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const resize = (event: PointerEvent<HTMLDivElement>) => { if (drag.current && rect) setHeight(bounds(drag.current.height + drag.current.y - event.clientY, rect.height)); };
  const endResize = () => { drag.current = null; };
  const resizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault(); setHeight(bounds(height + (event.key === "ArrowUp" ? 20 : -20), rect?.height ?? 280));
  };
  const escape = (event: KeyboardEvent<HTMLElement>) => { if (event.key === "Escape" && event.ctrlKey) { event.preventDefault(); onHide(); } };
  if (!rect) return null;
  return createPortal(<section data-bb-plugin="dock-terminal" data-bb-plugin-root="dock-terminal" className="dt-root bg-background text-foreground" aria-label="Dock terminal" onKeyDown={escape}
    style={{ left: rect.left, bottom: rect.bottom, width: rect.width, height: bounds(height, rect.height) }}>
    <div role="separator" aria-label="Resize terminal" aria-orientation="horizontal" aria-valuemin={100} aria-valuemax={Math.max(100, Math.floor(rect.height))} aria-valuenow={Math.floor(bounds(height, rect.height))} tabIndex={0} className="dt-resizer"
      onPointerDown={startResize} onPointerMove={resize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={resizeKey} />
    <div className="dt-toolbar">
      <div className="dt-sessions" role="group" aria-label="Terminal sessions">{available.map((session, index) => <Button key={session.id} variant="ghost" className="dt-button" data-session={session.id} aria-pressed={session.id === current?.id} onClick={selectSession}>{shellName(session.shell)} {index + 1}</Button>)}</div>
      <select aria-label="Shell for new terminal" className="dt-select" value={shell} onChange={selectShell}><option value="bash">Bash</option><option value="powershell">PowerShell</option></select>
      <Button variant="ghost" className="dt-button" disabled={busy || !loaded} aria-label="New terminal" onClick={add}><Icon name="Plus" /></Button>
      <Button variant="ghost" className="dt-button" disabled={!current} aria-label="Move terminal to right panel" onClick={transfer}><Icon name="PanelRight" /></Button>
      <Button variant="ghost" className="dt-button" disabled={!current || busy} aria-label="Terminate session and its running commands" onClick={finish}><Icon name="Trash2" /></Button>
      <Button variant="ghost" className="dt-button" aria-label="Hide terminal, keep commands running" onClick={onHide}><Icon name="ChevronDown" /></Button>
    </div>
    {error && <div className="dt-error" role="alert">{error}</div>}
    {transferError && <div className="dt-error" role="alert">{transferError}</div>}
    {current ? <TerminalView key={current.id} id={current.id} /> : <div className="dt-empty">{!loaded ? "Loading sessions…" : "Choose a shell and press + to start a terminal."}</div>}
  </section>, document.body);
};
const TerminalAnchor = ({ threadId, environment }: ExperimentalThreadHeaderRowProps) => {
  const panel = experimental_useAppPanel();
  const settings = useSettings();
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const enabled = settings.values?.enabled === true && !!environment;
  const hide = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!ref.current) return;
    const anchor: Anchor = { node: ref.current, threadId, enabled,
      show: (id) => { if (id) { placement.set(id, false); setSelected(id); } setOpen(true); }, toggle: () => setOpen((value) => !value),
    };
    anchors.add(anchor); return () => { anchors.delete(anchor); };
  }, [threadId, enabled]);
  useEffect(() => { if (!enabled) hide(); }, [enabled, hide]);
  return <><span ref={ref} hidden />{enabled && open && ref.current && environment && <Dock key={environment.id} environmentId={environment.id} node={ref.current} panel={panel} selected={selected} onSelect={setSelected} onHide={hide} />}</>;
};
const TerminalTab = ({ threadId, params }: { threadId: string; params: JsonValue | null }) => {
  const panel = experimental_useAppPanel();
  const input = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  const id = typeof input.terminalId === "string" ? input.terminalId : "";
  const environmentId = typeof input.environmentId === "string" ? input.environmentId : "";
  useEffect(() => { if (id) placement.set(id, true); return () => { if (id) placement.set(id, false); }; }, [id]);
  const back = () => {
    const anchor = activeAnchor(threadId);
    if (!anchor) return;
    anchor.show(id);
    const tab = panel.getTabs().tabs.find((item) => item.detail.kind === "plugin" && item.detail.pluginId === "dock-terminal" && item.detail.params && typeof item.detail.params === "object" && !Array.isArray(item.detail.params) && item.detail.params.terminalId === id);
    if (tab) panel.closeTab(tab.key);
  };
  if (!id || !environmentId) return <div className="dt-empty">Open a session from the dock terminal.</div>;
  return <div className="dt-tab bg-background text-foreground"><div className="dt-toolbar"><Button variant="ghost" className="dt-button" onClick={back}><Icon name="PanelBottom" />Return to bottom</Button></div><TerminalView id={id} /></div>;
};
export default definePluginApp((app) => {
  app.contentScripts.register({ id: "dock-layout", mount: mountLayout });
  app.slots.experimental_threadHeaderRow({ id: "terminal-anchor", component: TerminalAnchor });
  app.slots.experimental_threadAction({
    id: "toggle-terminal", title: "Terminal", icon: "Terminal", placement: "header", group: "open", useData: () => useSettings(),
    item: ({ thread, data }) => data.values?.enabled === true && thread.environment ? {
      label: "Terminal", icon: "Terminal", detail: "Toggle dock terminal", run: () => activeAnchor(thread.id)?.toggle(),
    } : null,
  });
  app.commands.register({ id: "toggle", title: "Toggle dock terminal", defaultShortcut: { control: true, key: "\u0060" },
    isAvailable: ({ threadId }) => !!activeAnchor(threadId), run: ({ threadId }) => { activeAnchor(threadId)?.toggle(); },
  });
  app.slots.experimental_tab({ id: "terminal", context: { kind: "thread" }, availability: "action", title: "Dock Terminal", icon: "Terminal", layout: "flush", component: TerminalTab,
    useVisible: () => useSettings().values?.enabled === true,
    run: ({ threadId }) => { activeAnchor(threadId)?.toggle(); },
  });
});
