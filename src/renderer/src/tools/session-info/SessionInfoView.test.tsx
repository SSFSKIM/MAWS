// Session info (C11 execution document, Interfaces "Session info tool"; M4's pins): the six sections over a scenario
// session answered by the fixture-backed widget backend, the pinned account named, a direct session's login, no reads
// while the tab is hidden, and the empty state without a session. W2: the Route row's switch (the status line's usage
// popover footer carried it), a Direct session's get_usage poll while the tab is shown, and the pace line.
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge, Settings } from '@shared/ipc/schema';
import { addressOf, compileAddressing } from '@shared/machine/address';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { UsageSnapshot } from '@shared/usage/types';
import { digest, remoteRow } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import { applyLaneAState, resetLaneAStore } from '../../stores/lane-a';
import { useReadLoads } from '../../widgets/read';
import { loadScenario } from '../../../../../test/support/scenario';
import { createWidgetBackend, fixtureLine, RESPONSES, type WidgetBackend } from '../../../../../test/support/widget-backend';
import { useGateway } from '../../gateway/store';
import { answerSwitch } from '../../gateway/switch-route';
import { panelHost } from '../../panel/host';
import { useSetup } from '../../sessions/store';
import { useSettings } from '../../stores/settings';
import { intent } from '../../test-support/setup-intents';
import { pageScenario } from '../../test-support/shell-stores';
import type { PanelToolContext } from '../../panel/tool';
import { rememberListedModels, useComposerStore, type ListedModel } from '../../stores/composer';
import { useSessions } from '../../stores/sessions';
import { useMachines } from '../../stores/machines';
import { useTranscriptStore, type TranscriptEntry } from '../../stores/transcript';
import { useUsage } from '../../stores/usage';
import { applyEvents, createState } from '../../transcript/model/reduce';
import { builder, tool } from '../../transcript/model/test-events';
import { sessionInfoTool } from '.';
import { RouteSwitch } from './RouteSwitch';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';
import { heldModel, resetModelRequests, useModelRequests, type HeldModel } from '../../widgets/model';
import { liveBindings } from '../../composer/frame/bindings';
import { accessibleText } from '../../test-support/accessible-text';
// E4a start
import { browserTab, T1, T2, T3 } from '../../test-support/browser';
import { browser, resetBrowser } from '../browser/store';
import { REL } from '../../test-support/relative-time';
// E4a end

const ROOT = join(__dirname, '../../../../..');
const READY_BARE = 'app-7412a115' as AppSessionId; // Settings idle probe: ready, idle, routed, auto
const READY = at(READY_BARE); // the page's
const scenario = loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json'));
const record = pageScenario(scenario).sessions.find((r) => r.appId === READY)!;
let backend: WidgetBackend;
// the backend's status of the session (main's, bare) as the page's store holds it
const pageStatus = (): EngineSessionStatus => compileAddressing(EngineSessionStatusSchema).lift(backend.status(READY_BARE), TEST_MACHINE) as EngineSessionStatus;

const snapshot: UsageSnapshot = {
  available: true, dataDir: '/x', readAt: '2026-09-29T07:36:17Z', error: null, drainTarget: 'u3', drainTargetIsManual: false,
  accounts: [
    { uuid: 'u1', email: '1@example.test', displayName: '1', planLabel: 'Max', rateLimitTier: null, needsReauthentication: false, lastSeenActive: null, pinnedSessionCount: 1, credentialOwnership: null, windows: { fiveHour: null, sevenDay: null, scoped: [] } },
    { uuid: 'u3', email: '3@example.test', displayName: '3', planLabel: 'Max', rateLimitTier: null, needsReauthentication: false, lastSeenActive: null, pinnedSessionCount: 8, credentialOwnership: null, windows: { fiveHour: null, sevenDay: null, scoped: [] } },
  ],
  pinsFor: { [record.engineSessionId!]: 'u1' }, gateway: null, codex: null, activity: null,
};

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: scenario.engine });
  window.maws = backend.bridge();
  useSessions.setState({ engine: new Map([[READY, pageStatus()]]), records: new Map([[READY, record]]), digests: new Map() });
  useUsage.getState().applySnapshot(snapshot);
});
afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() });
  useGateway.setState({ switching: new Map(), directLogin: new Map() }); // W2
  useSetup.setState({ intents: new Map(), phases: new Map(), invoking: new Set() }); // W2
  useSettings.setState({ state: null }); // W2
  useReadLoads.setState({ loads: new Map() }); // P2-A
  delete (window as { maws?: PreloadBridge }).maws;
});

