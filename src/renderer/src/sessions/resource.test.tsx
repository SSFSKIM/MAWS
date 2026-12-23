// P2-A M3's resource regression in the renderer (the execution document §6.2 M3 (b) and (c), acceptance 7; G5): with
// 200 indexed sessions, every registered slash widget, every panel tool the app registers (each tool's body and its
// summary section; the registrations are App.tsx's, made here as it makes them) and the context ring mounted on
// exited sessions start nothing (no `session.acquire`, `session.start` or `session.launch`): not on mount,
// not when a mounted session is released by the memory budget, not on Session info's 30 s refetch, and not across a
// focused switch through 20 exited sessions. One Load now acquires exactly once.
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { compileAddressing } from '@shared/machine/address';
import { digest, record } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { loadScenario } from '../../../../test/support/scenario';
import { pageScenario } from '../test-support/shell-stores';
import { createWidgetBackend, type WidgetBackend } from '../../../../test/support/widget-backend';
import { ContextRing } from '../composer/frame/ContextRing';
import { slashWidget, WIDGET_COMMANDS } from '../composer/mentions/widgets';
import { panelHost, registerPanelTool } from '../panel/host';
import type { PanelTool, PanelToolContext } from '../panel/tool';
import { Summary } from '../panel/summary/Summary';
import { registerSidePane } from '../side/register';
import { registerAgentTools } from '../tools/agents';
import { registerPeersTool } from '../tools/peers';
import { browserTool } from '../tools/browser/BrowserTool';
import { registerCodeTools } from '../tools/code';
import { artifactsTool } from '../tools/artifacts/ArtifactsTool'; // P3-L M6b: the Deliverables tool's place
import { askSheetTool } from '../tools/maws/ask/AskSheetTool';
import { registerScmTool } from '../tools/scm';
import { terminalTool } from '../tools/terminal';
import { resetCatalogStore } from '../stores/catalog';
import { useSessions } from '../stores/sessions';
import { sessionInfoTool } from '../tools/session-info';
import { INFO_REFRESH_MS } from '../tools/session-info/SessionInfoView';
import { registerAllWidgets } from '../widgets';
import { useReadLoads } from '../widgets/read';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the page holds addresses (the scenario lifted, as the client lifts main's answers); the backend, standing for
// main, is asked and answers with the bare ids
const BARE_ID = 'app-7412a115' as AppSessionId;
const ID = at(BARE_ID);
const liftStatus = (status: EngineSessionStatus) => compileAddressing(EngineSessionStatusSchema).lift(status, TEST_MACHINE) as EngineSessionStatus;
const STARTS = ['session.acquire', 'session.start', 'session.launch'];

let backend: WidgetBackend;
let off: () => void;
let records: SessionRecord[];
const starts = () => backend.calls.filter((c) => STARTS.includes(c.command));

beforeEach(() => {
  unmounted.clear();
  const scenario = loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json'));
  backend = createWidgetBackend({ root: ROOT, statuses: scenario.engine });
  backend.script('plugins.list', () => ({ plugins: [] }));
  backend.script('marketplaces.list', () => ({ marketplaces: [] }));
  backend.script('session.observedFacts', () => null);
  backend.script('layout.get', () => ({ value: null })); // UX wave U6b-1 (M3): Files' tree state, nothing stored
  window.maws = backend.bridge();
  const page = pageScenario(scenario);
  const filler = Array.from({ length: 200 - scenario.sessions.length }, (_, i) => record(at(`app-idx-${i}`)));
  records = [...page.sessions, ...filler];
  // every status the app run knows has exited; the rest of the index never ran here
  const exited = new Map<AppSessionId, EngineSessionStatus>(page.engine.map((s) => [s.appSessionId, { ...s, process: 'exited', turn: null }]));
  useSessions.setState({ engine: exited, records: new Map(records.map((r) => [r.appId, r])), digests: new Map(records.map((r) => [r.appId, digest(r.appId, { availability: 'resumable' })])) });
  off = registerAllWidgets();
  registerAppTools();
});
afterEach(() => {
  cleanup();
  for (const { tool, state } of instances.values()) tool.dispose(state);
  instances.clear();
  off();
  resetCatalogStore();
  useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() });
  useReadLoads.setState({ loads: new Map() });
  delete (window as { maws?: PreloadBridge }).maws;
  vi.useRealTimers();
});

const ctxOf = (appSessionId: AppSessionId): PanelToolContext => ({
  appSessionId, session: useSessions.getState().records.get(appSessionId) ?? null, status: null, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool,
  editorHost: { surface: 'panel', tabId: 'resource:test' },
});

// The panel's tools as App.tsx registers them, once (the app never unregisters them).
function registerAppTools(): void {
  if (panelHost.tools().length > 0) return;
  for (const tool of [terminalTool, sessionInfoTool, askSheetTool, artifactsTool, browserTool]) registerPanelTool(tool as PanelTool<unknown, unknown>);
  registerCodeTools();
  registerAgentTools();
  registerPeersTool();
  registerScmTool();
  registerSidePane();
}

