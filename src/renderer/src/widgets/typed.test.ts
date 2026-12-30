// A typed `/<widget> <args>` at Enter (the architect's correction of 2026-09-29): a fully resolved argument applies
// through the widget's own control and toasts the outcome in the widget's words; anything else answers false, and the
// editor opens the widget with its argument. Model, effort, permissions and fast, both cases each.
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { ipc } from '../ipc/client';
import { useComposerStore } from '../stores/composer';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { applyFlagSettings, resetModelRequests } from './model';
import { addressOf } from '@shared/machine/address';
import { RUN_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { leaveRl2, overRl2 } from '../test-support/code-disk'; // ticket 627
import { TYPED_APPLY } from './typed';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const READY_ID = 'app-7412a115' as AppSessionId // ready, idle, routed, auto, on Sonnet
const READY = at(READY_ID);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  window.maws = backend.bridge();
  // the sessions store follows the backend's statuses, as connectShell does in the app
  useSessions.setState({ engine: new Map([[READY, lifted(backend.status(READY_ID))]]) });
  ipc.on('session.status', (event) => useSessions.getState().applyStatus(event, TEST_MACHINE));
});
afterEach(() => {
  delete (window as { maws?: unknown }).maws;
  useSessions.setState({ engine: new Map() });
  useComposerStore.setState({ models: new Map() });
  useNotices.setState({ notices: [] });
  resetModelRequests();
});

const controls = (command: string) => backend.calls.filter((c) => c.command === command).map((c) => c.input);
const toasts = () => useNotices.getState().notices.filter((n) => n.kind === 'toast').map((n) => [n.level, n.text]);
const toastSoon = () => expect.poll(toasts);
const setStatus = (patch: Partial<EngineSessionStatus>) => useSessions.setState({ engine: new Map([[READY, lifted(backend.emitStatus(READY_ID, patch))]]) });

describe('model', () => {
  it('/model opus applies set_model and toasts the widget’s words', async () => {
    expect(await TYPED_APPLY.model!(READY, 'opus')).toBe(true);
    await toastSoon().toEqual([['info', 'Model · Opus 5.5']]);
    expect(controls('session.setModel')).toEqual([{ appSessionId: READY_ID, model: 'opus' }]);
  });

  it('opens instead for an unknown name, a gateway model in auto (its local-lane note first), or no ready process', async () => {
    expect(await TYPED_APPLY.model!(READY, 'hiaku')).toBe(false);
    expect(await TYPED_APPLY.model!(READY, 'claude/astra')).toBe(false);
    setStatus({ process: 'exited' });
    expect(await TYPED_APPLY.model!(READY, 'opus')).toBe(false);
    expect(controls('session.setModel')).toEqual([]);
  });

  // M4 fix wave re-review, carried Minor: the editor stops waiting after a short bound and opens the widget, so a
  // decision that arrives later is too late and applies nothing
  it('a decision the editor stopped waiting for applies nothing and answers false', async () => {
    const late = new AbortController();
    const deciding = TYPED_APPLY.model!(READY, 'opus', late.signal); // the catalogue is not held: one list_models first
    late.abort();
    expect(await deciding).toBe(false);
    expect(controls('session.setModel')).toEqual([]);
    const done = new AbortController();
    done.abort();
    for (const [name, args] of [['effort', 'high'], ['fast', 'off'], ['permissions', 'acceptEdits']] as const) expect(await TYPED_APPLY[name]!(READY, args, done.signal), name).toBe(false);
    expect(backend.calls.map((c) => c.command).filter((c) => c !== 'session.listModels')).toEqual([]);
  });

  it('a refused set_model toasts the code in words with the engine’s error', async () => {
    backend.script('session.setModel', () => ({ ok: false, error: 'not here', code: 'catalog_unknown' }));
    expect(await TYPED_APPLY.model!(READY, 'haiku')).toBe(true);
    await toastSoon().toEqual([['warning', "Not in the engine's catalogue · not here"]]);
  });
});

describe('effort', () => {
  it('/effort high applies set_effort; /effort auto clears to the engine default', async () => {
    expect(await TYPED_APPLY.effort!(READY, 'high')).toBe(true);
    expect(await TYPED_APPLY.effort!(READY, 'auto')).toBe(true);
    await toastSoon().toEqual([
      ['info', 'Effort · high'],
      ['info', "Effort · the model's default"],
    ]);
    expect(controls('session.setEffort')).toEqual([{ appSessionId: READY_ID, effort: 'high' }, { appSessionId: READY_ID, effort: null }]);
  });
});

