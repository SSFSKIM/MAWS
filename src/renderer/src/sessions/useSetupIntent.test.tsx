import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { ModelCatalogue } from '@shared/sessions/models';
import { BUILTIN_MODELS, GATEWAY_AUTO_NOTE } from '@shared/sessions/models';
import type { StartOutcome } from '@shared/sessions/setup';
import { record, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ipc } from '../ipc/client';
import { isSessionCreatorRegistered, useUnstartedTitle } from '../keymap/actions-runtime';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { hostStatus } from '../test-support/host-status';
import { health, ID, intent, MESSAGE, putIntent, REPO, resetSetupStore, trustState } from '../test-support/setup-intents';
import { resetShellStores } from '../test-support/shell-stores';
import { beforeCloseUnstarted, unstartedReplaceVerdict } from './setup-actions';
import { closeDialog, useDialogs } from './dialogs';
import { connectSessions, createUnstartedSession, retainsTab, unstartedTitle } from './connect';
import { resetRemoteSpawn, useRemoteSpawn } from './remote-spawn';
import { connectSetup, useSetup } from './store';
import { modelsOf, OWN_FOLDER, projectFacts, useSetupIntent, worktreeNameFor } from './useSetupIntent';
import type { UseSetupIntent } from '../composer/setup-intent';
import { preloadOf } from '../test-support/preload-of';

const CATALOGUE: ModelCatalogue = {
  source: 'cached',
  at: '2026-09-29T10:00:00.000Z',
  models: [
    { value: 'default', displayName: 'Default (recommended)', supportsAutoMode: true },
    { value: 'haiku', displayName: 'Haiku', supportsAutoMode: false },
    { value: 'claude/astra', displayName: 'Astra', supportsAutoMode: true },
  ],
};
const WORKTREE = `${REPO}/.claude/worktrees/one`;
// P5 O6 M2: the page holds addresses (`A`, `P1`, and its intents through `pageIntent`); the fake `window.maws` (main)
// is asked and answers with the bare ids (`ID`, `BARE_P1`, and `intent`)
const A = at(ID);
const BARE_P1 = 'p-1' as ProjectId;
const P1 = at(BARE_P1);
const pageIntent: typeof intent = (over = {}) => intent({ appSessionId: A, ...over });

let fake: FakeClient;
// one cache per test, shared by every reader in it (the composer and the model menu each call the hook)
let queries: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>;
// `auto` answers commands at once; a command given as undefined waits for the test to answer it.
function withMain(auto: Parameters<typeof fakeClient>[0] = {}) {
  const answers: Parameters<typeof fakeClient>[0] = {
    'session.trust.check': () => trustState({ trusted: true, source: 'trustKey' }),
    'git.worktree.list': () => ({
      repoRoot: REPO,
      commonDir: `${REPO}/.git`,
      worktrees: [
        { repoRoot: REPO, path: REPO, branch: 'main', head: 'a'.repeat(40), isMain: true, locked: false, prunable: false, managed: false },
        { repoRoot: REPO, path: WORKTREE, branch: 'worktree-one', head: 'b'.repeat(40), isMain: false, locked: false, prunable: false, managed: true },
      ],
    }),
    'git.branches': () => ({ current: 'main', branches: [{ name: 'feature', upstream: null, isCurrent: false }, { name: 'main', upstream: null, isCurrent: true }] }),
    'engine.models': () => CATALOGUE,
    ...auto,
  };
  fake = fakeClient(Object.fromEntries(Object.entries(answers).filter(([, answer]) => answer !== undefined)));
  window.maws = preloadOf(fake);
}

beforeEach(() => {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  resetShellStores();
  resetSetupStore();
  useNotices.setState({ notices: [] });
});
afterEach(() => {
  cleanup();
  queries.clear();
  resetRemoteSpawn();
  closeDialog();
  delete (window as { maws?: PreloadBridge }).maws;
});

// C7's side of the seam as landed: App.tsx's `registerSetupIntentHook(useSetupIntent)` typechecks against it (pnpm
// typecheck), and so does this.
const assignableToC7: UseSetupIntent = useSetupIntent;
void assignableToC7;

