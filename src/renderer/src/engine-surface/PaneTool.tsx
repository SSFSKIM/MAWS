// The `plugin-pane` panel tool (R2; X5): one tab per pane a plugin opened (`$.ui.open`), its body the plugin's Pane
// drawing through SurfaceSite, or Claude Desktop's placeholder until the plugin draws (c95e4d2cf-BLkI1oZK.js:10025-10047;
// one line since the word cut, P511).
// Tabs come and go with the engine's roster (panes.ts), never from the "+" tool list; the panel's "+" lists the open
// panes under "Plugin panes". Showing a tab tells the engine which pane the surface shows (`session.ui.paneShow`); the
// keyboard moving into its body or out of it says so (`session.ui.paneFocus`); the person's close asks the engine
// (`session.ui.close`), which a plugin may refuse, and a pane the engine closed closes its tab without asking.
import { useEffect, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { Icon } from '../app/IconButton';
import { useComposerStore } from '../stores/composer';
import { useNotices } from '../stores/notices';
import type { PanelTool, PanelToolContext } from '../panel/tool';
import { remoteUnavailableOf, useRemoteUnavailable } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { PANE_COPY } from './copy';
import { rememberPlace, type PaneName } from './pane-places';
import { panesClient, usePaneRoster, usePaneRosters } from './pane-roster';
import { useCells } from './cells';
import { SurfaceSite } from './SurfaceSite';

export const PLUGIN_PANE_TOOL = 'plugin-pane';

// What a tab's params hold is `pane`, the one key an older build reads as a tab that names no pane.
export interface PluginPaneParams {
  pane: PaneName;
}

export interface PluginPaneState {
  appSessionId: AppSessionId | null;
  tabId: string;
  pane: PaneName | null; // null: a tab a layout from before it named its pane holds
  restored: boolean; // from a stored layout, no roster having named its pane since: its engine may be at rest
}

// Tabs whose pane left the roster (or never was one): they close without asking the engine.
const gone = new WeakSet<PluginPaneState>();
export const markGone = (state: PluginPaneState): void => void gone.add(state);
export function markThere(state: PluginPaneState): void {
  gone.delete(state);
  state.restored = false;
}
// The last focus request each tab's body acted on (one counter per tab, kept across the body's unmounts).
const focusSeen = new WeakMap<PluginPaneState, number>();

const COLUMNS = 60;
const ROWS = 20;

function Placeholder({ plugin }: { plugin: string }) {
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center p-4 text-center">
      <p className="m-0 text-ui text-fg-muted">{PANE_COPY.notDrawn(plugin)}</p>
    </div>
  );
}

