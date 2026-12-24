import { describe, expect, it, vi } from 'vitest';
import type { MawsBridge } from '@shared/ipc/schema';
import { record, status } from '../../../../../test/support/builders';
import type { SetupIntentHook, SetupProject } from '../setup-intent';
import { MESSAGE_HELD, STARTING } from '../submit/submit-state';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set';
import { gitAnswerOf } from '../../sessions/branch-label';
import { endedBindings, intentBindings, liveBindings, withLastRun, workspaceDirectoriesOf, type LiveReads } from './bindings';

const APP = 'app-1';

function bridge(answers: Record<string, unknown> = {}) {
  const invoke = vi.fn(async (name: string) => answers[name] ?? { ok: true, value: undefined });
  return { client: { invoke, on: () => () => {}, pathForFile: () => '' } as unknown as MawsBridge, invoke };
}

function hook(over: Partial<SetupIntentHook['intent']> = {}, project?: SetupProject): SetupIntentHook & { patch: ReturnType<typeof vi.fn> } {
  return {
    intent: { kind: 'create', location: { kind: 'directory', path: '/repo' }, additionalDirectories: [], model: null, effort: null, permissionMode: null, message: null, draft: null, ...over },
    options: {
      models: [{ value: 'sonnet', displayName: 'Sonnet' }, { value: 'haiku', displayName: 'Haiku', supportsAutoMode: false }],
      autoModeNote: null,
    },
    patch: vi.fn(async () => ({ ok: true as const })),
    start: vi.fn(async () => ({ ok: true as const })),
    ...(project && { project }),
  };
}

const answered = () => vi.fn(async () => ({ ok: true as const }));
function project(over: Partial<SetupProject> = {}): SetupProject {
  return { projectId: null, label: null, path: null, branch: null, worktree: null, choose: answered(), newProject: answered(), setWorktree: answered(), ...over };
}

