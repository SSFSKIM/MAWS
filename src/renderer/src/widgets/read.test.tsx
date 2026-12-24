import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, fixtureLine, WidgetBackendError, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { forgetOffers, heardRefusal, resetRemoteSurfaces } from '../artifacts/remote-surfaces';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { record, remoteRow } from '../../../../test/support/builders';
import { trustState } from '../test-support/setup-intents';
import { useEngineRead, useReadLoads } from './read';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const BARE = 'app-7412a115' as AppSessionId;
const ID = at(BARE);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;
let client: QueryClient;

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  window.maws = backend.bridge();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: unknown }).maws;
  useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() });
  useReadLoads.setState({ loads: new Map() });
});

const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const reads = (command: string) => backend.calls.filter((c) => c.command === command).length;

describe('useEngineRead', () => {
  // M4: Session info holds its reads while its tab is hidden and repeats them every 30 s while it is shown.
  it('holds the read while not enabled, and repeats it at the interval while enabled', async () => {
    let enabled = false;
    const { result, rerender } = renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }, { enabled, refetchIntervalMs: 40 }), { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 60));
    expect(reads('session.getSandboxDialog')).toBe(0);
    expect(result.current.state).toBe('loading');
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...lifted(backend.status(BARE)), engineState: 'running' } }, TEST_MACHINE));
    await new Promise((r) => setTimeout(r, 10));
    expect(reads('session.getSandboxDialog'), 'a status move while held reads nothing').toBe(0);
    enabled = true;
    rerender();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    await waitFor(() => expect(reads('session.getSandboxDialog')).toBeGreaterThanOrEqual(3));
    enabled = false;
    rerender();
    const held = reads('session.getSandboxDialog');
    await new Promise((r) => setTimeout(r, 100));
    expect(reads('session.getSandboxDialog')).toBe(held);
  });

  // C11 M6, live: /diff opened seconds after a turn that wrote a file showed the cached `0 files`: its read was fresh by
  // age but answered before the turn. A read answered before the session's latest event is read again on open.
  it('reads again on open when the session had events since the cached answer, and not when it had none', async () => {
    const first = renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(first.result.current.state).toBe('ready'));
    first.unmount();
    const again = renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }), { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(reads('session.getSandboxDialog'), 'nothing moved: the fresh answer serves').toBe(1);
    again.unmount();
    // a turn came and went: the facts MOVES_READS compares are where they were, the event seq is not
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...lifted(backend.status(BARE)), lastEventSeq: lifted(backend.status(BARE)).lastEventSeq + 12 } }, TEST_MACHINE));
    renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(reads('session.getSandboxDialog')).toBe(2));
  });

  it('a status move while a refetch is in flight joins that refetch: it is never cancelled and asked again', async () => {
    const { result } = renderHook(() => useEngineRead('session.getWorkspaceDiff', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    const answers: ((value: unknown) => void)[] = [];
    backend.script('session.getWorkspaceDiff', () => new Promise((resolve) => answers.push(resolve)));
    const move = () => {
      backend.emitTurnStarted(BARE);
      act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: lifted(backend.status(BARE)) }, TEST_MACHINE));
    };
    move(); // the first move refetches
    await waitFor(() => expect(reads('session.getWorkspaceDiff')).toBe(2));
    move(); // the second arrives while that refetch is unanswered
    await new Promise((r) => setTimeout(r, 10));
    expect(reads('session.getWorkspaceDiff')).toBe(2);
    await act(async () => answers.forEach((answer) => answer(fixtureLine(ROOT, 'reads#81'))));
    expect(result.current.state).toBe('ready');
  });

  it('refetches when the session status moves, not when an unrelated field changes', async () => {
    const { result } = renderHook(() => useEngineRead('session.getWorkspaceDiff', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...lifted(backend.status(BARE)), memory: { rssKiB: 1, treeRssKiB: 2, sampledAt: 'x' } } }, TEST_MACHINE));
    await new Promise((r) => setTimeout(r, 10));
    expect(reads('session.getWorkspaceDiff')).toBe(1);
    const turnId = backend.emitTurnStarted(BARE);
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: lifted(backend.status(BARE)) }, TEST_MACHINE));
    await waitFor(() => expect(reads('session.getWorkspaceDiff')).toBe(2));
    expect(turnId).toBeTruthy();
  });

  it("refetches when an operation naming the session completes, and not for another session's", async () => {
    const { result } = renderHook(() => useEngineRead('session.mcpStatus', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    const done = { opId: 'op-1', command: 'session.mcpReconnect' as const, late: false, outcome: { ok: true as const, value: null } };
    act(() => backend.emitOperation({ ...done, appSessionId: 'app-other' as AppSessionId }));
    await new Promise((r) => setTimeout(r, 10));
    expect(reads('session.mcpStatus')).toBe(1);
    act(() => backend.emitOperation({ ...done, appSessionId: BARE }));
    await waitFor(() => expect(reads('session.mcpStatus')).toBe(2));
  });

  // P5 O7 M8 ("An older peer"): a read a session's machine was heard refusing `not-offered` is not asked again: the
  // widget says the machine doesn't offer it, by name, until that machine's feed opens again
  it('reads nothing a session’s machine was heard not offering, and says so by the machine’s name', async () => {
    const remote = addressOf(OTHER_MACHINE, BARE);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
    useSessions.setState({ engine: new Map([[remote, { ...backend.status(BARE), appSessionId: remote }]]), listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, BARE), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
    heardRefusal('session.getHooksListing', { issues: { refusal: 'not-offered' } }, OTHER_MACHINE, TEST_MACHINE);
    try {
      const { result } = renderHook(() => useEngineRead('session.getHooksListing', { appSessionId: remote }), { wrapper: Wrapper });
      expect(result.current).toMatchObject({ state: 'error', error: 'mini doesn’t offer this' });
      result.current.refetch();
      await new Promise((r) => setTimeout(r, 20));
      expect(reads('session.getHooksListing')).toBe(0);
      act(() => forgetOffers(OTHER_MACHINE)); // its feed opened again: what it offers is asked afresh
      await waitFor(() => expect(result.current.state).toBe('ready'));
      expect(reads('session.getHooksListing')).toBe(1);
    } finally {
      resetRemoteSurfaces();
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    }
  });

  it("keeps the last value when a refetch fails, and says so: a timeout as the engine's silence, a refusal in its words", async () => {
    const { result } = renderHook(() => useEngineRead('session.getWorkspaceDiff', { appSessionId: ID }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.error).toBeNull();
    const off = backend.script('session.getWorkspaceDiff', () => {
      throw new WidgetBackendError({ code: 'timeout', message: 'get_workspace_diff unanswered after 8 s' });
    });
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.error).toBe('The engine did not answer · last reading shown')); // the word cut (P525)
    expect(result.current.state).toBe('ready');
    expect(result.current.data).toMatchObject({ diff: expect.anything() });
    off();
    backend.script('session.getWorkspaceDiff', () => {
      throw new WidgetBackendError({ code: 'internal', message: 'the diff read failed' });
    });
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.error).toBe('the diff read failed · last reading shown'));
  });

  // P2-A (2026-10-09; the execution document §5.6): no ready process is dormant, starting or unavailable; only the owner's
  // Load now acquires, and the read follows at ready.
  describe('a session with a record and no ready process', () => {
    const exited = () => ({ ...lifted(backend.status(BARE)), process: 'exited' as const });
    const acquires = () => backend.calls.filter((c) => c.command === 'session.acquire');

    it('keeps the cached answer, dated, and reads nothing: not on a status move, an operation, a refetch or a refresh', async () => {
      useSessions.setState({ records: new Map([[ID, record(ID)]]) });
      const { result } = renderHook(() => useEngineRead('session.mcpStatus', { appSessionId: ID }), { wrapper: Wrapper });
      await waitFor(() => expect(result.current.state).toBe('ready'));
      const readAt = result.current.readAt;
      expect(typeof readAt).toBe('number');
      act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: exited() }, TEST_MACHINE));
      expect(result.current.state).toBe('dormant');
      expect(result.current.data).toBeDefined();
      expect(result.current.readAt).toBe(readAt);
      const done = { opId: 'op-1', command: 'session.mcpReconnect' as const, late: false, outcome: { ok: true as const, value: null } };
      act(() => backend.emitOperation({ ...done, appSessionId: BARE }));
      act(() => result.current.refetch());
      await act(async () => void (await result.current.refresh()));
      await new Promise((r) => setTimeout(r, 20));
      expect(reads('session.mcpStatus')).toBe(1);
      expect(acquires()).toHaveLength(0);
      expect(result.current.state).toBe('dormant');
    });

    it('Load now acquires once (reason read), says Starting… meanwhile, and reads at ready', async () => {
      useSessions.setState({ engine: new Map([[ID, exited()]]), records: new Map([[ID, record(ID)]]) });
      let answer!: (outcome: unknown) => void;
      backend.script('session.acquire', () => new Promise((resolve) => (answer = resolve)));
      const { result } = renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }), { wrapper: Wrapper });
      expect(result.current.state).toBe('dormant');
      let loaded!: Promise<unknown>;
      act(() => void (loaded = result.current.load()));
      expect(result.current.state).toBe('starting');
      expect(acquires().map((c) => c.input)).toEqual([{ appSessionId: BARE, reason: 'read' }]);
      await act(async () => {
        useSessions.getState().applyStatus({ appSessionId: ID, status: lifted(backend.status(BARE)) }, TEST_MACHINE);
        answer({ status: 'ready', appSessionId: BARE, launched: true, joined: false });
        await loaded;
      });
      await waitFor(() => expect(result.current.state).toBe('ready'));
      expect(reads('session.getSandboxDialog')).toBe(1);
      expect(acquires()).toHaveLength(1);
    });

    it('a refused Load now is unavailable with its words until the next one', async () => {
      useSessions.setState({ engine: new Map([[ID, exited()]]), records: new Map([[ID, record(ID)]]) });
      backend.script('session.acquire', () => ({ status: 'missing_directory', appSessionId: BARE, directory: '/gone' }));
      const { result } = renderHook(() => useEngineRead('session.getSandboxDialog', { appSessionId: ID }), { wrapper: Wrapper });
      await act(async () => void (await result.current.load()));
      expect(result.current.state).toBe('unavailable');
      expect(result.current.error).toBe('Directory not found: /gone');
      backend.script('session.acquire', () => ({ status: 'needs_trust', appSessionId: BARE, trust: trustState() }));
      await act(async () => void (await result.current.load()));
      expect(result.current.error).toBe('Trust this folder in the session to continue');
      expect(reads('session.getSandboxDialog')).toBe(0);
    });
  });
});