const ctxOf = (appSessionId: AppSessionId | null, visible = true): PanelToolContext => ({
  appSessionId, session: appSessionId ? record : null, status: null, pinned: false, visible, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool,
  editorHost: { surface: 'panel', tabId: 'session-info:test' },
});
const mount = (ctx: PanelToolContext) => {
  const View = sessionInfoTool.render;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <View state={sessionInfoTool.createState({ appSessionId: ctx.appSessionId, session: ctx.session, instanceId: 'session-info:t', params: undefined })} ctx={ctx} />
    </QueryClientProvider>,
  );
};
// The value beside a key, with its note, as the accessibility tree keeps it (a tooltip's description waits hidden beside
// its value).
const valueOf = (label: string) => {
  const value = screen.getByText(label, { selector: 'dt' }).nextElementSibling;
  return value ? accessibleText(value) : '';
};
// UX wave U4a (decision 19), the word cut (T253): a value's tooltip, where it has one (the Main row's raw model id; where
// a value came from), on the value itself, which takes the keyboard and carries it as its description
const tipOf = (label: string) => {
  const owner = screen.getByText(label, { selector: 'dt' }).nextElementSibling?.querySelector<HTMLElement>('[tabindex="0"]');
  return owner ? descriptionOf(owner) : null;
};
const descriptionOf = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ') || null;
// The word cut (T252): every group folded to its head but Permissions and Usage; opens them all, for the rows they hold.
const unfold = () => {
  for (const head of screen.queryAllByRole('button', { expanded: false })) fireEvent.click(head);
};
const heads = () => screen.getAllByRole('heading', { level: 4 }).map((h) => [h.textContent, within(h).getByRole('button').getAttribute('aria-expanded')]);