describe('setup intent hook', () => {
  it('is null for an id with a record and a status, and non-null for an intent', async () => {
    withMain();
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    expect(result.current).toBeNull();
    act(() => putIntent(pageIntent()));
    expect(result.current?.intent.appSessionId).toBe(A);
    act(() => useSessions.setState({ records: new Map([[A, record(A)]]) }));
    expect(result.current, 'a provisional record without a status is still unstarted').not.toBeNull();
    act(() => useSessions.setState({ engine: new Map([[A, status(A)]]) }));
    expect(result.current).toBeNull();
  });

  // New chat (2026-10-01): the project row in place of the location chip's worktree and branch lists
  it('describes the project row: the project, the checkout’s branch read-only, and the Worktree checkbox in a repository', async () => {
    withMain();
    useSessions.setState({ projects: new Map([[P1, { id: P1, name: 'Repo', directory: REPO, order: 0, createdAt: '2026-09-29T10:00:00.000Z' }]]) });
    putIntent(pageIntent({ projectId: P1 }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current?.project.branch).toBe('main'));
    expect(result.current!.project).toMatchObject({ projectId: P1, label: 'Repo', path: REPO, branch: 'main', worktree: false });
    void result.current!.project.setWorktree(true); // the patch waits for main's answer, which this test never gives
    await waitFor(() => expect(fake.invoked('session.intent.patch')).toHaveLength(1));
    const patched = fake.invoked('session.intent.patch')[0] as { patch: { location: { kind: string; name: string; branch: { name: string } } } };
    expect(patched.patch.location).toMatchObject({ kind: 'newWorktree', repoRoot: REPO, branch: { kind: 'new', base: 'HEAD' } });
    expect(patched.patch.location.name).toMatch(/^repo-[0-9a-f]{4}$/);
    expect(patched.patch.location.branch.name).toBe(`worktree-${patched.patch.location.name}`);
    expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']);
    expect(result.current!.options.models[1]).toEqual({ value: 'haiku', displayName: 'Haiku', supportsAutoMode: false });
  });

  it('answers the running setup’s phase in words (the composer’s disabled-state reason), and null otherwise', async () => {
    withMain();
    putIntent(pageIntent({ location: { kind: 'newWorktree', repoRoot: REPO, name: 'one', branch: { kind: 'new', name: 'worktree-one', base: 'HEAD' } }, trust: 'accepted', trustKey: REPO }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    expect(result.current!.phase).toBeNull();
    const phase = (p: 'worktree' | 'trusting' | 'launching' | 'ready' | 'failed', detail: string | null) =>
      act(() => useSetup.getState().applySetup({ appSessionId: A, phase: p, detail, outcome: p === 'failed' ? { kind: 'error', message: 'no', resources: { worktree: null, record: 'none', transcript: 'none' } } : null }));
    phase('worktree', 'Creating worktree one');
    expect(result.current!.phase).toBe('Creating worktree one…');
    phase('trusting', `Trusting ${REPO}`);
    expect(result.current!.phase).toBe(`Trusting ${REPO}…`);
    phase('trusting', `Trust recorded for ${REPO} (bootstrap 0291b0f3-0e02-426c-a4f2-869e4f48ab7e)`);
    expect(result.current!.phase, 'the bootstrap’s record is the log’s, not the reason’s').toBe(`Trusting ${REPO}…`);
    phase('launching', 'Starting');
    expect(result.current!.phase).toBe('Starting…');
    phase('failed', null);
    expect(result.current!.phase).toBeNull();
  });

  // the owner's observation set 4: no list built into the app stands in for the host's
  it('lists nothing, reading, until the host answers; a failed read lists nothing and stops reading', async () => {
    withMain({ 'engine.models': undefined });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    expect(result.current!.options).toMatchObject({ models: [], modelsLoading: true });
    await act(() => fake.fail('engine.models', 'host unavailable'));
    expect(result.current!.options).toMatchObject({ models: [], modelsLoading: false, modelListOrigin: null });
  });

  it('reads again on refreshModels', async () => {
    let catalogue: ModelCatalogue = CATALOGUE;
    withMain({ 'engine.models': () => catalogue });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    expect(result.current!.options.modelListOrigin).toEqual({ source: 'cached', at: CATALOGUE.at });
    const reads = fake.invoked('engine.models').length;
    catalogue = { models: [{ value: 'opus', displayName: 'Opus 5.5' }], source: 'cached', at: null }; // the prestart engine listed meanwhile
    act(() => result.current!.options.refreshModels());
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['opus']));
    expect(result.current!.options.modelListOrigin).toEqual({ source: 'cached', at: null });
    expect(fake.invoked('engine.models')).toHaveLength(reads + 1);
  });

  it('reads the catalogue again at every mount, so a later tab sees what the host learned since', async () => {
    let catalogue: ModelCatalogue = { models: [{ value: 'default', displayName: 'Default' }], source: 'builtin', at: null };
    withMain({ 'engine.models': () => catalogue });
    putIntent(pageIntent());
    const first = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(first.result.current!.options.models.map((m) => m.value)).toEqual(['default']));
    first.unmount();
    catalogue = CATALOGUE; // a launch filled the host's cache, the relay's aliases included
    const second = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(second.result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    expect(fake.invoked('engine.models')).toEqual([{ refresh: false, gateway: 'gateway', cwd: REPO }, { refresh: false, gateway: 'gateway', cwd: REPO }]);
  });

  // Debt wave 4: the host keeps one catalogue per route; the tab asks for its own route's, and again when it switches
  it('asks for the catalogue of the tab’s route, and again when the route changes', async () => {
    const byRoute = {
      gateway: CATALOGUE,
      direct: { models: [{ value: 'sonnet', displayName: 'Sonnet 5' }], source: 'cached', at: null } satisfies ModelCatalogue,
    };
    withMain({ 'engine.models': (input: { gateway: 'gateway' | 'direct' }) => byRoute[input.gateway] });
    putIntent(pageIntent({ gateway: 'direct' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['sonnet']));
    act(() => putIntent(pageIntent({ gateway: 'gateway' })));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    act(() => putIntent(pageIntent({ gateway: 'gateway', model: 'claude/astra' })));
    await act(async () => {});
    expect(fake.invoked('engine.models'), 'a patch that keeps the route reads nothing').toEqual([
      { refresh: false, gateway: 'direct', cwd: REPO },
      { refresh: false, gateway: 'gateway', cwd: REPO },
    ]);
  });

  // P5 O7 M9: the machine's own route has a catalogue of its own (what the machine resolves to, which the host answers):
  // asked by `route`, again on each route change, and no other route's catalogue stands in while it is read
  it('asks the machine’s own route’s catalogue by `route`, refetching on Gateway → Machine’s own, with no gateway catalogue meanwhile', async () => {
    const MACHINE: ModelCatalogue = { models: [{ value: 'opus', displayName: 'Opus 5.5' }], source: 'cached', at: null };
    withMain({ 'engine.models': (input: { route?: string }) => (input.route === 'machine' ? MACHINE : CATALOGUE) });
    putIntent(pageIntent({ gateway: 'gateway' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    act(() => putIntent(pageIntent({ gateway: 'gateway', route: 'machine' })));
    await waitFor(() => expect(fake.invoked('engine.models').at(-1)).toEqual({ refresh: false, gateway: 'gateway', route: 'machine', cwd: REPO }));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value), 'the gateway’s aliases are not the machine’s').toEqual(['opus']));
    act(() => putIntent(pageIntent({ gateway: 'gateway', route: 'gateway' })));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    expect(fake.invoked('engine.models').at(-1)).toEqual({ refresh: false, gateway: 'gateway', cwd: REPO });
  });

  // Debt wave 5: the host keys a launch whose settings set model env apart, so the tab names the directory it would
  // launch in: an existing worktree itself, a worktree not yet made by its repository
  it('names the directory whose settings the launch would read: an existing worktree’s own path, a new worktree’s repository', async () => {
    withMain();
    putIntent(pageIntent({ location: { kind: 'existingWorktree', repoRoot: REPO, path: WORKTREE } }));
    renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(fake.invoked('engine.models')).toEqual([{ refresh: false, gateway: 'gateway', cwd: WORKTREE }]));
    act(() => putIntent(pageIntent({ location: { kind: 'newWorktree', repoRoot: REPO, name: 'two', branch: { kind: 'new', name: 'worktree-two', base: 'HEAD' } } })));
    await waitFor(() => expect(fake.invoked('engine.models').at(-1)).toEqual({ refresh: false, gateway: 'gateway', cwd: REPO }));
  });

  // A list answers the whole request it was read for: a move to another settings directory (another model environment)
  // shows the reading state until that directory's answers, never the last directory's list
  it('keys the list by the whole request: another settings directory reads, showing no other directory’s list meanwhile', async () => {
    withMain({ 'engine.models': undefined });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(fake.pending('engine.models')).toBe(1));
    await act(() => fake.reply('engine.models', CATALOGUE));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    act(() => putIntent(pageIntent({ location: { kind: 'existingWorktree', repoRoot: REPO, path: WORKTREE } })));
    await waitFor(() => expect(fake.invoked('engine.models').at(-1)).toEqual({ refresh: false, gateway: 'gateway', cwd: WORKTREE }));
    expect(result.current!.options, 'the repository’s list is not the worktree’s').toMatchObject({ models: [], modelsLoading: true, modelListOrigin: null });
    await waitFor(() => expect(fake.pending('engine.models')).toBe(1));
    await act(() => fake.reply('engine.models', { models: [{ value: 'opus', displayName: 'Opus 5.5' }], source: 'cached', at: null } satisfies ModelCatalogue));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['opus']));
  });

  // The composer's chips and the model menu each call the hook: one catalogue per launch, so a refresh as the menu opens
  // reaches the chips and the auto-mode note too
  it('shares one catalogue among the hook’s callers for a launch: a refresh from one updates every one, with one read', async () => {
    let catalogue: ModelCatalogue = CATALOGUE;
    withMain({ 'engine.models': () => catalogue });
    putIntent(pageIntent({ model: 'opus', permissionMode: 'auto' }));
    const composer = renderHook(() => useSetupIntent(A), { wrapper });
    const menu = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(menu.result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    const reads = fake.invoked('engine.models').length;
    catalogue = { models: [{ value: 'opus', displayName: 'Opus 5.5', supportsAutoMode: false }], source: 'cached', at: null };
    act(() => menu.result.current!.options.refreshModels());
    await waitFor(() => expect(composer.result.current!.options.models.map((m) => m.value)).toEqual(['opus']));
    expect(composer.result.current!.options.autoModeNote, 'the composer’s note follows the menu’s read').not.toBeNull();
    expect(fake.invoked('engine.models')).toHaveLength(reads + 1);
  });

  // A New chat whose machine menu chose another machine starts there on Send: its list is that machine's, read in the
  // checkout there for the route the spawn starts on (the machine's default: the spawn names none, so neither does the
  // read, whatever route this tab holds), and this Mac's settings say nothing of what it starts on
  it('reads the catalogue of the machine the tab will start on, and claims no defaults for another machine', async () => {
    const DEFAULTS = { model: 'haiku', effortLevel: 'low', defaultMode: null };
    withMain({ 'settings.userEngineDefaults': () => DEFAULTS });
    putIntent(pageIntent({ gateway: 'direct', route: 'machine' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.defaults).toEqual(DEFAULTS));
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'Studio', checkout: '/srv/checkouts/repo', key: null }));
    await waitFor(() => expect(fake.machines('engine.models').at(-1)).toBe(OTHER_MACHINE));
    expect(fake.invoked('engine.models').at(-1), 'no route of this tab’s').toEqual({ refresh: false, cwd: '/srv/checkouts/repo' });
    expect(result.current!.options.defaults, 'another machine’s settings are unknown here').toBeNull();
    expect(fake.machines('settings.userEngineDefaults'), 'nothing asked of a machine that offers no such read').not.toContain(OTHER_MACHINE);
    act(() => useRemoteSpawn.getState().choose(A, null)); // back to this Mac
    await waitFor(() => expect(result.current!.options.defaults).toEqual(DEFAULTS));
  });

  // Another machine's list that can't be read is said so in the menu, never another route's list in its place: a machine
  // whose MAWS predates the read is named as such; this Mac's own failed read lists nothing, as before
  it('says another machine’s list is unavailable, and why, where its read fails', async () => {
    withMain({ 'engine.models': undefined });
    putIntent(pageIntent());
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'Studio', checkout: '/srv/checkouts/repo', key: null }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    expect(result.current!.options).toMatchObject({ models: [], modelsLoading: true, modelsUnavailable: null });
    await act(() => fake.fail('engine.models', 'engine.models: refused not-offered by machine Studio', 'internal', { refusal: 'not-offered' }));
    await waitFor(() => expect(result.current!.options).toMatchObject({ models: [], modelsLoading: false, modelsUnavailable: 'Update MAWS on Studio to list its models here.' }));
    act(() => result.current!.options.refreshModels());
    await waitFor(() => expect(fake.pending('engine.models')).toBe(1));
    await act(() => fake.fail('engine.models', 'engine.models: machine Studio is not reachable', 'host_unavailable'));
    await waitFor(() => expect(result.current!.options.modelsUnavailable).toBe('Studio’s models can’t be read right now.'));
    act(() => useRemoteSpawn.getState().choose(A, null));
    await waitFor(() => expect(fake.machines('engine.models').at(-1)).not.toBe(OTHER_MACHINE));
    await act(() => fake.fail('engine.models', 'host unavailable'));
    await waitFor(() => expect(result.current!.options).toMatchObject({ models: [], modelsLoading: false, modelsUnavailable: null }));
  });

  // Debt wave 4: the catalogue's effort levels reach C7's ModelInfo, so the model widget can lower an effort
  it('keeps a catalogue entry’s effort levels, and drops a malformed list', () => {
    const catalogue: ModelCatalogue = {
      source: 'cached',
      at: null,
      models: [
        { value: 'sonnet', displayName: 'Sonnet 5', supportedEffortLevels: ['low', 'medium', 'high'] },
        { value: 'odd', displayName: 'Odd', supportedEffortLevels: [1, 'high'] },
        { value: 'opus', displayName: 'Opus' },
      ],
    };
    expect(modelsOf(catalogue)).toEqual([
      { value: 'sonnet', displayName: 'Sonnet 5', supportedEffortLevels: ['low', 'medium', 'high'] },
      { value: 'odd', displayName: 'Odd' },
      { value: 'opus', displayName: 'Opus' },
    ]);
  });

  // C7 calls the hook from every composer: a started session's has no intent and reads nothing
  it('reads no catalogue for an id without an intent, and reads it once the intent arrives', async () => {
    withMain();
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await act(async () => {});
    expect(result.current).toBeNull();
    expect(fake.invoked('engine.models'), 'a started session’s composer asks nothing').toEqual([]);
    act(() => putIntent(pageIntent()));
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'haiku', 'claude/astra']));
    expect(fake.invoked('engine.models')).toEqual([{ refresh: false, gateway: 'gateway', cwd: REPO }]);
  });

  it('notes a model that cannot hold auto mode, and a gateway model’s local auto lane', async () => {
    withMain();
    putIntent(pageIntent({ model: 'haiku', permissionMode: 'auto' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.autoModeNote).toBe("Auto mode isn't available for Haiku. This session will use Accept edits instead.")); // W3: the fallback setting's default
    act(() => putIntent(pageIntent({ model: 'claude/astra', permissionMode: null, updatedAt: '2026-09-29T10:00:01.000Z' })));
    expect(result.current!.options.autoModeNote).toBe(GATEWAY_AUTO_NOTE);
    act(() => putIntent(pageIntent({ model: 'claude/astra', permissionMode: 'default', updatedAt: '2026-09-29T10:00:02.000Z' })));
    expect(result.current!.options.autoModeNote).toBeNull();
  });

  // The UX wave (obs 4): the note is about the model the launch starts on: the intent's, else the one the user's settings
  // on its machine name, else the catalogue's default; none while that is unknown (another machine's). A spawn on another
  // machine falls back to that machine's mode, which this Mac doesn't know, so the note names none
  it('notes the model the launch starts on, none while that is unknown, and no fallback mode of this Mac’s for another machine', async () => {
    const UNHELD: ModelCatalogue = { ...CATALOGUE, models: [{ value: 'default', displayName: 'Default (recommended)', supportsAutoMode: false }, ...CATALOGUE.models.slice(1)] };
    withMain({ 'engine.models': () => UNHELD, 'settings.userEngineDefaults': () => ({ model: 'haiku', effortLevel: null, defaultMode: null }) });
    putIntent(pageIntent({ permissionMode: 'auto' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.autoModeNote).toBe("Auto mode isn't available for Haiku. This session will use Accept edits instead.")); // the settings' model
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'Studio', checkout: '/srv/checkouts/repo', key: null }));
    await waitFor(() => expect(fake.machines('engine.models').at(-1)).toBe(OTHER_MACHINE));
    await waitFor(() => expect(result.current!.options.models).toHaveLength(3));
    expect(result.current!.options.autoModeNote, 'what Studio starts on is unknown').toBeNull();
    act(() => putIntent(pageIntent({ permissionMode: 'auto', model: 'haiku', updatedAt: '2026-09-29T10:00:01.000Z' })));
    expect(result.current!.options.autoModeNote).toBe("Auto mode isn't available for Haiku. This session will use Studio's fallback mode instead.");
  });

  it('names the built-in Sonnet by its resolved version without rewriting an engine-supplied name', () => {
    const models = [...BUILTIN_MODELS];
    const sonnet = modelsOf({ models, source: 'builtin', at: null }).find((m) => m.value === 'sonnet');
    expect(sonnet).toMatchObject({ displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5[1m]' });
    expect(modelsOf({ models, source: 'cached', at: null }).find((m) => m.value === 'sonnet')?.displayName).toBe('Sonnet 5');
  });

  // L99 (P2-F): the built-in list is the pinned engine's rows without the launch's model environment; the owner's
  // environment makes `haiku` Haiku 5.5, which the engine ran in auto after a change from auto
  // (docs/doperpowers/evidence/p2-finish/l99-model-change-from-auto.jsonl), so the list claims no verdict on auto mode
  it('claims nothing about auto mode from the built-in list: Haiku in auto has no note and keeps auto offered', async () => {
    withMain({ 'engine.models': () => ({ models: [...BUILTIN_MODELS], source: 'builtin', at: null }) satisfies ModelCatalogue });
    putIntent(pageIntent({ model: 'haiku', permissionMode: 'auto' }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.options.models.map((m) => m.value)).toEqual(['default', 'opus', 'fable', 'sonnet', 'haiku']));
    expect(result.current!.options.autoModeNote).toBeNull();
    expect(result.current!.options.modelListOrigin).toEqual({ source: 'builtin', at: null });
    expect(result.current!.options.models.find((m) => m.value === 'haiku')!.supportsAutoMode).toBe(true); // offered, as an unknown model is
  });

  it('keeps the engine’s own verdict: a cached Haiku row that cannot hold auto still names the fallback', () => {
    expect(modelsOf(CATALOGUE).find((m) => m.value === 'haiku')!.supportsAutoMode).toBe(false);
    expect(modelsOf({ ...CATALOGUE, source: 'builtin' }).find((m) => m.value === 'haiku')!.supportsAutoMode).toBe(true);
  });

  it("surfaces the validator's message from patch", async () => {
    withMain({ 'session.intent.patch': undefined });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    const messages = [
      'location: directory not found: /nowhere',
      "location: Worktree name cannot start with '-'",
      'location: branch exists: main',
      'additionalDirectories: duplicates the session directory',
    ];
    for (const message of messages) {
      const answer = result.current!.patch({ additionalDirectories: [REPO] });
      await act(() => fake.fail('session.intent.patch', message));
      expect(await answer).toEqual({ ok: false, error: message });
    }
    expect(fake.invoked('session.intent.patch')[0]).toEqual({ appSessionId: ID, patch: { additionalDirectories: [REPO] } });
  });

  it('start resolves ok on starting, needs_trust and relay_unreachable, and not ok on invalid, which the editor keeps', async () => {
    let outcome: StartOutcome = { status: 'starting', appSessionId: ID };
    withMain({ 'session.start': () => outcome });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await waitFor(() => expect(result.current!.project.branch).toBe('main')); // the repository read
    expect(await act(() => result.current!.start(MESSAGE))).toEqual({ ok: true });
    expect(fake.invoked('session.start')[0]).toEqual({ appSessionId: ID, message: MESSAGE, options: {} });
    outcome = { status: 'needs_trust', appSessionId: ID, trust: trustState() };
    expect(await act(() => result.current!.start(MESSAGE))).toEqual({ ok: true });
    expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'trust', message: MESSAGE });
    outcome = { status: 'relay_unreachable', appSessionId: ID, health: health() };
    expect(await act(() => result.current!.start(MESSAGE))).toEqual({ ok: true });
    expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'relay' });
    outcome = { status: 'invalid', appSessionId: ID, field: 'location', message: 'base not found: no-such-branch' };
    expect(await act(() => result.current!.start(MESSAGE))).toEqual({ ok: false, error: 'base not found: no-such-branch' });
    expect(useSetup.getState().cards.has(A)).toBe(false);
  });

  it('refuses to start with the error when the trust check failed', async () => {
    withMain({ 'session.trust.check': undefined, 'session.start': () => ({ status: 'starting', appSessionId: ID }) });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await act(() => fake.fail('session.trust.check', 'global config unreadable: EACCES'));
    const refused = result.current!.start(MESSAGE); // Send checks again first
    await act(() => fake.fail('session.trust.check', 'global config unreadable: EACCES'));
    expect(await refused).toEqual({ ok: false, error: 'global config unreadable: EACCES' });
    expect(fake.invoked('session.start')).toEqual([]);
  });

  it('checks trust again at Send after a failed check, and starts once the check answers', async () => {
    withMain({ 'session.trust.check': undefined, 'session.start': () => ({ status: 'starting', appSessionId: ID }) });
    putIntent(pageIntent());
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    await act(() => fake.fail('session.trust.check', 'global config unreadable: EACCES'));
    const started = result.current!.start(MESSAGE);
    await act(() => fake.reply('session.trust.check', trustState({ trusted: true, source: 'trustKey' })));
    expect(await started).toEqual({ ok: true });
    expect(fake.invoked('session.start')).toEqual([{ appSessionId: ID, message: MESSAGE, options: {} }]);
  });
});