describe('permissions', () => {
  it('/permissions acceptEdits applies set_permission_mode and toasts the mode', async () => {
    expect(await TYPED_APPLY.permissions!(READY, 'acceptEdits')).toBe(true);
    await toastSoon().toEqual([['info', 'Permission mode · Accept edits']]);
    expect(controls('session.setPermissionMode')).toEqual([{ appSessionId: READY_ID, mode: 'acceptEdits' }]);
  });

  // W3: Haiku's live row omits `supportsAutoMode` (reads.jsonl seq 3), which the gate now reads as no auto, so the widget
  // opens and says why instead of sending a set_permission_mode the engine refuses (auto-routed seq 156)
  it('auto on Haiku opens the widget, which says why, and sends nothing', async () => {
    setStatus({ model: { requested: 'haiku', resolved: 'claude-haiku-4-5-20251001' }, permissionMode: { requested: 'default', effective: 'default', refusal: null } });
    expect(await TYPED_APPLY.permissions!(READY, 'auto')).toBe(false);
    expect(controls('session.setPermissionMode')).toEqual([]);
  });

  it('auto, its model list answered after the editor stopped waiting and opened the widget, does not change the mode by itself', async () => {
    setStatus({ model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' }, permissionMode: { requested: 'default', effective: 'default', refusal: null } });
    const late = new AbortController();
    const deciding = TYPED_APPLY.permissions!(READY, 'auto', late.signal);
    late.abort(); // the list still out
    expect(await deciding).toBe(false);
    expect(controls('session.setPermissionMode')).toEqual([]);
    expect(await TYPED_APPLY.permissions!(READY, 'auto')).toBe(true); // in time, it applies
  });

  it('opens instead for bypassPermissions (it asks first) and for a word that is no mode', async () => {
    expect(await TYPED_APPLY.permissions!(READY, 'bypassPermissions')).toBe(false);
    expect(await TYPED_APPLY.permissions!(READY, 'yolo')).toBe(false);
    expect(controls('session.setPermissionMode')).toEqual([]);
  });
});

describe('fast', () => {
  it('/fast off on Opus applies apply_flag_settings { fastMode: false }', async () => {
    setStatus({ model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' } });
    expect(await TYPED_APPLY.fast!(READY, 'off')).toBe(true);
    await toastSoon().toEqual([['info', 'Fast mode · off']]);
    expect(controls('session.applyFlagSettings')).toEqual([{ appSessionId: READY_ID, settings: { fastMode: false } }]);
  });

  // Ticket 627, RW10 G10: `/fast off` (and the selector's switch) for a session on another machine goes there; a machine
  // too old for it is said, and nothing is sent
  it('applies Fast for a session on another machine that takes it, and sends nothing to one too old', async () => {
    const elsewhere = addressOf(OTHER_MACHINE, 'app-B' as AppSessionId);
    onTestFinished(leaveRl2);
    overRl2(elsewhere, { capabilities: [] });
    expect(await applyFlagSettings({ appSessionId: elsewhere, settings: { fastMode: false } })).toMatchObject({ ok: false, error: expect.stringMatching(/^Can’t change Fast on .* yet\. Update MAWS on /) });
    expect(controls('session.applyFlagSettings')).toEqual([]);
    overRl2(elsewhere, { capabilities: [RUN_ACTS_CAPABILITY] });
    await applyFlagSettings({ appSessionId: elsewhere, settings: { fastMode: false } });
    expect(controls('session.applyFlagSettings')).toEqual([{ appSessionId: 'app-B', settings: { fastMode: false } }]);
  });

  it('applies no setting to a launch that began while the models were read: the widget opens on it', async () => {
    setStatus({ model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' }, launchId: 'L-before' as never });
    const deciding = [TYPED_APPLY.fast!(READY, 'off'), TYPED_APPLY.model!(READY, 'sonnet'), TYPED_APPLY.effort!(READY, 'high')];
    setStatus({ launchId: 'L-after' as never });
    expect(await Promise.all(deciding)).toEqual([false, false, false]);
    for (const command of ['session.applyFlagSettings', 'session.setModel', 'session.setEffort']) expect(controls(command)).toEqual([]);
  });

  it('opens instead for /fast on (its lane warning first) and on a model without fast mode', async () => {
    setStatus({ model: { requested: 'opus', resolved: 'claude-opus-5-5[1m]' } });
    expect(await TYPED_APPLY.fast!(READY, 'on')).toBe(false);
    setStatus({ model: { requested: 'sonnet', resolved: 'claude-sonnet-5[1m]' } });
    expect(await TYPED_APPLY.fast!(READY, 'off')).toBe(false);
    expect(controls('session.applyFlagSettings')).toEqual([]);
  });
});