function PaneBody({ state, ctx }: { state: PluginPaneState; ctx: PanelToolContext }) {
  const roster = usePaneRoster(state.appSessionId);
  const paneId = state.pane?.id ?? null;
  const pane = roster?.panes.find((p) => p.id === paneId) ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const { columns, rows } = useCells(ref, { columns: COLUMNS, rows: ROWS });
  const client = panesClient();
  const { appSessionId } = state;
  // P5 O7 M8: a session on another machine reached over RL2 is offered none of the pane commands (REMOTE_UNAVAILABLE's
  // `session.ui.*`): the tab says why in place of the plugin's drawing, and nothing is asked of the machine
  const unavailable = useRemoteUnavailable(appSessionId, 'session.ui.render', 'session.ui.paneShow', 'session.ui.paneFocus');

  // R3: only a visible dialog-like pane holds transient notices (PaneOpenArgs.holdToasts).
  useLayoutEffect(() => {
    if (ctx.visible && pane?.holdToasts) return useNotices.getState().holdToasts();
  }, [ctx.visible, pane?.holdToasts]);

  // a restored tab whose engine is at rest goes as soon as it is seen, its place kept for the mod's next opening of the
  // pane; with an engine there, the roster says whether the pane is (panes.ts)
  const process = ctx.status?.process;
  const stale = pane === null && state.restored && process !== 'starting' && process !== 'initializing' && process !== 'ready';
  useEffect(() => {
    if (paneId !== null && !stale) return;
    markGone(state);
    ctx.close();
  }, [paneId, stale, state, ctx]);

  // on screen: the engine's shown pane is this one
  const shownId = roster?.shownId ?? null;
  const present = pane !== null;
  useEffect(() => {
    if (appSessionId === null || paneId === null || !present || shownId === paneId || unavailable !== null) return;
    void client.invoke('session.ui.paneShow', { appSessionId, id: paneId });
    // asked once per showing of the tab; a later move of the engine's shown pane is the roster's to follow
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appSessionId, paneId, present]);

  // selected (or asked to by a focus request): the body takes the keyboard
  useEffect(() => {
    if (ctx.focusRequest <= (focusSeen.get(state) ?? 0)) return;
    focusSeen.set(state, ctx.focusRequest);
    ref.current?.focus({ preventScroll: true });
  }, [ctx.focusRequest, state]);

  const focusedId = roster?.focusedId ?? null;
  const onFocus = () => {
    if (appSessionId === null || paneId === null || focusedId === paneId || unavailable !== null) return;
    void client.invoke('session.ui.paneFocus', { appSessionId, id: paneId });
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (appSessionId === null || ref.current?.contains(event.relatedTarget as Node | null) || focusedId !== paneId || unavailable !== null) return;
    void client.invoke('session.ui.paneFocus', { appSessionId, id: null });
  };

  // Desktop's pane Escape rule: an opted-in pane takes the normal vetoable close path;
  // otherwise hand the keys back to the composer (or its docked request). Children get first refusal.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (pane?.closeOnEscape) ctx.close();
    else if (appSessionId !== null) useComposerStore.getState().focusTargets.get(appSessionId)?.focusFrame();
  };

  if (pane === null) return <p className="flex h-full items-center justify-center p-4 text-center text-ui text-fg-muted">{PANE_COPY.closed}</p>;
  if (unavailable !== null)
    return (
      <div ref={ref} tabIndex={-1} data-plugin-pane={pane.id} className="flex h-full min-h-0 flex-col outline-none" onKeyDown={onKeyDown}>
        <p role="status" className="flex h-full items-center justify-center p-4 text-center text-ui text-fg-muted">
          {unavailable}
        </p>
      </div>
    );
  return (
    <div ref={ref} tabIndex={-1} data-plugin-pane={pane.id} className="flex h-full min-h-0 flex-col outline-none" onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>
      <SurfaceSite
        appSessionId={appSessionId}
        component="Pane"
        instanceId={pane.id}
        viewport={{ columns, rows, isFullscreen: true }}
        props={{ title: pane.title, isFocused: focusedId === pane.id, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: rows }, view: {} }}
        engine={<Placeholder plugin={pane.plugin} />}
        frame={(tree) => <div className="flex min-h-0 flex-1 flex-col p-3 text-ui text-fg [&>*]:flex-1">{tree}</div>}
        client={client}
      />
    </div>
  );
}

function PaneIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <path d="M2.5 6h11M5 4.5h.01" />
    </Icon>
  );
}

export const pluginPaneTool: PanelTool<PluginPaneState, PluginPaneParams | undefined> = {
  id: PLUGIN_PANE_TOOL,
  title: PANE_COPY.title,
  icon: PaneIcon,
  pinnable: false,
  multiInstance: true,
  menu: false, // offered under "Plugin panes" in the "+" menu, one per open pane, never as a tool to add
  // a tab restored from the layout (the host's flag, E11 W-D) closes without asking the engine, until a roster names its pane
  createState: ({ appSessionId, instanceId, params, restored }) => {
    const state: PluginPaneState = { appSessionId, tabId: instanceId, pane: params?.pane ?? null, restored: restored === true };
    if (restored) markGone(state);
    return state;
  },
  // the person's close: the engine runs the plugins' `ui.close` hooks, which may keep the pane; a session no longer
  // attached has no pane to keep, so its tab just goes
  async beforeClose(state) {
    if (state.appSessionId !== null && state.pane !== null) {
      const resting = gone.has(state) && (state.restored || !usePaneRosters.getState().rosters.has(state.appSessionId));
      rememberPlace(state.appSessionId, state.pane, state.tabId, resting);
    }
    if (gone.has(state) || state.appSessionId === null || state.pane === null) return true;
    if (remoteUnavailableOf(state.appSessionId, 'session.ui.close') !== null) return true; // P5 O7 M8: closed here alone
    const result = await panesClient().invoke('session.ui.close', { appSessionId: state.appSessionId, id: state.pane.id });
    return !result.ok || result.value.closed;
  },
  dispose: () => {},
  render: PaneBody,
};