describe('session info renders the six sections', () => {
  // The word cut (T252): each group's head is its disclosure; Permissions and Usage start open, a press opens another
  it('folds every group to its head but Permissions and Usage, and a press on a head opens it', async () => {
    mount(ctxOf(READY));
    expect(heads()).toEqual([['Engine', 'false'], ['Model', 'false'], ['Gateway', 'false'], ['Permissions', 'true'], ['Usage', 'true'], ['Hooks and MCP', 'false']]);
    expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Mode', 'Auto-mode lane', 'Rules', 'Cost']);
    fireEvent.click(within(screen.getByRole('heading', { name: 'Engine' })).getByRole('button'));
    expect(within(screen.getByRole('region', { name: 'Engine' })).getAllByRole('term')[0]!.textContent).toBe('Version');
    const permissions = within(screen.getByRole('heading', { name: 'Permissions' })).getByRole('button');
    const body = document.getElementById(permissions.getAttribute('aria-controls')!)!;
    expect(body.hasAttribute('inert')).toBe(false);
    fireEvent.click(permissions);
    expect(permissions.getAttribute('aria-expanded')).toBe('false');
    // while its close runs, the closing body is still drawn but out of the keyboard's and the pointer's reach
    expect(body.isConnected).toBe(true);
    expect(body.hasAttribute('inert')).toBe(true);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Permissions' })).queryAllByRole('term')).toEqual([])); // after the close's motion
  });

  it('Engine, Model, Gateway, Permissions, Usage, Hooks and MCP over a routed scenario session', async () => {
    mount(ctxOf(READY));
    unfold();
    for (const title of ['Engine', 'Model', 'Gateway', 'Permissions', 'Usage', 'Hooks and MCP']) expect(screen.getByRole('region', { name: title })).toBeTruthy();
    const labels = screen.getAllByRole('term').map((t) => t.textContent);
    // the word cut: no Browser tabs row while no page is loaded (T540), no Context and Usage rows (P176)
    expect(labels).toEqual(['Version', 'Binary', 'MAWS tools', 'Question tool' /* board ticket 421 */, 'Session id', 'Held by' /* W7 */, 'Process tree', 'Memory budget' /* C12 */, 'Main', 'Subagents', 'Route', 'Account', 'Tool search', 'Mode', 'Auto-mode lane', 'Rules', 'Cost', 'Hooks', 'MCP']);
    expect(valueOf('Version')).toBe('2.1.283'); // W13: the session's own, no pin note
    expect(valueOf('Binary')).toBe('~/.local/share/claude/versions/2.1.283'); // W13: the file it was spawned from, not today's setting
    expect(valueOf('Session id')).toBe(record.engineSessionId);
    expect([valueOf('MAWS tools'), valueOf('Question tool')]).toEqual(['Artifacts, Documents, Dashboards, Auxiliary', 'MAWS']); // board ticket 421: no set recorded, the full set
    // UX wave U4a (decision 19): before any selector has listed the engine's models, the chip's name from the route's
    // catalogue (`engine.models`), as the chip reads it; the raw id as its title
    await waitFor(() => expect(valueOf('Main')).toBe('Sonnet 5'));
    expect(tipOf('Main')).toBe('claude-sonnet-5[1m]');
    const routeCatalogue = (fixtureLine(ROOT, RESPONSES.list_models) as { models: ListedModel[] }).models; // the backend's engine.models
    expect(liveBindings(useSessions.getState().engine.get(READY)!, record, { modelNames: routeCatalogue }).model.label).toBe('Sonnet 5'); // the chip, before any menu
    expect(valueOf('Subagents')).toBe("each agent's own, else Main"); // W3: no "engine default"
    expect(valueOf('Route')).toBe('Gateway · http://127.0.0.1:8641Switch to Direct…Back to the machine’s own…'); // W2: the switch; P5 O7 M9: and back; the word cut (T256)
    expect(valueOf('Account')).toBe('1@example.test · pinned'); // T259
    expect(valueOf('Tool search')).toBe('on'); // P163
    expect(valueOf('Mode')).toBe('Auto'); // T253: where it came from is its tooltip
    expect(tipOf('Mode')).toBe('effective, from the init frame');
    // the stores first, the reads as they answer
    // C3 has not read the row for this scenario status; Session info's own get_status answer (auto-routed seq 145) has;
    // the word cut (T254): the lane in a word, its sentence the tooltip
    await waitFor(() => expect(valueOf('Auto-mode lane')).toBe('Server'));
    expect(tipOf('Auto-mode lane')).toBe('Server · reviews ride on the main request · no charge · model chosen server-side');
    expect(backend.calls.filter((c) => c.command === 'session.getContextUsage')).toEqual([]); // P176: nothing reads the context here
    await waitFor(() => expect(valueOf('Rules')).toMatch(/^1 allow · 1 ask · 0 deny · 0 session grants/));
    await waitFor(() => expect(valueOf('Hooks')).toBe('1 settings hook · 0 plugin hooks'));
    await waitFor(() => expect(valueOf('MCP')).toMatch(/^3 connected · plugin:ptc:ptc \(stdio\), .*openaiDeveloperDocs \(http\)/));
    expect(within(screen.getByRole('region', { name: 'Permissions' })).getByRole('button', { name: '/permissions' })).toBeTruthy();
  });

  // The word cut (P176, T264): the context and the usage windows are the context ring's and the usage displays', so the
  // Usage group reads the cost alone (and the pace when a window runs short), and nothing reads the context here.
  it('keeps the cost in Usage, in its short form, and reads no context of its own', async () => {
    const digest = { appSessionId: READY, context: { percent: 21.4, totalTokens: 42_812, maxTokens: 200_000, autoCompactThreshold: 167_000 }, cost: { totalUsd: 1.2, sinceSeenUsd: 0.3 } };
    useSessions.setState({ digests: new Map([[READY, digest as never]]) });
    mount(ctxOf(READY));
    expect(within(screen.getByRole('region', { name: 'Usage' })).getAllByRole('term').map((t) => t.textContent)).toEqual(['Cost']);
    expect(valueOf('Cost')).toBe('$1.20 · $0.30 new');
    await waitFor(() => expect(valueOf('Rules')).toMatch(/^1 allow/)); // the other reads answered meanwhile
    expect(backend.calls.filter((c) => c.command === 'session.getContextUsage')).toEqual([]);
    unfold();
    // UX wave U4a (decision 19): the Main row names the model from the route's catalogue, as the chip does (the lane's
    // entry still reads the listed models only)
    await waitFor(() => expect(backend.calls.filter((c) => c.command === 'engine.models')).toHaveLength(1));
  });

  // Whole-branch review: after a set_model the engine accepted and before the next init frame, the Main row names the
  // requested model, pending in the model widget's words, as the lane does; once the frame resolves it, the resolved id.
  it('names the requested model as pending until an init frame resolves it, agreeing with the lane', async () => {
    const catalogue = (fixtureLine(ROOT, RESPONSES.list_models) as { models: ListedModel[] }).models;
    rememberListedModels(READY, catalogue);
    const status = pageStatus();
    useSessions.setState({ engine: new Map([[READY, { ...status, model: { requested: 'claude/astra', resolved: 'claude-sonnet-5[1m]' } }]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Main')).toMatch(/^astra( [A-Z][a-z]+( high)?)? · setting…$/); // the word cut (C39): the model menu's pending word, a state at rest
    expect(tipOf('Main')).toBe('claude/astra');
    expect(valueOf('Auto-mode lane')).toBe('Local'); // T254
    expect(tipOf('Auto-mode lane')).toMatch(/^Local \(expected\)/);
    cleanup();
    useSessions.setState({ engine: new Map([[READY, { ...status, model: { requested: 'sonnet', resolved: 'claude-sonnet-5[1m]' } }]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Main')).not.toContain('setting…'); // the alias resolved: confirmed
    expect(valueOf('Main')).toMatch(/^Sonnet 5/);
    expect(tipOf('Main')).toBe('claude-sonnet-5[1m]');
    useComposerStore.setState({ models: new Map() });
  });

  // P2-F wave S (S-chip; the fixer's note): the row marks a request pending by the chip's rule (`modelAsk`) over the
  // request this renderer holds, so it sees an explicit Default and a choice the session is still starting for, and it
  // reads pending exactly when the composer's chip does.
  describe('the Main row over the request this renderer holds, as the composer’s chip reads it', () => {
    const PENDING = 'setting…';
    const chipText = (status: EngineSessionStatus) => {
      const catalogue = (fixtureLine(ROOT, RESPONSES.list_models) as { models: ListedModel[] }).models;
      return liveBindings(status, record, { models: catalogue, effort: status.effort, asked: heldModel(useModelRequests.getState(), READY, status) ?? null }).model.label;
    };
    afterEach(() => {
      resetModelRequests();
      useComposerStore.setState({ models: new Map() });
    });
    const cases: { name: string; held: HeldModel | null; model: EngineSessionStatus['model']; main: RegExp; pending: boolean }[] = [
      // the catalogue's Default runs Opus (auto-routed seq 143)
      { name: 'an explicit Default with nothing reported yet', held: { value: null, starting: false, basis: null, resolved: null }, model: { requested: null, resolved: null }, main: /^Opus 5\.5/, pending: true },
      { name: 'an explicit Default while Sonnet still runs', held: { value: null, starting: false, basis: 'sonnet', resolved: 'claude-sonnet-5[1m]' }, model: { requested: null, resolved: 'claude-sonnet-5[1m]' }, main: /^Opus 5\.5/, pending: true },
      { name: 'a choice of the model last reported, its start not through yet', held: { value: 'sonnet', starting: true, basis: null, resolved: null }, model: { requested: null, resolved: 'claude-sonnet-5[1m]' }, main: /^Sonnet 5/, pending: true },
      { name: 'an explicit Default the engine runs', held: { value: null, starting: false, basis: 'sonnet', resolved: 'claude-opus-5-5[1m]' }, model: { requested: null, resolved: 'claude-opus-5-5[1m]' }, main: /^Opus 5\.5/, pending: false },
      { name: 'no request held, the reported model', held: null, model: { requested: 'sonnet', resolved: 'claude-sonnet-5[1m]' }, main: /^Sonnet 5/, pending: false },
    ];
    it.each(cases)('$name', ({ held, model, main, pending }) => {
      const catalogue = (fixtureLine(ROOT, RESPONSES.list_models) as { models: ListedModel[] }).models;
      rememberListedModels(READY, catalogue);
      const status = { ...pageStatus(), model };
      useSessions.setState({ engine: new Map([[READY, status]]) });
      if (held) useModelRequests.setState({ model: new Map([[READY, held]]) });
      mount(ctxOf(READY));
      unfold();
      expect(valueOf('Main')).toMatch(main);
      expect(valueOf('Main').endsWith(PENDING)).toBe(pending);
      expect(chipText(status)).toBe(valueOf('Main').replace(` · ${PENDING}`, '')); // the chip's words
      // the composer's chip over the same status and the same held request
      const chip = liveBindings(status, record, { models: catalogue, asked: heldModel(useModelRequests.getState(), READY, status) ?? null }).model;
      expect(chip.requested).toBe(pending);
    });
  });

  it('counts the reviews only while the transcript holds rows for the session', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('a', 'Bash', { command: 'ls' });
    b.emit('tool.safeguard', { toolUseId: tool('a'), verdict: 'flagged', lane: 'server' });
    const state = applyEvents(createState(null, null), b.events);
    const entry = (rows: unknown[]) => ({ state, rows, phase: 'live', error: null, following: true, working: false, clock: null, jump: null }) as unknown as TranscriptEntry;
    useTranscriptStore.setState({ entries: { [READY]: entry([{}]) } });
    mount(ctxOf(READY));
    await waitFor(() => expect(valueOf('Auto-mode lane')).toBe('Server · 1 reviewed · 1 flagged')); // the word cut (T255)
    cleanup();
    useTranscriptStore.setState({ entries: { [READY]: entry([]) } });
    mount(ctxOf(READY));
    await waitFor(() => expect(valueOf('Auto-mode lane')).toBe('Server'));
    useTranscriptStore.setState({ entries: {} });
  });

  it('names the overrides when the launch passed some, and the subagent model chosen at launch', () => {
    useSessions.setState({ engine: new Map([[READY, { ...pageStatus(), subagentModel: 'haiku', modelOverrides: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5' } }]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Subagents')).toBe('haiku'); // the word cut (T253): where each came from is its tooltip
    expect(tipOf('Subagents')).toBe('CLAUDE_CODE_SUBAGENT_MODEL, chosen at launch');
    expect(valueOf('Overrides')).toBe('ANTHROPIC_DEFAULT_OPUS_MODEL → claude-opus-5-5');
    expect(tipOf('Overrides')).toBe('passed through from your shell');
  });

  it("a direct session reads the engine's own login from its get_status (routing-flag-override seq 12)", async () => {
    const direct: EngineSessionStatus = { ...pageStatus(), gateway: { mode: 'direct', baseUrl: null, verified: 'direct', autoModeServer: 'enabled', localLane: null } };
    useSessions.setState({ engine: new Map([[READY, direct]]) });
    backend.script('session.getStatus', () => fixtureLine(ROOT, 'pass2/routing-flag-override#12'));
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect(valueOf('Route')).toBe('Direct · Expired — log in againSwitch to gateway…Back to the machine’s own…')); // W2: the switch; the word cut (T256)
    expect(valueOf('Email')).toBe('owner@redacted.invalid');
    expect(valueOf('Tool search')).toBe('off');
    expect(screen.queryByText('Account', { selector: 'dt' })).toBeNull();
  });

  // P5 O7 M9: the machine's own route names what the machine reached (ClaudeUsage, the login, the host), never a mismatch
  it('names what a session on the machine’s own route reached: ClaudeUsage, the Anthropic login, or the host', async () => {
    const onMachine = (observed: NonNullable<EngineSessionStatus['gateway']['observed']>, mode: 'gateway' | 'direct'): EngineSessionStatus => ({
      ...pageStatus(),
      gateway: { mode, baseUrl: observed.baseUrl, verified: mode === 'gateway' ? 'routed' : 'direct', autoModeServer: 'enabled', localLane: null, route: 'machine', observed },
    });
    useSessions.setState({ engine: new Map([[READY, onMachine({ kind: 'claudeusage', baseUrl: 'http://127.0.0.1:8641' }, 'gateway')]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Route')).toBe('The machine’s own · ClaudeUsage relay · http://127.0.0.1:8641Switch to gateway…Switch to Direct…');
    expect(valueOf('Account')).toBe('1@example.test · pinned');
    expect(valueOf('Tool search')).toBe('as the machine’s settings set it');
    cleanup();

    useSessions.setState({ engine: new Map([[READY, onMachine({ kind: 'login', baseUrl: null, login: 'Claude Max', organization: 'Acme' }, 'direct')]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Route')).toBe('The machine’s own · Anthropic login · Claude MaxSwitch to gateway…Switch to Direct…');
    expect(valueOf('Organization')).toBe('Acme');
    expect(screen.queryByText('Account', { selector: 'dt' })).toBeNull();
    cleanup();

    useSessions.setState({ engine: new Map([[READY, onMachine({ kind: 'host', baseUrl: 'https://llm.example.test/v1' }, 'direct')]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Route')).toBe('The machine’s own · llm.example.testSwitch to gateway…Switch to Direct…');
    expect(valueOf('Route')).not.toMatch(/unverified|match/);
    expect(screen.queryByText('Account', { selector: 'dt' })).toBeNull();
  });

  it('reads nothing while the tab is hidden, and says what to do without a session', async () => {
    mount(ctxOf(READY, false));
    unfold();
    await new Promise((r) => setTimeout(r, 30));
    expect(backend.calls.filter((c) => c.command.startsWith('session.'))).toEqual([]);
    expect(valueOf('Route')).toBe('Gateway · http://127.0.0.1:8641Switch to Direct…Back to the machine’s own…'); // the stores render at once
    cleanup();
    mount(ctxOf(null));
    expect(screen.getByText('Open a session to see its details')).toBeTruthy();
  });
});

// P2-A start (2026-10-09; X17): with no live process the sections show what the engine last reported, when each was
// reported its tooltip (the word cut, T253), and a dash for a session MAWS never ran (P174); the record's requested
// values are never shown as observed, and no engine read runs
describe('session info of a session with no live process', () => {
  const ago = (ms: number) => new Date(Date.now() - ms - 60_000).toISOString();
  const facts = (over: Record<string, unknown>) => ({
    version: 1, appSessionId: READY_BARE, engineSessionId: null, writtenAt: ago(0), source: 'journal', launches: ['L1'],
    engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true, ...over,
  });
  const offline = () => useSessions.setState({ engine: new Map(), records: new Map([[READY, record]]), digests: new Map() });

  it('gives the observed model, effort, mode, output style and plugin count when each was reported as its tooltip', async () => {
    offline();
    const days = ago(2 * 86_400_000);
    const hours = ago(3 * 3_600_000);
    backend.script('session.observedFacts', () =>
      facts({
        model: { value: 'claude-haiku-4-5-20251001', at: days, launchId: 'L1' }, effort: { value: 'high', at: hours, launchId: 'L1' }, mode: { value: 'plan', at: hours, launchId: 'L1' },
        outputStyle: { value: 'Explanatory', at: days, launchId: 'L1' }, plugins: { value: { plugins: [{ name: 'p', path: '/p', source: null, version: null }], errors: [], warnings: [] }, at: days, launchId: 'L1' },
        contextUsage: { value: { percent: 21.4, totalTokens: 42_812, maxTokens: 200_000, autoCompactThreshold: 167_000 }, at: hours, launchId: 'L1' },
      }),
    );
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect(valueOf('Main')).toBe('Haiku 4.5'));
    expect(tipOf('Main')).toBe(`claude-haiku-4-5-20251001 · Last observed ${REL.ago(2, 'day')}`);
    expect([valueOf('Effort'), tipOf('Effort')]).toEqual(['High', `Last observed ${REL.ago(3, 'hour')}`]); // its own age, not the model's
    expect([valueOf('Output style'), tipOf('Output style')]).toEqual(['Explanatory', `Last observed ${REL.ago(2, 'day')}`]);
    expect([valueOf('Plugins'), tipOf('Plugins')]).toEqual(['1 loaded', `Last observed ${REL.ago(2, 'day')}`]);
    expect([valueOf('Mode'), tipOf('Mode')]).toEqual(['Plan', `Last observed ${REL.ago(3, 'hour')}`]);
    expect(screen.queryByText('Context', { selector: 'dt' })).toBeNull(); // P176
    expect(screen.queryByText(/Not running in this app/)).toBeNull();
    expect(backend.calls.filter((c) => c.command !== 'session.observedFacts' && c.command.startsWith('session.get'))).toEqual([]);
  });

  // The right sidebar's design (2026-12-23): what is not known leaves its rows for one line that says why, by session
  const notKnown = () => document.querySelector<HTMLElement>('[data-info-unknown]');
  const dashes = () => screen.queryAllByRole('definition').filter((value) => value.textContent?.startsWith('—'));

  it('names in one line what a session MAWS never ran has not told, never a dash nor the record’s defaults', async () => {
    offline();
    backend.script('session.observedFacts', () => null);
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect(notKnown()?.dataset.infoUnknown).toBe('neverRun'));
    for (const name of ['model', 'effort', 'output style', 'plugins', 'permission mode', 'MCP servers']) expect(notKnown()!.textContent).toContain(name);
    for (const label of ['Main', 'Effort', 'Output style', 'Plugins', 'Mode', 'MCP']) expect(screen.queryByText(label, { selector: 'dt' })).toBeNull();
    expect(dashes()).toEqual([]);
    expect(valueOf('Rules')).toMatch(/^not read yet/); // its action opens the rules, so the row stays
    expect(screen.queryByText('Not observed yet')).toBeNull();
  });

  it('says what the transcript of a session MAWS never ran holds, and leaves out what no terminal reports', async () => {
    offline();
    const terminal = { ...record, holder: { kind: 'none' as const }, engineVersion: null };
    useSessions.setState({ records: new Map([[READY, terminal]]), digests: new Map([[READY, digest(READY, { cost: { totalUsd: 4.5, sinceSeenUsd: 0 } })]]) });
    const written = <T,>(value: T) => ({ value, at: ago(3 * 3_600_000), launchId: 'transcript' });
    backend.script('session.observedFacts', () => facts({ launches: [], engineVersion: written('2.1.357'), model: written('claude-opus-5-6[1m]'), effort: written('high'), mode: written('plan') }));
    mount(ctxOf(READY));
    await waitFor(() => expect(valueOf('Mode')).toBe('Plan'));
    unfold();
    expect(['Version', 'Main', 'Effort', 'Cost'].map(valueOf)).toEqual(['2.1.357', 'Opus 5.6', 'High', '$4.50']);
    expect(tipOf('Version')).toBe(`Last observed ${REL.ago(3, 'hour')}`);
    expect(notKnown()?.dataset.infoUnknown).toBe('neverRun'); // what a transcript can say and this one does not
    expect(notKnown()?.textContent).toMatch(/: output style\.$/);
    expect(screen.queryAllByText('—')).toEqual([]);
    expect(screen.queryByText('Process tree', { selector: 'dt' })).toBeNull();
  });

  it('says that the terminal running a session does not tell them, and that a failed read could not be read', async () => {
    offline();
    useSessions.setState({ records: new Map([[READY, { ...record, holder: { kind: 'terminal', pid: 4711 } }]]) });
    backend.script('session.observedFacts', () => null);
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect(notKnown()?.dataset.infoUnknown).toBe('terminal'));
    expect(notKnown()!.textContent).toContain('permission rules');
    expect(dashes()).toEqual([]);
    cleanup();
    useSessions.setState({ records: new Map([[READY, record]]) });
    backend.script('session.observedFacts', () => {
      throw new Error('unreadable');
    });
    mount(ctxOf(READY));
    await waitFor(() => expect(notKnown()?.dataset.infoUnknown).toBe('failed'));
  });

  it('names the model and effort a terminal session reports, over what MAWS last observed', async () => {
    offline();
    useSessions.setState({ records: new Map([[READY, { ...record, holder: { kind: 'terminal', pid: 4711 } }]]) });
    backend.script('session.observedFacts', () => facts({ model: { value: 'claude-haiku-4-5-20251001', at: ago(0), launchId: 'L1' }, effort: { value: 'high', at: ago(0), launchId: 'L1' } }));
    applyLaneAState(READY, laneAState(READY, { model: 'claude-opus-5-5', effort: 'low' }));
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect([valueOf('Main'), valueOf('Effort')]).toEqual(['Opus 5.5', 'Low']));
    resetLaneAStore();
  });

  // M3: the Refresh is the owner's gesture; opening the tab starts nothing
  it('offers Refresh, which acquires the session for a read; opening it acquired nothing', async () => {
    offline();
    backend.script('session.observedFacts', () => null);
    mount(ctxOf(READY));
    await waitFor(() => expect(backend.calls.some((c) => c.command === 'session.observedFacts')).toBe(true));
    const acquires = () => backend.calls.filter((c) => c.command === 'session.acquire').map((c) => c.input);
    expect(acquires()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Start the session to refresh this' }));
    await waitFor(() => expect(acquires()).toEqual([{ appSessionId: READY_BARE, reason: 'read' }]));
  });

  // M3 review (§10 Q7, acceptance 6): a terminal holding the session: its facts read-only, the holder's actions in place of Refresh
  it('a session a terminal holds names the holder and offers its actions where Refresh would be, starting nothing', async () => {
    useSessions.setState({ engine: new Map(), records: new Map([[READY, { ...record, holder: { kind: 'terminal', pid: 4711 } }]]), digests: new Map([[READY, digest(READY, { availability: 'foreign_held' })]]) });
    backend.script('session.observedFacts', () => null);
    mount(ctxOf(READY));
    unfold();
    await waitFor(() => expect(backend.calls.some((c) => c.command === 'session.observedFacts')).toBe(true));
    expect(screen.getByText('Held by terminal · 4711')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take over here' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fork a copy' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start the session to refresh this' })).toBeNull();
    expect(backend.calls.filter((c) => c.command === 'session.acquire')).toEqual([]);
  });
});
// P2-A end

// W2 (C3; §5.5 as amended 2026-10-01): the status line is gone, so what only its usage popover's footer offered lives here.
describe('the route switch and the Direct poll, re-homed from the status line', () => {
  const settingsWith = (gateway: Partial<Settings['gateway']>) => useSettings.setState({ state: { settings: { ...SETTINGS_DEFAULTS_V21, gateway: { ...SETTINGS_DEFAULTS_V21.gateway, ...gateway } }, resolvedTheme: 'light' } as never });
  const route = () => {
    unfold();
    return screen.getByText('Route', { selector: 'dt' }).nextElementSibling as HTMLElement;
  };

  // P5 O7 M8: the switch's restart (`session.stop`) is declared not offered on another machine (REMOTE_UNAVAILABLE): the
  // button is greyed with the declared words; board ticket 815: it keeps Tab, its reason its description, and a press
  // starts no switch
  it('greys the switch for a session on another machine, with the declared reason', () => {
    const remote = addressOf(OTHER_MACHINE, READY_BARE);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, READY_BARE), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
    try {
      render(<RouteSwitch appSessionId={remote} targets={['direct']} />);
      const button = screen.getByRole('button', { name: 'Switch to Direct…', description: REMOTE_UNAVAILABLE['session.stop'] });
      expect([button.getAttribute('aria-disabled'), button.hasAttribute('disabled')]).toEqual(['true', false]);
      fireEvent.click(button);
      expect(useGateway.getState().switching.get(remote)).toBeUndefined();
    } finally {
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    }
  });

  it('a routed session’s Route offers Switch to Direct…, which opens the switch’s confirm', async () => {
    mount(ctxOf(READY));
    fireEvent.click(within(route()).getByRole('button', { name: 'Switch to Direct…' }));
    await vi.waitFor(() => expect(useGateway.getState().switching.get(READY)).toMatchObject({ phase: 'confirming', confirm: expect.anything() }));
    expect(answerSwitch(READY, null)).toBe(true);
  });

  it('offerDirect false hides Switch to Direct…; while the switch reads the status it says so and holds the button', () => {
    settingsWith({ offerDirect: false });
    mount(ctxOf(READY));
    expect(within(route()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Back to the machine’s own…']); // P5 O7 M9: the way back stays
    cleanup();
    settingsWith({});
    useGateway.setState({ switching: new Map([[READY, { target: 'direct', phase: 'confirming', confirm: null, error: null }]]) });
    mount(ctxOf(READY));
    expect(within(route()).getByRole('status').textContent).toBe('Checking the session…');
    expect((within(route()).getByRole('button', { name: 'Switch to Direct…' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a failed switch says why and offers the retry; a session held elsewhere says where to switch it instead', () => {
    useGateway.setState({ switching: new Map([[READY, { target: 'direct', phase: 'failed', confirm: null, error: 'The process could not be stopped · gone' }]]) });
    mount(ctxOf(READY));
    expect(within(route()).getByRole('alert').textContent).toBe('The process could not be stopped · gone');
    expect(within(route()).getByRole('button', { name: 'Retry · Switch to Direct…' })).toBeTruthy();
    cleanup();
    useGateway.setState({ switching: new Map() });
    useSessions.setState({ records: new Map([[READY, { ...record, holder: { kind: 'terminal', pid: 7 } as never }]]) });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Route')).toBe('Gateway · http://127.0.0.1:8641 · Held by a terminal · switch it there');
    expect(within(route()).queryByRole('button')).toBeNull();
  });

  it('a session whose first launch is still under C10’s setup offers no restart: its route is the intent’s', () => {
    useSessions.setState({ engine: new Map(), records: new Map([[READY, { ...record, gateway: { ...record.gateway, routed: null } }]]) });
    useSetup.setState({ intents: new Map([[READY, intent({ appSessionId: READY })]]) });
    mount(ctxOf(READY));
    expect(within(route()).queryByRole('button')).toBeNull();
    cleanup();
    useSetup.setState({ intents: new Map() });
    mount(ctxOf(READY)); // an exited session whose route was never recorded: both, as the footer offered them
    expect(within(route()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Switch to gateway…', 'Switch to Direct…', 'Back to the machine’s own…']);
  });

  it('a Direct session’s get_usage is read while the tab is shown, and not while it is hidden', async () => {
    const direct: EngineSessionStatus = { ...pageStatus(), gateway: { mode: 'direct', baseUrl: null, verified: 'direct', autoModeServer: 'enabled', localLane: null } };
    useSessions.setState({ engine: new Map([[READY, direct]]) });
    mount(ctxOf(READY, false));
    await new Promise((r) => setTimeout(r, 30));
    expect(backend.calls.filter((c) => c.command === 'session.getUsage')).toEqual([]);
    cleanup();
    mount(ctxOf(READY));
    await waitFor(() => expect(backend.calls.filter((c) => c.command === 'session.getUsage').length).toBeGreaterThan(0));
    await waitFor(() => expect(useUsage.getState().direct.get(READY)).toBeTruthy());
  });
});

// E4a start: the Browser tabs row under Memory budget (E4a execution document, Design §12): the app's loaded pages from
// the browser store, any session's, with their sampled weight, outside the engine budget.
describe('session info names the browser’s loaded pages', () => {
  afterEach(() => resetBrowser());

  it('draws no row with none loaded, then the loaded tabs across sessions with the sum of their sampled working sets', () => {
    mount(ctxOf(READY));
    unfold();
    expect(screen.queryByText('Browser tabs', { selector: 'dt' })).toBeNull(); // the word cut (T540)
    cleanup();
    const other = at('app-other' as AppSessionId);
    browser.setState({
      sessions: new Map([
        [READY, { tabs: [browserTab(T1, READY, { memoryKiB: 300 * 1024 }), browserTab(T2, READY, { suspended: true, memoryKiB: null })], selected: T1 }],
        [other, { tabs: [browserTab(T3, other, { memoryKiB: 112 * 1024 })], selected: T3 }],
      ]),
    });
    mount(ctxOf(READY));
    unfold();
    expect(valueOf('Browser tabs')).toBe('2 loaded · 412 MB'); // T539
    expect(tipOf('Browser tabs')).toBe('outside the engine budget'); // P162
  });
});
// E4a end

// P5 O9 M9 (fix wave 1): another machine's terminal session (a listed lane A row, no record here) shows what this
// device can't do to it, each with the reason its controls port gives (Q2: in place, never missing).
describe('session info for another machine’s terminal session', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
  const LINK: NonNullable<LaneAState['link']> = { state: 'up', refusal: null, carrier: 'direct', member: 'm', clientClass: 'native-mac', rights: [], reason: null };
  afterEach(() => {
    resetLaneAStore();
    useSessions.setState({ listed: new Map() });
    useMachines.getState().applyRoster([]);
  });

  // 2026-11-06: an endpoint that lists no `rl2.agent-scope` (an older MAWS there) withholds a subagent's own rows, named
  // by the machine to update; one that lists it carries them (no gap)
  const machine = (capabilities: string[]) => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-06T00:00:00Z', generation: 1, carrier: 'relay', capabilities }]);

  it('lists the remote gaps under Not available here, each with its reason', () => {
    machine(['rl2.feeds']);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], turn: { running: true, unknown: false } }));
    mount({ ...ctxOf(REMOTE), session: null });
    // the word cut (T266): folded to its head, the count beside it
    const head = within(screen.getByRole('heading', { name: /^Not available here/ })).getByRole('button', { expanded: false });
    expect(head.textContent).toMatch(/^Not available here\d+$/);
    expect(within(head).getByRole('img').getAttribute('aria-label')).toMatch(/^\d+ not available$/);
    fireEvent.click(head);
    const unavailable = screen.getByRole('region', { name: 'Not available here' });
    const rows = within(unavailable).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(rows).toEqual(expect.arrayContaining([
      ['Subagent rows', LANE_A_WORDS.remoteSubagentRows('mini')],
      ['Stop a background shell', LANE_A_WORDS.remoteStopTask],
      ['Take over in MAWS', LANE_A_WORDS.remoteTakeOver],
      ['Reopen', LANE_A_WORDS.remoteReopen],
      ['Attachments', LANE_A_WORDS.remoteMedia],
    ]));
    cleanup();
    machine(['rl2.feeds', 'rl2.agent-scope']);
    mount({ ...ctxOf(REMOTE), session: null });
    unfold();
    const terms = within(screen.getByRole('region', { name: 'Not available here' })).getAllByRole('term').map((term) => term.textContent);
    expect(terms).not.toContain('Subagent rows');
    expect(terms).toContain('Take over in MAWS');
  });

  it('says its machine is away while it is, in place of what only that machine knows', () => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', since: '2026-11-06T00:00:00Z', generation: 1, carrier: 'relay', capabilities: [] }]);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    mount({ ...ctxOf(REMOTE), session: null });
    expect(document.querySelector('[data-standing="away"]')?.textContent).toContain('mini is offline');
  });

  // sminos 1.27.14: its bridge's status read says the mode the session last reported
  it('names the mode the session reported, with how long ago, and that none was before it reports one', () => {
    const rowsOf = () => within(screen.getByRole('region', { name: 'Permissions' })).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    useSessions.setState({ listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: REMOTE }]]) });
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [] }));
    mount({ ...ctxOf(REMOTE), session: null });
    expect(rowsOf()).toEqual([['Mode', `${LANE_A_WORDS.modeNotReported} · ${LANE_A_WORDS.mode}`]]);
    cleanup();
    applyLaneAState(REMOTE, laneAState(REMOTE, { engineSessionId: 'eng-r', link: LINK, acts: [], mode: { mode: 'plan', at: Date.now() - 5 * 60_000 - 5_000, from: 'UserPromptSubmit' } }));
    mount({ ...ctxOf(REMOTE), session: null });
    expect(rowsOf()).toEqual([['Mode', `Plan · Reported ${REL.ago(5, 'minute')}`]]);
  });
});
