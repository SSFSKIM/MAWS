// The `plugin-pane` panel tool (R2; X5): one tab per pane a plugin opened (`$.ui.open`), its body the plugin's Pane
// drawing through SurfaceSite, or Claude Desktop's placeholder until the plugin draws (c95e4d2cf-BLkI1oZK.js:10025-10047;
// one line since the word cut, P511).
// Tabs come and go with the engine's roster (panes.ts), never from the "+" tool list; the panel's "+" lists the open
// panes under "Plugin panes". Showing a tab tells the engine which pane the surface shows (`session.ui.paneShow`); the
// keyboard moving into its body or out of it says so (`session.ui.paneFocus`); the person's close asks the engine
// (`session.ui.close`), which a plugin may refuse, and a pane the engine closed closes its tab without asking. While its
// session has no engine the tab stays with the pane's last drawing, which wakes the session when it is pressed (mod client
// repair, U3), or says that it rests where there is none; the person's close of it asks nobody. One its mod does not open
// again in the woken session is asked for all the same (held-panes.ts).
import { useEffect, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { Icon } from '../app/IconButton';
import { useComposerStore } from '../stores/composer';
import { useNotices } from '../stores/notices';
import type { PanelTool, PanelToolContext } from '../panel/tool';
import { remoteUnavailableOf, useRemoteUnavailable } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { PANE_COPY } from './copy';
import { rememberPlace, type PaneName } from './pane-places';
import { panesClient, usePaneRoster, usePaneRosters } from './pane-roster';
import { useHeldPanes } from './held-panes';
import { siteKey } from './registry';
import { useSavedDrawings } from './saved-drawings';
import { useCells } from './cells';
import { PaneNothingDrawn } from './NothingDrawn';
import { closeRestingPane, SurfaceSite } from './SurfaceSite';

export const PLUGIN_PANE_TOOL = 'plugin-pane';

// What a tab's params hold is `pane`, the one key an older build reads as a tab that names no pane; `title`, what its tab
// is called while no engine says; `dialog`, that Escape closes it, so it asks something in the middle of its command.
export interface PluginPaneParams {
  pane: PaneName & { title?: string; dialog?: boolean };
}

export interface PluginPaneState {
  appSessionId: AppSessionId | null;
  tabId: string;
  pane: PluginPaneParams['pane'] | null; // null: a tab a layout from before it named its pane holds
}

// Tabs the roster has no pane for: they close without asking the engine. `rested`: the pane was at rest and the engine,
// awake again, does not have it, so nobody closed it and it takes the tab's place when a mod opens it after all.
const dropped = new WeakMap<PluginPaneState, { rested: boolean }>();
export const markDropped = (state: PluginPaneState, rested: boolean): void => void dropped.set(state, { rested });
// The last focus request each tab's body acted on (one counter per tab, kept across the body's unmounts).
const focusSeen = new WeakMap<PluginPaneState, number>();

const COLUMNS = 60;
const ROWS = 20;

function PaneBody({ state, ctx }: { state: PluginPaneState; ctx: PanelToolContext }) {
  const roster = usePaneRoster(state.appSessionId);
  const paneId = state.pane?.id ?? null;
  const pane = roster?.panes.find((p) => p.id === paneId) ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const { columns, rows } = useCells(ref, { columns: COLUMNS, rows: ROWS });
  const client = panesClient();
  const { appSessionId } = state;
  useSavedDrawings(appSessionId);
  const held = useHeldPanes((s) => (appSessionId === null || paneId === null ? undefined : s.get(siteKey({ appSessionId, component: 'Pane', instanceId: paneId }))));
  // P5 O7 M8: a session on another machine reached over RL2 is offered none of the pane commands (REMOTE_UNAVAILABLE's
  // `session.ui.*`): the tab says why in place of the plugin's drawing, and nothing is asked of the machine
  const unavailable = useRemoteUnavailable(appSessionId, 'session.ui.render', 'session.ui.paneShow', 'session.ui.paneFocus');

  // R3: only a visible dialog-like pane holds transient notices (PaneOpenArgs.holdToasts).
  useLayoutEffect(() => {
    if (ctx.visible && pane?.holdToasts) return useNotices.getState().holdToasts();
  }, [ctx.visible, pane?.holdToasts]);

  // a tab that names no pane can never have one
  useEffect(() => {
    if (paneId === null) ctx.close();
  }, [paneId, ctx]);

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
  // a pane an engine has again, the keyboard in it through its rest: no focus event will say so
  const rested = useRef(false);
  useEffect(() => {
    if (present && rested.current && ref.current?.contains(document.activeElement)) onFocus();
    rested.current = !present;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time an engine has it again
  }, [present]);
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

  // one site through the engine's going and its coming back, so that a field in it keeps its keyboard and its words
  const site = appSessionId !== null && paneId !== null && (pane === null || unavailable === null);
  return (
    <div ref={ref} tabIndex={-1} data-plugin-pane={paneId ?? undefined} className="flex h-full min-h-0 flex-col outline-none" onFocus={pane === null ? undefined : onFocus} onBlur={pane === null ? undefined : onBlur} onKeyDown={onKeyDown}>
      {site ? (
        <SurfaceSite
          appSessionId={appSessionId}
          component="Pane"
          instanceId={paneId}
          asking={pane !== null || held !== undefined}
          viewport={{ columns, rows, isFullscreen: true }}
          props={{ title: pane?.title ?? state.pane?.title ?? '', isFocused: focusedId === paneId, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: rows }, view: {} }}
          engine={(answer) => (pane === null && held !== 'stays' ? <PaneLine>{PANE_COPY.resting}</PaneLine> : <PaneNothingDrawn appSessionId={appSessionId} plugin={pane?.plugin ?? state.pane!.plugin} answer={answer} />)}
          frame={(tree) => <div className="flex min-h-0 flex-1 flex-col p-3 text-ui text-fg [&>*]:flex-1">{tree}</div>}
          client={client}
        />
      ) : <PaneLine>{pane === null ? PANE_COPY.resting : unavailable}</PaneLine>}
    </div>
  );
}

function PaneLine({ children }: { children: ReactNode }) {
  return <p role="status" className="flex h-full items-center justify-center p-4 text-center text-ui text-fg-muted">{children}</p>;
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
  createState: ({ appSessionId, instanceId, params }) => ({ appSessionId, tabId: instanceId, pane: params?.pane ?? null }),
  // the person's close: the engine runs the plugins' `ui.close` hooks, which may keep the pane; a pane no engine names,
  // at rest or closed there, has nothing to keep it, so its tab just goes
  async beforeClose(state) {
    const { appSessionId, pane } = state;
    if (appSessionId === null || pane === null) return true;
    const drop = dropped.get(state);
    rememberPlace(appSessionId, pane, state.tabId, drop?.rested ?? false);
    if (drop !== undefined) return true;
    if (!usePaneRosters.getState().rosters.get(appSessionId)?.panes.some(({ id }) => id === pane.id)) {
      closeRestingPane(appSessionId, pane.id); // the person's own close at rest: neither its drawing nor a press on it waits for another start
      return true;
    }
    if (remoteUnavailableOf(appSessionId, 'session.ui.close') !== null) return true; // P5 O7 M8: closed here alone
    const result = await panesClient().invoke('session.ui.close', { appSessionId, id: pane.id });
    return !result.ok || result.value.closed;
  },
  dispose: () => {},
  render: PaneBody,
};