describe('the frame binds its chips to the setup intent or to the live session', () => {
  it('writes every chip of an unstarted session through the hook’s patch', async () => {
    const h = hook({ model: 'haiku' });
    const b = intentBindings(h, { starting: false });
    expect([b.model.disabled, b.mode.disabled, b.directories.disabled]).toEqual([null, null, null]);
    await b.model.set({ model: 'sonnet', effort: 'high' });
    await b.mode.set('plan');
    await b.directories.set(['/extra']);
    expect(h.patch.mock.calls.map(([p]) => p)).toEqual([{ model: 'sonnet', effort: 'high' }, { permissionMode: 'plan' }, { additionalDirectories: ['/extra'] }]);
    expect(b.mode.autoUnavailable).toBe('This model does not support auto mode'); // haiku holds no auto
    expect(b.location.path).toBe('/repo'); // a hook without project facts (the harness's stub) keeps the toolbar's chip
    expect(b.project).toBeNull();
  });

  // The UX wave (obs 4): while the model a tab on its default starts on is unknown (another machine's, or the settings
  // not read yet: the hook's `defaults` null) the chip names none and the mode chip claims nothing about auto for it
  it('names no model and claims nothing about auto while the start model is unknown; a picked one is named', () => {
    const models = [{ value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-haiku-4-5' }, { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-4-5', supportsAutoMode: false }];
    const unknown = { ...hook(), options: { models, autoModeNote: null, defaults: null } };
    const b = intentBindings(unknown, { starting: false }, { model: null, effortLevel: null, defaultMode: null });
    expect([b.model.label, b.model.name, b.mode.autoUnavailable]).toEqual(['Model', null, null]);
    const known = intentBindings({ ...unknown, options: { ...unknown.options, defaults: { model: null, effortLevel: null, defaultMode: null } } }, { starting: false });
    expect([known.model.label, known.mode.autoUnavailable]).toEqual(['Haiku 4.5', 'This model does not support auto mode']); // the default's model, once known
    const picked = intentBindings({ ...unknown, intent: { ...unknown.intent, model: 'haiku' } }, { starting: false });
    expect([picked.model.label, picked.mode.autoUnavailable]).toEqual(['Haiku 4.5', 'This model does not support auto mode']);
  });

  it('New chat: the project row carries the hook’s project facts and writes through them', async () => {
    const facts = project({ projectId: 'p-1' as SetupProject['projectId'], label: 'repo', path: '/repo', branch: 'main', worktree: false });
    const b = intentBindings(hook({}, facts), { starting: false });
    expect(b.project).toMatchObject({ projectId: 'p-1', label: 'repo', path: '/repo', branch: 'main', worktree: false, disabled: null });
    await b.project!.choose(null);
    await b.project!.setWorktree(true);
    await b.project!.newProject();
    expect(facts.choose).toHaveBeenCalledWith(null);
    expect(facts.setWorktree).toHaveBeenCalledWith(true);
    expect(facts.newProject).toHaveBeenCalledTimes(1);
    const none = intentBindings(hook({ location: null }, project()), { starting: false });
    expect(none.location.path).toBe('');
    expect(none.project).toMatchObject({ label: null, worktree: null });
  });

  it('disables every chip with one reason while starting, or while C10 holds the first message', async () => {
    const starting = intentBindings(hook({}, project()), { starting: true });
    expect([starting.project!.disabled, starting.model.disabled, starting.mode.disabled, starting.directories.disabled, starting.location.note]).toEqual([STARTING, STARTING, STARTING, STARTING, STARTING]);
    const facts = project();
    const held = intentBindings(hook({ message: { content: 'hi', display: 'hi' } }, facts), { starting: false });
    expect([held.project!.disabled, held.model.disabled, held.mode.disabled, held.directories.disabled]).toEqual([MESSAGE_HELD, MESSAGE_HELD, MESSAGE_HELD, MESSAGE_HELD]);
    expect(await held.model.set({ model: 'sonnet', effort: null })).toEqual({ ok: false, error: MESSAGE_HELD });
    expect(await held.project!.choose(null)).toEqual({ ok: false, error: MESSAGE_HELD });
    expect(facts.choose).not.toHaveBeenCalled();
  });

  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D1, D11 and §H): the "+" menu's Tools submenu is
  // bound only where the choice will be honoured: a `create` intent, on a spine that knows the choice, for a chat that
  // starts on this intent's own machine.
  describe('the Tools binding', () => {
    const HONOURED = { honoured: true, elsewhere: false };
    const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' };

    it('binds a create intent to its set, the full set when it holds none, and writes a choice through the patch', async () => {
      const h = hook();
      const b = intentBindings(h, { starting: false }, null, HONOURED);
      expect(b.tools).toMatchObject({ value: FULL_MAWS_TOOL_SET, disabled: null });
      expect(intentBindings(hook({ mawsTools: PARTIAL }), { starting: false }, null, HONOURED).tools?.value).toEqual(PARTIAL);
      expect(await b.tools!.set(PARTIAL)).toEqual({ ok: true });
      expect(h.patch.mock.calls.map(([p]) => p)).toEqual([{ mawsTools: PARTIAL }]);
    });

    it('shares the frame’s one disabled reason while starting or while the first message is held', async () => {
      expect(intentBindings(hook(), { starting: true }, null, HONOURED).tools?.disabled).toBe(STARTING);
      const h = hook({ message: { content: 'hi', display: 'hi' } });
      const held = intentBindings(h, { starting: false }, null, HONOURED).tools!;
      expect(held.disabled).toBe(MESSAGE_HELD);
      expect(await held.set(PARTIAL)).toEqual({ ok: false, error: MESSAGE_HELD });
      expect(h.patch).not.toHaveBeenCalled();
    });

    it('is absent for a fork, on a spine that predates the choice or has not answered, and by default', () => {
      expect(intentBindings(hook({ kind: 'fork' }), { starting: false }, null, HONOURED).tools).toBeNull();
      expect(intentBindings(hook(), { starting: false }, null, { honoured: false, elsewhere: false }).tools).toBeNull();
      expect(intentBindings(hook(), { starting: false }).tools).toBeNull();
    });

    it('is absent for a chat that will start on another machine, a set already chosen included, and back once it is not', () => {
      const chosen = hook({ mawsTools: PARTIAL });
      expect(intentBindings(chosen, { starting: false }, null, { honoured: true, elsewhere: true }).tools).toBeNull();
      expect(intentBindings(chosen, { starting: false }, null, HONOURED).tools?.value).toEqual(PARTIAL); // the intent kept it
    });

    it('is absent for a started session and for one nothing knows', () => {
      expect(liveBindings(status(APP), record(APP), {}, bridge().client).tools).toBeNull();
      expect(endedBindings().tools).toBeNull();
    });
  });

  it('applies a live session’s model, effort and directories through C3, and keeps location and branch read-only', async () => {
    const rulesAnswer = { ok: true, value: { state: { rules: [], workspaceDirectories: ['/a', '/held'], originalCwd: '/work/app-1', managedOnly: false } } };
    const { client, invoke } = bridge({ 'session.setModel': { ok: true, value: { ok: true, error: null, code: null } }, 'session.listPermissionRules': rulesAnswer });
    const s = { ...status(APP), cwd: '/work/app-1', model: { requested: 'sonnet', resolved: 'claude-sonnet' }, effort: 'medium' as const };
    const refresh = vi.fn();
    const b = liveBindings(s, record(APP), { models: null, directories: ['/a'], git: { repository: true, branch: 'main' }, refresh }, client);
    expect(b.location).toEqual({ path: '/work/app-1', branch: 'main', note: null }); // the word cut (C22): no line saying it is fixed
    expect(b.project).toBeNull(); // no project row once started
    expect(b.model.value).toEqual({ model: 'sonnet', effort: 'medium' }); // the model asked for (S-chip), the same one the engine runs
    await b.model.set({ model: 'haiku', effort: 'medium' });
    await b.model.set({ model: 'claude-sonnet', effort: 'high' });
    await b.directories.set(['/a', '/b']);
    expect(invoke.mock.calls).toEqual([
      ['session.setModel', { appSessionId: APP, model: 'haiku' }],
      ['session.setEffort', { appSessionId: APP, effort: 'high' }],
      ['session.listPermissionRules', { appSessionId: APP }], // read at the change: the engine's list, not the chip's
      ['session.applyFlagSettings', { appSessionId: APP, settings: { permissions: { additionalDirectories: ['/a', '/held', '/b'] } } }],
    ]);
    expect(refresh).toHaveBeenCalledTimes(1); // the chip re-reads the rules afterwards
    expect(b.mode.value).toBe('auto');
  });

  // UX wave U8c-2 (M4 decisions 1, 3 and 10): a live session's chip names the selector's working folder (the checkout, not
  // the folder inside it) and the branch recorded for it, ahead of the engine's status folder, which counts only while the
  // window holds no record.
  it('names the working folder and its recorded branch from the record, the status folder only without one', () => {
    const s = { ...status(APP), cwd: '/somewhere/else' };
    const W1 = '/repo/.claude/worktrees/w1';
    const moved = record(APP, { directory: '/repo', branch: 'main', agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } });
    expect(liveBindings(s, moved, {}).location).toMatchObject({ path: W1, branch: 'w1' });
    const inside = record(APP, { directory: `${W1}/src`, branch: 'w1', worktree: { path: W1, branch: 'w1' } });
    expect(liveBindings(s, inside, {}).location.path).toBe(W1); // a terminal session's chip names the same
    expect(liveBindings(s, null, {}).location.path).toBe('/somewhere/else');
  });

  // W9 (H2): the record's branch only until git has answered; git's answer after, the record never again
  it('names the branch by git once it has answered: its branch, "detached", or none for a folder that is no repository', () => {
    const s = { ...status(APP), cwd: '/tmp/not-a-repo' };
    const branchOf = (r: Parameters<typeof liveBindings>[1], git: LiveReads['git']) => liveBindings(s, r, { git }).location.branch;
    const onMain = { ...record(APP), branch: 'main' };
    const stale = { ...record(APP), branch: 'HEAD' }; // what the engine wrote in a non-repository, before migration 3
    // not yet answered: a branch the record names, never HEAD, never a placeholder
    expect([branchOf(onMain, null), branchOf(stale, null), branchOf(record(APP), null)]).toEqual(['main', null, null]);
    // answered: a checkout's branch, a detached checkout, a folder outside any repository (the record is not consulted)
    expect(branchOf(onMain, { repository: true, branch: 'topic' })).toBe('topic');
    expect(branchOf(onMain, { repository: true, branch: null })).toBe('detached');
    expect(branchOf(onMain, { repository: false })).toBeNull();
    // the watch's states as answers: a refusal for a non-repository is one; any other failure is not
    expect(gitAnswerOf({ status: null, error: 'not a git repository' })).toEqual({ repository: false });
    expect(gitAnswerOf({ status: null, error: 'spawn git ENOENT' })).toBeNull();
    expect(gitAnswerOf({ status: { branch: null }, error: null })).toEqual({ repository: true, branch: null });
    expect(gitAnswerOf(null)).toBeNull();
  });

  it('does not switch to the running model when it is re-picked by its option value', async () => {
    const { client, invoke } = bridge({ 'session.setModel': { ok: true, value: { ok: true, error: null, code: null } } });
    const s = { ...status(APP), model: { requested: 'sonnet', resolved: 'claude-sonnet-5' }, effort: 'medium' as const };
    const models = [{ value: 'sonnet', resolvedModel: 'claude-sonnet-5', displayName: 'Sonnet', description: '' }];
    const b = liveBindings(s, record(APP), { models }, client);
    expect(await b.model.set({ model: 'sonnet', effort: 'medium' })).toEqual({ ok: true });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('refuses a model the engine refused', async () => {
    const { client } = bridge({ 'session.setModel': { ok: true, value: { ok: false, error: 'unknown model', code: 'invalid' } } });
    const b = liveBindings(status(APP), record(APP), {}, client);
    expect(await b.model.set({ model: 'nope', effort: null })).toEqual({ ok: false, error: 'unknown model' });
  });

  // P2-A (2026-10-09; the execution document §5.6): with no ready process the chips follow the session's availability
  describe('a record with no ready process', () => {
    const ACQUIRED = { ok: true, value: { status: 'ready', appSessionId: APP, launched: true, joined: false } };
    const terminal = record(APP, { holder: { kind: 'terminal', pid: 4711 } });
    it.each([
      ['resumable', record(APP), null],
      ['failed', record(APP), null],
      ['needs_trust', record(APP), null],
      ['missing_directory', record(APP), null],
      ['starting', record(APP), null],
      ['foreign_held', terminal, 'Held by terminal · 4711'],
      ['archived', record(APP, { archived: true }), 'Archived · unarchive it to continue'],
    ] as const)('%s: every chip is %s', (availability, r, words) => {
      for (const s of [status(APP, { process: 'exited' }), null]) {
        const b = liveBindings(s, r, {}, bridge().client, availability);
        expect([b.model.disabled, b.mode.disabled, b.directories.disabled]).toEqual([words, words, words]);
      }
    });

    it('a model, mode or directory choice starts the session (chip), then applies as a live one does', async () => {
      const rulesAnswer = { ok: true, value: { state: { rules: [], workspaceDirectories: ['/a'], originalCwd: '/work/app-1', managedOnly: false } } };
      const { client, invoke } = bridge({ 'session.acquire': ACQUIRED, 'session.setModel': { ok: true, value: { ok: true, error: null, code: null } }, 'session.setPermissionMode': { ok: true, value: { refusal: null, error: null } }, 'session.listPermissionRules': rulesAnswer });
      const b = liveBindings(status(APP, { process: 'exited' }), record(APP), {}, client, 'resumable');
      expect(await b.model.set({ model: 'haiku', effort: null })).toEqual({ ok: true });
      expect(await b.mode.set('plan')).toEqual({ ok: true });
      expect(await b.directories.set(['/b'])).toEqual({ ok: true });
      expect(invoke.mock.calls.map((call) => [call[0], ((call as unknown[])[1] as { reason?: string }).reason ?? null])).toEqual([
        ['session.acquire', 'chip'],
        ['session.setModel', null],
        ['session.acquire', 'chip'],
        ['session.setPermissionMode', null],
        ['session.acquire', 'chip'],
        ['session.listPermissionRules', null],
        ['session.applyFlagSettings', null],
      ]);
    });

    it('an attempt that does not end ready applies nothing and says why; a holder or an archive asks nothing', async () => {
      const { client, invoke } = bridge({ 'session.acquire': { ok: true, value: { status: 'missing_directory', appSessionId: APP, directory: '/gone' } } });
      const b = liveBindings(null, record(APP), {}, client, 'resumable');
      expect(await b.model.set({ model: 'haiku', effort: null })).toEqual({ ok: false, error: 'Directory not found: /gone' });
      expect(await b.mode.set('plan')).toEqual({ ok: false, error: 'Directory not found: /gone' });
      expect(await b.directories.set(['/b'])).toEqual({ ok: false, error: 'Directory not found: /gone' });
      expect(invoke.mock.calls.map(([name]) => name)).toEqual(['session.acquire', 'session.acquire', 'session.acquire']);
      invoke.mockClear();
      const held = liveBindings(null, terminal, {}, client, 'foreign_held');
      expect(await held.model.set({ model: 'haiku', effort: null })).toEqual({ ok: false, error: 'Held by terminal · 4711' });
      expect(await held.directories.set(['/b'])).toEqual({ ok: false, error: 'Held by terminal · 4711' });
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  it('reads the workspace directories the engine lists as paths', () => {
    expect(workspaceDirectoriesOf(['/a', { path: '/b' }, 7, { nope: true }])).toEqual(['/a', '/b']);
  });
});

// UX wave U4a (l3-input-14, decision 19): the chip reads the model's name, then Fast while fast mode is on and the
// effort in words (`modelName`), never "Default"
describe('the model chip names the model and the effort the engine uses', () => {
  const catalogue = [
    { value: 'default', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Opus 5.5 (1M context)' },
    { value: 'fable', resolvedModel: 'claude-fable-5-1[1m]', displayName: 'Fable 5.1' },
    { value: 'claude/sol', resolvedModel: 'claude/sol', displayName: 'sol', description: 'From gateway' },
  ];

  it('an unstarted tab: the intent first, then the user’s settings, then what `default` runs', () => {
    const h = hook();
    h.options.models = catalogue;
    expect(intentBindings(h, { starting: false }).model.label).toBe('Opus 5.5');
    expect(intentBindings(h, { starting: false }, { model: 'fable', effortLevel: null, defaultMode: 'auto' }).model.label).toBe('Fable 5.1');
    const chosen = hook({ model: 'claude/sol', effort: 'high' });
    chosen.options.models = catalogue;
    expect(intentBindings(chosen, { starting: false }, { model: 'fable', effortLevel: 'xhigh', defaultMode: null }).model.label).toBe('sol High');
  });

  // A settings file with `effortLevel: high` and `modelSettings['claude-haiku-5-5'].effortLevel: low` starts Haiku at Low
  // (spikes/protocol-probe/fixtures/pass3/uxwave/uxwave-models-claude-haiku-5-5.jsonl's settings), and only the first of
  // the two is read here
  it('an unstarted tab names no effort nobody chose: the settings’ top-level one is not what a model starts at', () => {
    const h = hook({ model: 'fable' });
    h.options.models = catalogue;
    expect(intentBindings(h, { starting: false }, { model: null, effortLevel: 'high', defaultMode: null }).model.label).toBe('Fable 5.1');
    const chosen = hook({ model: 'fable', effort: 'low' });
    chosen.options.models = catalogue;
    expect(intentBindings(chosen, { starting: false }, { model: null, effortLevel: 'high', defaultMode: null }).model.label).toBe('Fable 5.1 Low');
  });

  it('an unstarted mode is the intent’s, else the user’s defaultMode, else auto; auto is off for a row that does not say it holds auto', () => {
    expect(intentBindings(hook(), { starting: false }).mode.value).toBe('auto');
    expect(intentBindings(hook(), { starting: false }, { model: null, effortLevel: null, defaultMode: 'plan' }).mode.value).toBe('plan');
    expect(intentBindings(hook({ permissionMode: 'default' }), { starting: false }, { model: null, effortLevel: null, defaultMode: 'plan' }).mode.value).toBe('default');
    const haiku = hook({ model: 'haiku' });
    haiku.options.models = [{ value: 'haiku', displayName: 'Haiku' }]; // reads.jsonl seq 3: the key is absent
    expect(intentBindings(haiku, { starting: false }).mode.autoUnavailable).toBe('This model does not support auto mode');
  });

  it('a live session: the resolved model by its named row, with the effort get_settings applied, else the requested one', () => {
    const s = { ...status(APP), model: { requested: null, resolved: 'claude-opus-5-5[1m]' }, effort: null };
    expect(liveBindings(s, record(APP), { modelNames: catalogue, effort: 'high' }).model.label).toBe('Opus 5.5 High');
    expect(liveBindings(s, record(APP), { modelNames: catalogue }).model.label).toBe('Opus 5.5');
    expect(liveBindings({ ...s, effort: 'max' }, record(APP), { modelNames: catalogue }).model.label).toBe('Opus 5.5 Max');
    expect(liveBindings({ ...s, model: { requested: 'claude/sol', resolved: 'claude/sol' } }, record(APP), { modelNames: catalogue, effort: 'xhigh' }).model.label).toBe('sol Extra high');
    expect(liveBindings({ ...s, model: { requested: 'haiku', resolved: 'claude-haiku-4-5-20251001' } }, record(APP), { modelNames: catalogue, effort: null }).model.label).toBe('Haiku 4.5');
  });

  it('a live session says Fast while the engine’s status has fast mode on, and gives the chip its parts', () => {
    const s = { ...status(APP), model: { requested: null, resolved: 'claude-opus-5-5[1m]' }, effort: null };
    const on = liveBindings({ ...s, fastMode: { state: 'on', disabledReason: null } }, record(APP), { modelNames: catalogue, effort: 'high' }).model;
    expect(on.label).toBe('Opus 5.5 Fast High');
    expect(on.name).toEqual({ name: 'Opus 5.5', fast: true, effort: 'High', text: 'Opus 5.5 Fast High', display: 'Opus 5.5', alias: 'opus' });
    expect(liveBindings({ ...s, fastMode: { state: 'cooldown', disabledReason: null } }, record(APP), { modelNames: catalogue, effort: 'high' }).model.label).toBe('Opus 5.5 High');
    expect(liveBindings(null, record(APP, { model: { requested: null, resolved: 'claude-opus-5-5[1m]' } }), { modelNames: catalogue }).model.name?.fast).toBe(false); // no status: none
    expect(liveBindings({ ...s, model: { requested: null, resolved: null } }, record(APP, { model: { requested: null, resolved: null } }), { modelNames: catalogue }).model.name).toBeNull();
    expect(endedBindings().model).toMatchObject({ label: 'Model', name: null });
  });

  // The sitting's A1.6 (P2-F wave S, S-chip): on a live session the closed chip kept the init frame's model after a
  // set_model until the next turn's init frame, while the picker already checked the new one. One rule: the chip names
  // the model asked for, marked as requested, until the engine reports running it.
  it('a live session names the model asked for, marked as requested, until an init frame reports it', () => {
    const s = { ...status(APP), model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' }, effort: null };
    const asked = { ...s, model: { requested: 'fable', resolved: 'claude-opus-5-5[1m]' } }; // set_model accepted, no turn since
    expect(liveBindings(asked, record(APP), { modelNames: catalogue, effort: 'medium' }).model).toMatchObject({ label: 'Fable 5.1 Medium', requested: true });
    expect(liveBindings(asked, record(APP), { modelNames: catalogue, effort: 'medium' }).model.value.model).toBe('fable');
    // the next init frame runs it: no longer marked
    expect(liveBindings({ ...s, model: { requested: 'fable', resolved: 'claude-fable-5-1[1m]' } }, record(APP), { modelNames: catalogue, effort: 'medium' }).model).toMatchObject({ label: 'Fable 5.1 Medium', requested: false });
    // an alias and the id it resolves to, `default` and what it runs, a family id with no row: the same model, unmarked
    expect(liveBindings(s, record(APP), { modelNames: catalogue }).model.requested).toBe(false);
    expect(liveBindings({ ...s, model: { requested: 'default', resolved: 'claude-opus-5-5[1m]' } }, record(APP), { modelNames: catalogue }).model.requested).toBe(false);
    expect(liveBindings({ ...s, model: { requested: 'haiku', resolved: 'claude-haiku-4-5-20251001' } }, record(APP), { modelNames: catalogue }).model.requested).toBe(false);
    // `default` with no catalogue to say what it runs: nothing to compare, so the reported model, unmarked (never "default")
    expect(liveBindings({ ...s, model: { requested: 'default', resolved: 'claude-opus-5-5[1m]' } }, record(APP), {}).model).toMatchObject({ label: 'Opus 5.5', requested: false });
    // nothing reported yet (a launch before its first turn): the model asked for, marked until the engine reports it
    expect(liveBindings({ ...s, model: { requested: 'fable', resolved: null } }, record(APP), { modelNames: catalogue }).model).toMatchObject({ label: 'Fable 5.1', requested: true });
    // nothing asked and nothing reported: no model to name, nothing marked
    const none = { requested: null, resolved: null };
    expect(liveBindings({ ...s, model: none }, record(APP, { model: none }), { modelNames: catalogue }).model).toMatchObject({ label: 'Model', requested: false });
    // a record with no process reads the same way: what it asked for, marked while its last run reported another
    expect(liveBindings(null, record(APP, { model: { requested: 'fable', resolved: 'claude-opus-5-5[1m]' } }), { modelNames: catalogue }).model).toMatchObject({ label: 'Fable 5.1', requested: true });
  });

  // A session a terminal ran and nothing runs now: its record names no model and no mode, its transcript does
  it('what a session last ran names its chips where nothing nearer does, and never a model still being asked for', () => {
    const last = { model: 'claude-opus-5-5[1m]', effort: 'medium' as const, foreign: true, mode: { value: 'plan' as const, at: '2026-12-01T10:00:00.000Z' }, at: '2026-12-01T10:00:00.000Z' };
    const none = record(APP, { model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'auto', effective: 'auto', refusal: null } });
    const atRest = withLastRun(liveBindings(null, none, { modelNames: catalogue }), last, catalogue);
    expect(atRest.model).toMatchObject({ label: 'Opus 5.5 Medium', requested: false });
    expect(atRest.mode, 'what the next message starts it in').toMatchObject({ value: 'auto' });
    const held = { ...none, holder: { kind: 'terminal' as const, pid: 42 } };
    expect(withLastRun(liveBindings(null, held, { modelNames: catalogue }, undefined, 'foreign_held'), last, catalogue).mode).toMatchObject({ value: 'plan', reportedAt: Date.parse(last.at) });
    expect(withLastRun(endedBindings(), last, []).model.label).toBe('Opus 5.5 Medium');
    const asked = liveBindings(null, record(APP, { model: { requested: 'fable', resolved: 'claude-opus-5-5[1m]' } }), { modelNames: catalogue });
    expect(withLastRun(asked, last, catalogue).model).toBe(asked.model);
    expect(withLastRun(asked, null, catalogue)).toBe(asked);
  });

  // The review of S-chip: the chip reads the request the selector holds (widgets/model.ts), so a choice in flight and an
  // explicit Default show at once, marked until the engine reports running them.
  it('a request held by the selector: a dormant choice while the session starts, and an explicit Default', () => {
    const rows = [...catalogue, { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku' }];
    const exited = { ...status(APP), process: 'exited' as const, model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' }, effort: null };
    // the session is still starting for the choice: no status names it yet
    expect(liveBindings(exited, record(APP), { modelNames: rows, asked: { value: 'fable' } }).model).toMatchObject({ label: 'Fable 5.1', requested: true });
    expect(liveBindings(null, record(APP, { model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' } }), { modelNames: rows, asked: { value: 'fable' } }).model).toMatchObject({ label: 'Fable 5.1', requested: true });
    // Default asked for while Haiku runs: the status's requested is null either way; the held request tells them apart
    const onHaiku = { ...status(APP), model: { requested: null, resolved: 'claude-haiku-5-5' }, effort: null };
    expect(liveBindings(onHaiku, record(APP), { modelNames: rows }).model).toMatchObject({ label: 'Haiku 5.5', requested: false });
    const asked = liveBindings(onHaiku, record(APP), { modelNames: rows, asked: { value: null } }).model;
    expect(asked).toMatchObject({ label: 'Opus 5.5', requested: true }); // what Default runs, never "default"
    expect(asked.value.model).toBeNull();
    // the engine reports what Default runs: no longer marked
    expect(liveBindings({ ...onHaiku, model: { requested: null, resolved: 'claude-opus-5-5[1m]' } }, record(APP), { modelNames: rows, asked: { value: null } }).model).toMatchObject({ label: 'Opus 5.5', requested: false });
    // Default with no catalogue to say what it runs: marked, and named by no model rather than by "default"
    expect(liveBindings(onHaiku, record(APP), { asked: { value: null } }).model).toMatchObject({ label: 'Model', requested: true });
  });

  // The review of S-chip: the alias is for display only; acknowledgement compares the exact ids through the catalogue.
  it('a model asked for that reads like the reported one is still marked until the engine runs it', () => {
    const rows = [
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
      { value: 'claude/vendor-a/glm', resolvedModel: 'claude/vendor-a/glm', displayName: 'GLM (A)' },
      { value: 'claude/vendor-b/glm', resolvedModel: 'claude/vendor-b/glm', displayName: 'GLM (B)' },
    ];
    const chip = (requested: string, resolved: string) => liveBindings({ ...status(APP), model: { requested, resolved }, effort: null }, record(APP), { modelNames: rows }).model;
    expect(chip('haiku', 'claude-haiku-4-5-20251001')).toMatchObject({ label: 'Haiku 5.5', requested: true }); // Haiku 5.5 asked for, 4.5 still running
    expect(chip('claude/vendor-a/glm', 'claude/vendor-b/glm')).toMatchObject({ label: 'GLM', requested: true }); // two providers' GLM
    expect(chip('haiku', 'claude-haiku-5-5')).toMatchObject({ label: 'Haiku 5.5', requested: false });
  });

  it('re-picking the running model while another is asked for switches back to it', async () => {
    const { client, invoke } = bridge({ 'session.setModel': { ok: true, value: { ok: true, error: null, code: null } } });
    const s = { ...status(APP), model: { requested: 'fable', resolved: 'claude-opus-5-5[1m]' }, effort: null };
    const b = liveBindings(s, record(APP), { models: catalogue.map((m) => ({ description: '', ...m })) }, client);
    expect(await b.model.set({ model: 'opus', effort: null })).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith('session.setModel', { appSessionId: APP, model: 'opus' });
  });
});