// A tool body that cannot mount in this DOM (no canvas, no webview) is named, never a reason to start anything.
const unmounted = new Set<string>();
class Guard extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    unmounted.add(this.props.id);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// One instance per tool and session, as the host keeps them, disposed after each case.
const instances = new Map<string, { tool: PanelTool<unknown, unknown>; state: unknown }>();
function stateOf(tool: PanelTool<unknown, unknown>, appSessionId: AppSessionId, ctx: PanelToolContext): unknown {
  const key = `${tool.id}:${appSessionId}`;
  if (!instances.has(key)) instances.set(key, { tool, state: tool.createState({ appSessionId, session: ctx.session, instanceId: key, params: undefined }) });
  return instances.get(key)!.state;
}

// Every surface that mounts with a session: the slash widgets, the panel's summary card (Plugins among its sections), every panel tool's body (shown, so its reads are enabled)
// and summary section, and the composer's context ring.
function Surfaces({ appSessionId }: { appSessionId: AppSessionId }): ReactNode {
  const ctx = ctxOf(appSessionId);
  return (
    <>
      {/* UX wave U4a: `/fork` is a gesture, not a surface: its mount forks (widgets/ForkWidget.test.tsx) */}
      {WIDGET_COMMANDS.filter(({ name }) => name !== 'fork').map(({ name }) => {
        const Widget = slashWidget(name)!.component;
        return <Widget key={name} appSessionId={appSessionId} args="" close={() => {}} />;
      })}
      {panelHost.tools().map((tool) => {
        const Body = tool.render;
        const Summary = tool.summary;
        const state = stateOf(tool, appSessionId, ctx);
        return (
          <Guard key={tool.id} id={tool.id}>
            <Body state={state} ctx={ctx} />
            {Summary && <Summary appSessionId={appSessionId} open={() => {}} />}
          </Guard>
        );
      })}
      <Guard id="summary">
        <Summary appSessionId={appSessionId} />
      </Guard>
      <ContextRing appSessionId={appSessionId} />
    </>
  );
}
const mount = (appSessionId: AppSessionId) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (id: AppSessionId) => (
    <QueryClientProvider client={client}>
      <Surfaces key={id} appSessionId={id} />
    </QueryClientProvider>
  );
  const view = render(ui(appSessionId));
  return { switchTo: (id: AppSessionId) => view.rerender(ui(id)) };
};
const settle = (ms = 20) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe('mounted surfaces on exited sessions start nothing (G5)', () => {
  it('every widget, every panel tool and its summary, the summary card and the ring mounted on an exited session: zero starts; one Load now: one acquisition', async () => {
    mount(ID);
    await settle();
    expect(starts()).toEqual([]);
    expect(panelHost.tools().map((t) => t.id).sort()).toEqual(['artifacts', 'ask-sheet', 'background', 'browser', 'files', 'log', 'peers', 'review', 'session-info', 'side', 'source-control', 'subagents', 'tasks', 'terminal']);
    expect([...unmounted].sort(), 'tools that cannot mount in this DOM').toEqual([]);
    expect(screen.getAllByRole('button', { name: 'Start the session to read this' }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Start the session to read this' })[0]);
    await settle();
    expect(starts().map((c) => [c.command, (c.input as { reason?: string }).reason])).toEqual([['session.acquire', 'read']]);
  });

  it('a mounted session the budget released is not relaunched by its widgets, nor by Session info’s 30 s refetch', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ready = { ...liftStatus(backend.status(BARE_ID)), process: 'ready' as const };
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: ready }, TEST_MACHINE));
    mount(ID);
    await settle();
    const reads = backend.calls.length;
    expect(reads).toBeGreaterThan(0); // live: the widgets read
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...ready, process: 'exited', exit: { code: 0, signal: null, reason: 'budget', at: ready.launchedAt, release: { limitKiB: 1, totalKiB: 2 } } } }, TEST_MACHINE));
    await act(async () => void vi.advanceTimersByTime(INFO_REFRESH_MS * 2 + 1_000));
    await settle();
    expect(starts()).toEqual([]);
    expect([...unmounted], 'tools that cannot mount in this DOM').toEqual([]);
    const engineReads = backend.calls.slice(reads).filter((c) => c.subtype !== null);
    expect(engineReads).toEqual([]); // and no engine read issued over the released session
  });

  it('a focused switch across 20 exited sessions starts nothing', async () => {
    const ids = records.slice(0, 20).map((r) => r.appId);
    const view = mount(ids[0]);
    for (const id of ids.slice(1)) {
      view.switchTo(id);
      await settle(2);
    }
    await settle();
    expect(starts()).toEqual([]);
    expect([...unmounted], 'tools that cannot mount in this DOM').toEqual([]);
  });
});