describe('close guard', () => {
  it('closes a session with a record at once, and discards an empty intent silently', async () => {
    withMain({ 'session.intent.discard': () => ({ leftover: null }) });
    const other = at('22222222-2222-4222-8222-222222222222' as AppSessionId);
    useSessions.setState({ records: new Map([[other, record(other)]]) });
    expect(await beforeCloseUnstarted(other)).toBe('closed');
    putIntent(pageIntent());
    expect(await beforeCloseUnstarted(A)).toBe('closed');
    expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: ID }]);
    expect(useDialogs.getState().open).toBeNull();
  });

  it('refuses while a start runs', async () => {
    withMain();
    putIntent(pageIntent());
    useSetup.getState().applySetup({ appSessionId: A, phase: 'launching', detail: 'Starting', outcome: null });
    expect(await beforeCloseUnstarted(A)).toBe('kept');
    expect(fake.invoked('session.intent.discard')).toEqual([]);
  });

  it('asks before discarding a draft, and keeps the tab on Cancel', async () => {
    withMain({ 'session.intent.discard': () => ({ leftover: null }) });
    putIntent(pageIntent({ draft: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'half a thought' }] }] }, attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' } }));
    const kept = beforeCloseUnstarted(A);
    await waitFor(() => expect(useDialogs.getState().open).toMatchObject({ kind: 'confirm', title: 'Discard this unstarted session?', body: 'Its draft will be lost.' }));
    act(() => closeDialog());
    expect(await kept).toBe('kept');
    const closed = beforeCloseUnstarted(A);
    await waitFor(() => expect(useDialogs.getState().open?.kind).toBe('confirm'));
    act(() => (useDialogs.getState().open as { answer(yes: boolean): void }).answer(true));
    expect(await closed).toBe('closed');
    expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: ID }]);
  });

  it("a worktree the failed attempt kept is named with a Remove worktree… that opens its cleanup (no record names it)", async () => {
    const path = `${REPO}/.claude/worktrees/accept-fail`;
    withMain({ 'session.intent.discard': () => ({ leftover: { worktree: { path, branch: 'worktree-accept-fail' } } }) });
    const location = { kind: 'newWorktree' as const, repoRoot: REPO, name: 'accept-fail', branch: { kind: 'new' as const, name: 'worktree-accept-fail', base: 'HEAD' } };
    putIntent(pageIntent({ location, progress: { ...intent().progress, worktree: { path, branch: 'worktree-accept-fail', head: 'abc', createdHere: true } } }));
    expect(await beforeCloseUnstarted(A)).toBe('closed');
    const [notice] = useNotices.getState().notices;
    expect(notice?.text).toBe(`Worktree ${path} was kept`);
    expect(notice?.actions.map((a) => a.label)).toEqual(['Remove worktree…']);
    act(() => notice!.actions[0]!.run());
    expect(useDialogs.getState().open).toEqual({ kind: 'cleanup', target: { machine: TEST_MACHINE, repoRoot: REPO, path, branch: 'worktree-accept-fail' } });
  });
});

// E11 F2b (plan 2.5): what opening another session in the unstarted tab's place costs, answered without asking
describe('replace verdict', () => {
  it('a blank chat is replaced (null), a draft or a held first message is set aside, a start in flight keeps the tab, a started session is not its business', () => {
    withMain();
    putIntent(pageIntent());
    expect(unstartedReplaceVerdict(A)).toBeNull();
    putIntent(pageIntent({ draft: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'half a thought' }] }] }, attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' } }));
    expect(unstartedReplaceVerdict(A)).toEqual({ aside: 'Draft kept' }) // the word cut (W34): the toast's Reopen says the way back;
    expect(useDialogs.getState().open, 'nothing asked').toBeNull();
    putIntent(pageIntent({ message: MESSAGE }));
    expect(unstartedReplaceVerdict(A)).toMatchObject({ aside: expect.any(String) });
    useSetup.getState().applySetup({ appSessionId: A, phase: 'launching', detail: 'Starting', outcome: null });
    expect(unstartedReplaceVerdict(A)).toEqual({ keep: 'The new chat is starting' });
    const other = at('22222222-2222-4222-8222-222222222222' as AppSessionId);
    useSessions.setState({ records: new Map([[other, record(other)]]) });
    expect(unstartedReplaceVerdict(other)).toBeNull();
  });
});

describe('tab retention', () => {
  it('waits for the settled intent list, retains a failed intent, and lets go once main drops it', async () => {
    withMain({ 'session.intent.list': undefined, 'session.deletions.list': () => ({ manifests: [] }) });
    useSetup.setState({ loaded: false });
    const connection = connectSetup(ipc); // P5 O6 M2: through the client, so main's bare events arrive lifted
    let ready = false;
    void connection.ready.then(() => (ready = true));
    expect(fake.calls.slice(0, 2)).toEqual(['on session.intent.changed', 'on session.setup']); // subscribed first
    const failed = intent({ progress: { ...intent().progress, lastFailure: { at: '2026-09-29T10:00:00.000Z', phase: 'launching', message: 'MAWS quit before the session started', resources: { worktree: null, record: 'removed', transcript: 'none' } } } });
    await act(() => fake.reply('session.intent.list', { intents: [failed] }));
    expect(ready).toBe(true);
    expect(retainsTab(A)).toBe(true);
    act(() => fake.event('session.intent.changed', { appSessionId: ID, intent: null }));
    expect(retainsTab(A)).toBe(false);
    connection.disconnect();
  });

  // 2026-10-31: an upgrade's mawsd restart answered the page's first reads host_unavailable: unknown, never none
  it('a failed intent list settles ready unknown, is asked again when the local host is heard, and is known once answered; so are the deletions', async () => {
    withMain({ 'session.intent.list': undefined, 'session.deletions.list': undefined });
    useSetup.setState({ loaded: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const connection = connectSetup(ipc);
    let known = false;
    void connection.known.then(() => (known = true));
    await act(() => fake.fail('session.intent.list', 'machine is restarting; cannot answer session.intent.list', 'host_unavailable'));
    await act(() => fake.fail('session.deletions.list', 'machine is restarting; cannot answer session.deletions.list', 'host_unavailable'));
    expect(await connection.ready).toBe(false);
    expect(useSetup.getState().loaded).toBe(false); // not taken as none
    expect(known).toBe(false);
    act(() => fake.event('host.status', hostStatus()));
    await act(() => fake.reply('session.intent.list', { intents: [intent()] }));
    await act(() => fake.reply('session.deletions.list', { manifests: [{ appSessionId: ID, engineSessionId: null, paths: ['/a.cast'], trashed: [], createdAt: '2026-09-29T10:00:00.000Z' }] }));
    expect(known).toBe(true);
    expect(useSetup.getState().loaded).toBe(true);
    expect(retainsTab(A)).toBe(true);
    expect(useSetup.getState().deletions.has(A)).toBe(true);
    act(() => fake.event('host.status', hostStatus()));
    expect(fake.invoked('session.intent.list')).toHaveLength(2); // answered: not asked again
    expect(fake.invoked('session.deletions.list')).toHaveLength(2);
    connection.disconnect();
    warn.mockRestore();
  });

  it('an older snapshot does not bring back an intent main dropped', async () => {
    withMain({ 'session.intent.list': undefined, 'session.deletions.list': () => ({ manifests: [] }) });
    const connection = connectSetup(ipc); // P5 O6 M2: through the client, so main's bare events arrive lifted
    act(() => fake.event('session.intent.changed', { appSessionId: ID, intent: null }));
    await act(() => fake.reply('session.intent.list', { intents: [intent()] }));
    expect(retainsTab(A)).toBe(false);
    connection.disconnect();
  });
});

// New chat (2026-10-01): what the project row shows of each intent, and how its writes reach main
describe('the project row’s facts', () => {
  const repository = {
    repoRoot: REPO,
    worktrees: [
      { repoRoot: REPO, path: REPO, branch: 'main', head: 'a'.repeat(40), isMain: true, locked: false, prunable: false, managed: false },
      { repoRoot: REPO, path: WORKTREE, branch: 'worktree-one', head: 'b'.repeat(40), isMain: false, locked: false, prunable: false, managed: true },
    ],
  };
  const repo = { name: 'Repo', directory: REPO };

  it('none chosen: no label, branch or checkbox', () => {
    expect(projectFacts(pageIntent({ location: null }), null, null)).toEqual({ projectId: null, label: null, path: null, branch: null, worktree: null });
  });

  it('a project: its name and the checkout’s branch, the checkbox off in a repository and hidden outside one', () => {
    expect(projectFacts(pageIntent({ projectId: P1 }), repo, repository)).toEqual({ projectId: P1, label: 'Repo', path: REPO, branch: 'main', worktree: false });
    expect(projectFacts(pageIntent({ projectId: P1 }), repo, { repoRoot: null, worktrees: [] })).toMatchObject({ branch: null, worktree: null });
    expect(projectFacts(pageIntent({ projectId: P1, location: { kind: 'directory', path: `${WORKTREE}/pkg` } }), repo, repository).branch).toBe('worktree-one'); // the deepest checkout holding it
  });

  it('the Worktree checkbox on: a new worktree, the branch it starts from', () => {
    const location = { kind: 'newWorktree' as const, repoRoot: REPO, name: 'repo-1a2b', branch: { kind: 'new' as const, name: 'worktree-repo-1a2b', base: 'HEAD' } };
    expect(projectFacts(pageIntent({ projectId: P1, location }), repo, repository)).toEqual({ projectId: P1, label: 'Repo', path: REPO, branch: 'main', worktree: true });
  });

  it('an existing worktree (a worktree group’s "+"): its folder and branch, the checkbox hidden', () => {
    expect(projectFacts(pageIntent({ projectId: P1, location: { kind: 'existingWorktree', repoRoot: REPO, path: WORKTREE } }), repo, repository)).toEqual({ projectId: P1, label: 'one', path: WORKTREE, branch: 'worktree-one', worktree: null });
  });

  it('no project ("Don’t work in a project"): "No project", the checkbox hidden', () => {
    expect(projectFacts(pageIntent({ projectId: null, location: { kind: 'directory', path: '/Users/someone' } }), null, { repoRoot: null, worktrees: [] })).toEqual({ projectId: null, label: 'No project', path: '/Users/someone', branch: null, worktree: null });
  });

  // the owner's ruling of 2026-12-22: Send makes the chat's folder, and until then the row says so
  it('no project on this Mac says the chat gets a folder of its own, until it has one; the home, named, is itself', () => {
    withMain();
    putIntent(pageIntent({ projectId: null, location: { kind: 'directory', path: '/Users/someone' } }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    expect(result.current!.project).toMatchObject({ label: 'No project', path: '/Users/someone' });
    act(() => putIntent(pageIntent({ projectId: null, location: { kind: 'directory', path: '/Users/someone/MAWS/.new-chat' } })));
    expect(result.current!.project).toMatchObject({ label: 'No project', path: OWN_FOLDER, ownFolder: true });
    const made = '/Users/someone/MAWS/2026-12-22-a2b7';
    act(() => putIntent(pageIntent({ projectId: null, location: { kind: 'directory', path: made } })));
    expect(result.current!.project).toMatchObject({ label: 'No project', path: made });
    expect(result.current!.project.ownFolder).toBeUndefined();
  });

  it('names a worktree after its project with a short id, in the engine’s worktree-name characters', () => {
    expect(worktreeNameFor('My App (v2)', () => '1a2b3c4d')).toBe('my-app-v2-1a2b');
    expect(worktreeNameFor('…', () => 'ffff')).toBe('worktree-ffff');
  });

  it('chooses a project by id alone (main moves the location), keeps the same choice, and adds a picked folder as a New project', async () => {
    withMain({ 'layout.pickFiles': () => ({ files: [{ path: '/picked', name: 'picked', bytes: 0, mediaType: 'inode/directory', data: null }] }), 'session.projects.addFolder': () => ({ project: { id: 'p-9', name: 'picked', directory: '/picked', order: 3, createdAt: '2026-10-01T00:00:00.000Z' }, location: { kind: 'directory', path: '/picked' } }) });
    putIntent(pageIntent({ location: null }));
    const { result } = renderHook(() => useSetupIntent(A), { wrapper });
    void result.current!.project.choose(P1);
    await waitFor(() => expect(fake.invoked('session.intent.patch')).toEqual([{ appSessionId: ID, patch: { projectId: BARE_P1 } }]));
    void result.current!.project.newProject();
    await waitFor(() => expect(fake.invoked('session.intent.patch')).toHaveLength(2));
    expect(fake.invoked('layout.pickFiles')).toEqual([{ kind: 'directory', directory: null, multiple: false }]);
    expect(fake.invoked('session.projects.addFolder')).toEqual([{ directory: '/picked' }]);
    expect(fake.invoked('session.intent.patch')[1]).toEqual({ appSessionId: ID, patch: { projectId: 'p-9', location: { kind: 'directory', path: '/picked' } } });
    act(() => putIntent(pageIntent({ projectId: P1 })));
    expect(await result.current!.project.choose(P1)).toEqual({ ok: true }); // the same project: nothing to change
    expect(fake.invoked('session.intent.patch')).toHaveLength(2);
  });
});

describe('the unstarted title and the creator', () => {
  it('updates the rendered unstarted title when its chosen project is renamed', async () => {
    withMain({ 'session.launchMode': { mode: 'index' }, 'session.intent.list': { intents: [intent({ projectId: BARE_P1 })] }, 'session.deletions.list': { manifests: [] } });
    const project = { id: P1, name: 'Original', directory: REPO, order: 0, createdAt: '2026-09-29T10:00:00.000Z' };
    useSessions.setState({ projects: new Map([[P1, project]]) });
    let disconnect!: () => void;
    await act(async () => { disconnect = connectSessions(ipc); });
    try {
      const { result } = renderHook(() => useUnstartedTitle(A));
      expect(result.current).toEqual({ title: 'New chat', project: 'Original', projectId: P1 });
      act(() => useSessions.setState({ projects: new Map([[P1, { ...project, name: 'Renamed' }]]) }));
      expect(result.current).toEqual({ title: 'New chat', project: 'Renamed', projectId: P1 });
    } finally {
      act(() => disconnect());
    }
  });

  // 2026-10-31: an upgrade's mawsd restart answered the page's one ask host_unavailable, and New chat stayed disabled
  it('registers the creator once main answers the launch mode, asked again after a failure when the local machine’s host is heard', async () => {
    withMain({ 'session.launchMode': undefined, 'session.intent.list': { intents: [] }, 'session.deletions.list': { manifests: [] } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let disconnect!: () => void;
    await act(async () => { disconnect = connectSessions(ipc); });
    try {
      await act(() => fake.fail('session.launchMode', 'machine is restarting; cannot answer session.launchMode', 'host_unavailable'));
      expect(isSessionCreatorRegistered()).toBe(false);
      act(() => fake.event('host.status', hostStatus()));
      await act(() => fake.reply('session.launchMode', { mode: 'index' }));
      expect(isSessionCreatorRegistered()).toBe(true);
      act(() => fake.event('host.status', hostStatus()));
      expect(fake.invoked('session.launchMode')).toHaveLength(2);
    } finally {
      act(() => disconnect());
      warn.mockRestore();
    }
    expect(isSessionCreatorRegistered()).toBe(false);
  });

  it("titles the tab 'New chat' with its project once one is chosen, and the creator opens with main's intent", async () => {
    withMain({ 'session.create': () => ({ appSessionId: ID, intent: intent({ location: null }) }) });
    expect(unstartedTitle(A)).toBeNull();
    expect(await createUnstartedSession(null, ipc)).toBe(A);
    expect(fake.invoked('session.create')).toEqual([{ projectId: null, location: null }]);
    expect(unstartedTitle(A)).toEqual({ title: 'New chat', project: null, projectId: null });
    act(() => putIntent(pageIntent({ projectId: P1 }))); // chosen in the row; the project's own record not read yet: its folder
    expect(unstartedTitle(A)).toEqual({ title: 'New chat', project: 'repo', projectId: P1 });
    act(() => putIntent(pageIntent({ projectId: null }))); // "Don't work in a project"
    expect(unstartedTitle(A)).toEqual({ title: 'New chat', project: null, projectId: null });
  });
});
