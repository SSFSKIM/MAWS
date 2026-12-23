// Ticket 851, M3 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D4–D10, R4-4): the spine's prestart of a New
// chat's engine. `session.intent.prestart` checks the intent with the guards Send uses and builds the spec Send builds,
// writing nothing; its request is fenced by an epoch (a discard, a Send, a withdraw or a newer request ends it); a
// launch-relevant patch asks again after it has answered; Send passes `adopt` with the key and writes the adopted
// engine's id to the intent's progress.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { SetupIntent } from '@shared/sessions/intent';
import { ENGINE_PRESTART_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { NATIVE_TO_HUMAN_ENV } from '@shared/owner/contract';
import { SessionHarness, type HarnessOptions } from '../../../test/support/session-harness';
import { DOWN_RELAY, OK_RELAY } from '../../../test/support/session-host';
import { installToHumanPlugin } from '../../../test/support/to-human-plugin';
import { OwnerChannelLaunches } from '../owner/launch';
import { C10_SETTING_DEFAULTS, type C10Settings } from './launch-mapping';
import { RELAY_URL } from '../../engine-host/launch';
import type { IntentStore } from './intents';

vi.mock('electron', () => {
  throw new Error('SessionService must not load Electron');
});

const OWNER = 'spine-root-1';
const MESSAGE = { content: 'Reply OK', display: 'Reply OK' };
const machineSettings = (): C10Settings => ({ ...C10_SETTING_DEFAULTS, gateway: { ...C10_SETTING_DEFAULTS.gateway, route: 'machine' } });

let h: SessionHarness;
afterEach(() => h?.dispose());

async function harness(opts: HarnessOptions = {}): Promise<SessionHarness> {
  h?.dispose();
  h = await new SessionHarness({ prestart: { owner: OWNER }, ...opts }).start();
  h.trustDirectory(h.work);
  return h;
}

// the window's ask, with the token it mints for the request (M3's fix wave: the window knows it before any answer)
const ask = (id: AppSessionId, token: string = randomUUID()) => h.service.prestart(id, token);
const create = async (path = h.work) => (await h.service.create({ projectId: null, location: { kind: 'directory', path } })).appSessionId;
const intentFile = (id: string): SetupIntent | null => {
  const path = join(h.userData, 'sessions', 'intents', `${id}.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as SetupIntent) : null;
};
// the intent as the service holds it, set directly (a shape no command makes on a create intent: a fork's, a failure's)
const putIntent = (intent: SetupIntent) => (h.service as unknown as { deps: { intents: IntentStore } }).deps.intents.put(intent);
const prestartCalls = () => h.host.calledWith('session.prestart') as { spec: LaunchSpec; key: string; owner: string }[];
// the withdraws by the generation they name (each also names the spine's request: the xhigh panel, scalpel-2 finding 4)
const withdrawCalls = () => (h.host.calledWith('session.prestart.withdraw') as { appSessionId: string; generation?: number }[]).map(({ appSessionId, generation }) => ({ appSessionId, generation }));
const launchCalls = () => h.host.calledWith('session.launch') as { spec: LaunchSpec; adopt?: { key: string } }[];
const butPin = ({ sessionId: _pin, ...rest }: LaunchSpec) => (void _pin, rest);
const userSettings = (value: object) => writeFileSync(join(h.trust.configHome, 'settings.json'), JSON.stringify(value));
const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
};

// the owner channel's style read held at its first declaration read
const heldStyleRead = () => {
  const held = gate();
  let reached = false;
  let holds = true;
  const opts: HarnessOptions = {
    ownerChannel: (index) => new OwnerChannelLaunches({
      store: index.ownerChannel, appEnabled: () => true, systemRoot: join(h?.root ?? '/', 'no-system-root'), log: () => {}, modRoute: true,
      readDeclaration: async () => {
        if (holds) {
          holds = false;
          reached = true;
          await held.opened;
        }
        return true;
      },
    }),
  };
  return { opts, reached: () => reached, release: held.open };
};

describe('session.intent.prestart: the spec Send builds, nothing written', () => {
  it('dispatches the spine root’s prestart and answers its token; the intent, the index and the owner channel are untouched', async () => {
    await harness();
    const id = await create();
    const before = intentFile(id);
    const events = h.events.length;
    const answer = await ask(id);
    expect(answer).toEqual({ status: 'started', token: expect.any(String) });
    expect(prestartCalls()).toHaveLength(1);
    expect(prestartCalls()[0]).toMatchObject({ owner: OWNER, spec: { appSessionId: id, cwd: h.work } });
    expect(intentFile(id)).toEqual(before);
    expect(h.events.slice(events).filter((e) => e.name === 'session.intent.changed')).toEqual([]);
    expect(h.index.sessions.get(id)).toBeNull();
    expect(h.host.launches).toEqual([]);
  });

  it('Send adopts it: one engine start, its spec the prestart’s but for the pin, and the engine’s id written to progress before progress.launch', async () => {
    await harness();
    const id = await create();
    await ask(id);
    const prestarted = prestartCalls()[0]!;
    const engineId = h.host.prestarts.get(id)!.engineSessionId;
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toEqual({ status: 'starting', appSessionId: id });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready', outcome: { kind: 'ready', engineSessionId: engineId } });
    expect(launchCalls()).toHaveLength(1);
    expect(launchCalls()[0]!.adopt).toEqual({ key: prestarted.key });
    expect(butPin(launchCalls()[0]!.spec)).toEqual(butPin(prestarted.spec));
    expect(h.host.adoptions).toHaveLength(1);
    expect(h.host.starts).toBe(1);
    const progress = h.events.filter((e) => e.name === 'session.intent.changed').map((e) => (e.payload as { intent: SetupIntent | null }).intent?.progress).filter((p) => p !== undefined);
    const pinWrite = progress.findIndex((p) => p.engineSessionId === engineId);
    expect(pinWrite).toBeGreaterThan(-1);
    expect(progress[pinWrite]!.launch).toBeNull(); // right after the answer, before progress.launch
    expect(h.index.sessions.get(id)!.engineSessionId).toBe(engineId);
  });

  it('on the machine route: the same spec as Send’s, the route and the legacy field the host is sent included, and Send adopts it', async () => {
    await harness({ settings: machineSettings });
    const id = await create();
    expect(intentFile(id)!.route).toBe('machine');
    expect(await ask(id)).toMatchObject({ status: 'started' });
    const prestarted = prestartCalls()[0]!;
    expect(prestarted.spec).toMatchObject({ route: 'machine', gateway: 'direct' });
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(butPin(launchCalls()[0]!.spec)).toEqual(butPin(prestarted.spec));
    expect(h.host.adoptions).toHaveLength(1);
  });
});

describe('the owner channel: decided without writing at the prestart, reserved at Send', () => {
  const owned = (store: (index: SessionHarness['index']) => OwnerChannelLaunches['deps']['store']): HarnessOptions => ({
    ownerChannel: (index) => new OwnerChannelLaunches({ store: store(index), appEnabled: () => true, systemRoot: join(h?.root ?? '/', 'no-system-root'), log: () => {}, modRoute: true }),
  });

  it('a mod that declares 9: the prestart carries 9 and reserves nothing; Send reserves 9 and adopts', async () => {
    await harness(owned((index) => index.ownerChannel));
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    await ask(id);
    expect((prestartCalls()[0]!.spec.extraSettings?.env as Record<string, string>)[NATIVE_TO_HUMAN_ENV]).toBe('9');
    expect(h.index.ownerChannel.session(id)?.advertised ?? null).toBeNull();
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(h.index.ownerChannel.session(id)).toMatchObject({ advertised: { number: 9 } });
    expect(h.host.adoptions).toHaveLength(1);
  });
});

describe('eligibility: the guards Send uses, each rule skipping with nothing dispatched or written', () => {
  type Case = [string, () => Promise<AppSessionId>, HarnessOptions?];
  const shaped = (over: (intent: SetupIntent) => Partial<SetupIntent>) => async () => {
    const id = await create();
    const intent = intentFile(id)!;
    await putIntent({ ...intent, ...over(intent) });
    return id;
  };
  const cases: Case[] = [
    ['a host that does not list engine.prestart', async () => ((h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_PRESTART_CAPABILITY)), create())],
    ['a fork', shaped(() => ({ kind: 'fork', source: { appSessionId: 'f0f0f0f0-0000-4000-8000-000000000002' as AppSessionId, engineSessionId: 'f0f0f0f0-0000-4000-8000-000000000003' as SessionId, rewindTo: null } }))],
    ['a new worktree', shaped(() => ({ location: { kind: 'newWorktree', repoRoot: h.work, name: 'feature', branch: { kind: 'new', name: 'feature', base: 'HEAD' } } }))],
    ['trust unanswered for a folder not trusted', async () => create(h.dir('untrusted'))],
    ['trust accepted where the trust bootstrap would run', async () => {
      const id = await create(h.dir('to-bootstrap'));
      await h.service.patch(id, { trust: 'accepted' });
      return id;
    }],
    ['a relay that is down on the gateway route (the cached read)', async () => ((h.host.relay = DOWN_RELAY), create())],
    ['the launch gate refusing', async () => create(), { launchGate: async () => ({ reason: 'binary_settings', message: 'not yet' }) }],
    ['no prestart owner (the switch off)', async () => create(), { prestart: undefined }],
  ];

  for (const [rule, make, opts] of cases) {
    it(`skips ${rule}`, async () => {
      await harness(opts);
      const id = await make();
      const before = intentFile(id);
      const events = h.events.length;
      const answer = await ask(id);
      expect(answer).toMatchObject({ status: 'skipped', token: null, reason: expect.any(String) });
      expect(prestartCalls()).toEqual([]);
      expect(intentFile(id)).toEqual(before);
      expect(h.events.slice(events).filter((e) => e.name === 'session.intent.changed')).toEqual([]);
      expect(h.index.sessions.get(id)).toBeNull();
    });
  }
});

describe('the epoch (R4-4): what ends a request, and withdraw by token', () => {

  it('a request held in the owner style read while a discard completes, then released: nothing dispatched', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    const asked = ask(id);
    await h.until(style.reached);
    await h.service.discard(id);
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
  });

  it('the same with a Send: nothing dispatched, and Send launches as today, with no adopt', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    const asked = ask(id);
    await h.until(style.reached);
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped', token: null });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(prestartCalls()).toEqual([]);
    expect(launchCalls()[0]).not.toHaveProperty('adopt');
  });

  it('a newer request ends the older one: the older token withdraws nothing, the newer one withdraws what serves it', async () => {
    await harness();
    const id = await create();
    const first = await ask(id);
    const second = await ask(id);
    expect(second).toMatchObject({ status: 'running' }); // the same launch, already the host's
    expect(second.token).not.toBe(first.token);
    await h.service.withdrawPrestart(id, first.token!);
    expect(withdrawCalls()).toEqual([]);
    await h.service.withdrawPrestart(id, second.token!);
    expect(withdrawCalls()).toEqual([{ appSessionId: id, generation: 1 }]);
    expect(h.host.prestarts.size).toBe(0);
  });

  it('a withdraw while a patch’s request is on its way waits for that request’s answer and withdraws the generation it was given', async () => {
    await harness();
    const id = await create();
    const { token } = await ask(id);
    const held = gate();
    h.host.prestartGate = held.opened;
    await h.service.patch(id, { effort: 'high' });
    await h.until(() => prestartCalls().length === 2); // the replacement, held at the host
    const withdrawn = h.service.withdrawPrestart(id, token!);
    expect(withdrawCalls()).toEqual([]); // queued behind the request on its way (M3's review, finding 9)
    held.open();
    await withdrawn;
    expect(withdrawCalls()).toEqual([{ appSessionId: id, generation: 2 }]);
    expect(h.host.prestarts.size).toBe(0);
  });

  it('a draft-only patch asks nothing again; a patch that makes the intent ineligible withdraws', async () => {
    await harness();
    const id = await create(h.dir('declined'));
    await h.service.patch(id, { trust: 'declined' });
    await ask(id);
    await h.service.patch(id, { draft: { doc: { type: 'doc' }, attachments: [], updatedAt: '2026-11-24T00:00:00.000Z' } });
    await h.service.work.settled(); // a request a patch asks is counted in the service's work
    expect(prestartCalls()).toHaveLength(1);
    await h.service.patch(id, { trust: 'unanswered' });
    await h.until(() => withdrawCalls().length === 1);
    expect(withdrawCalls()).toEqual([{ appSessionId: id, generation: 1 }]);
    expect(prestartCalls()).toHaveLength(1);
  });

  it('two windows: a withdraw arriving after the other window’s Send does nothing, and Send adopts', async () => {
    await harness();
    const id = await create();
    const { token } = await ask(id); // window A
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'starting' }); // window B
    await h.service.withdrawPrestart(id, token!); // window A picks another machine
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(withdrawCalls()).toEqual([]);
    expect(h.host.adoptions).toHaveLength(1);
  });
});

describe('a crash at each step of today’s order, with an adopted launch: what recovery makes of it is what it makes of today’s', () => {
  // What a restart leaves of the intent's attempt, without the ids (an adopted engine runs under its own id, today's under
  // the guards' pin): whether the intent stands and how, whether the record stands, and whether it is bound to the engine.
  let adoptedPin: string | null = null;
  let adoptedEngine: string | null = null;
  async function crashAt(step: 'launch' | 'send', adopted: boolean) {
    await harness();
    const id = await create();
    if (adopted) await ask(id);
    let engineId: string | null = null;
    // the engine writes its transcript under its own id once the first message reaches it (never before, W3)
    h.host.onCall = (name) => {
      if (name !== 'session.send') return;
      engineId = h.host.table.get(id)!.engineSessionId;
      h.writeTranscript(h.work, engineId!);
    };
    h.hangPut = (intent) => (step === 'launch' ? intent.progress.launch !== null && intent.progress.send === null : intent.progress.send !== null);
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    await h.until(() => h.gateReached);
    const running = h.host.table.get(id)?.engineSessionId ?? null;
    expect(h.host.adoptions).toHaveLength(adopted ? 1 : 0);
    await h.restart();
    expect(h.host.launches).toEqual([]);
    expect(h.host.calledWith('session.send')).toEqual([]);
    const intent = intentFile(id);
    const record = h.index.sessions.get(id);
    if (adopted) [adoptedPin, adoptedEngine] = [intent?.progress.engineSessionId ?? null, running];
    return {
      intent: intent && { message: intent.message, failure: intent.progress.lastFailure?.message ?? null, launched: intent.progress.launch !== null, sent: intent.progress.send !== null },
      record: record && { boundToTheEngine: record.engineSessionId === running, bound: record.engineSessionId !== null },
      engineWrote: engineId !== null,
    };
  }

  it('at progress.launch: the intent already names the adopted engine', async () => {
    const today = await crashAt('launch', false);
    const adopted = await crashAt('launch', true);
    expect(adopted).toEqual(today);
    expect(adoptedPin).toBe(adoptedEngine);
  });

  it('at progress.send (the message with the engine, its transcript under the engine’s id)', async () => {
    const today = await crashAt('send', false);
    const adopted = await crashAt('send', true);
    expect(today).toMatchObject({ intent: null, record: { boundToTheEngine: true }, engineWrote: true });
    expect(adopted).toEqual(today);
  });
});

// M3's medium review (2 P1, 7 P2, 1 P3), the spine's findings: each test stages its finding's scenario (Decision Log 13).
describe('M3’s review: the spine’s findings', () => {
  const intents = () => (h.service as unknown as { deps: { intents: IntentStore } }).deps.intents;
  const settledFlag = (promise: Promise<unknown>) => {
    let settled = false;
    void promise.then(() => (settled = true), () => (settled = true));
    return () => settled;
  };

  it('1. the prestart looks the cua socket up without registering it; Send registers it and adopts', async () => {
    const registered: string[] = [];
    const socketOf = (id: AppSessionId) => join('/tmp/cua-test', `${id}.sock`);
    await harness({ browserBackend: (id) => (registered.push(id), socketOf(id)), prestart: { owner: OWNER, browserSocketPath: socketOf } });
    const id = await create();
    expect(await ask(id)).toMatchObject({ status: 'started' });
    expect(JSON.stringify(prestartCalls()[0]!.spec)).toContain(socketOf(id));
    expect(registered).toEqual([]); // no socket listens and no capability is tracked for a draft
    await h.service.discard(id);
    expect(registered).toEqual([]);
    const sent = await create();
    await ask(sent);
    await h.service.startSession(sent, { message: MESSAGE, options: {} });
    expect(await h.settled(sent)).toMatchObject({ phase: 'ready' });
    expect(registered).toEqual([sent]); // the real launch's own
    expect(h.host.adoptions).toHaveLength(1);
  });

  it('2. a request that begins while a discard removes the draft, held in its guards past the removal, dispatches nothing', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    const store = intents();
    const remove = store.remove.bind(store);
    const removal = gate();
    let removing = false;
    store.remove = async (rid) => {
      removing = true;
      await removal.opened;
      return remove(rid);
    };
    const discarded = h.service.discard(id);
    await h.until(() => removing); // the host's forget sent, the draft's removal under way
    expect(h.host.forgotten).toContain(id);
    const asked = ask(id);
    const answered = settledFlag(asked);
    await h.until(() => style.reached() || answered());
    removal.open();
    await discarded;
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
  });

  it('3. a rotated gateway value at the same base URL with the same key names gives another key, never in clear; Send launches fresh', async () => {
    await harness({ settings: machineSettings });
    userSettings({ env: { ANTHROPIC_BASE_URL: 'https://one.example', ANTHROPIC_AUTH_TOKEN: 'first-made-up-value' } });
    const id = await create();
    expect(await ask(id)).toMatchObject({ status: 'started' });
    const first = prestartCalls()[0]!;
    expect(first.key).not.toContain('first-made-up-value');
    userSettings({ env: { ANTHROPIC_BASE_URL: 'https://one.example', ANTHROPIC_AUTH_TOKEN: 'second-made-up-value' } });
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(butPin(launchCalls()[0]!.spec)).toEqual(butPin(first.spec)); // the spec alone cannot tell them apart
    expect(launchCalls()[0]!.adopt!.key).not.toBe(first.key);
    expect(launchCalls()[0]!.adopt!.key).not.toContain('second-made-up-value');
    expect(h.host.adoptions).toEqual([]);
    expect(h.host.starts).toBe(2);
  });

  it('4. the root stopped while a request is held in its guards, its host replaced meanwhile: nothing dispatched to the successor', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    const asked = ask(id);
    await h.until(style.reached);
    h.service.dispose(); // the root's stop
    h.host.replaceProcess();
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
  });

  it('5. the successor counts its generations from 1: the withdraw names the successor’s, never the old host’s higher one', async () => {
    await harness();
    const id = await create();
    await ask(id);
    await h.service.patch(id, { effort: 'high' });
    await h.until(() => h.host.prestarts.get(id)?.generation === 2);
    await h.service.work.settled();
    h.host.replaceProcess();
    expect(await ask(id, 'window-token-2')).toMatchObject({ status: 'started' });
    expect(h.host.prestarts.get(id)?.generation).toBe(1);
    await h.service.withdrawPrestart(id, 'window-token-2');
    expect(withdrawCalls().at(-1)).toEqual({ appSessionId: id, generation: 1 });
    expect(h.host.prestarts.size).toBe(0);
  });

  it('7. the window withdraws by its own token before any answer: held in its guards, nothing dispatched; its answer in transit, withdrawn', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const id = await create();
    const asked = ask(id, 'window-token-1');
    await h.until(style.reached);
    await h.service.withdrawPrestart(id, 'window-token-1'); // the window moved; its caller's deadline may have passed
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped' });
    expect(prestartCalls()).toEqual([]);
    const release = h.host.holdNextPrestartAnswer();
    const again = ask(id, 'window-token-2');
    await h.until(() => prestartCalls().length === 1);
    const withdrawn = h.service.withdrawPrestart(id, 'window-token-2');
    release();
    await Promise.all([again, withdrawn]);
    expect(h.host.prestarts.size).toBe(0);
  });

  it('8. a Send that answers a card launches nothing and ends the prestart, the one admitted while it ran included', async () => {
    await harness();
    const id = await create();
    await ask(id, 'window-token-1');
    h.host.relay = DOWN_RELAY;
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'relay_unreachable' });
    await h.service.work.settled();
    expect(h.host.prestarts.size).toBe(0);
    await h.service.withdrawPrestart(id, 'window-token-1'); // the window's move after it: nothing left
    expect(launchCalls()).toEqual([]);
    // an admission whose answer is in transit when Send starts, and Send answers a card
    await h.service.release(id);
    h.host.relay = OK_RELAY;
    const release = h.host.holdNextPrestartAnswer();
    const asked = ask(id, 'window-token-2');
    await h.until(() => prestartCalls().length === 2);
    h.host.relay = DOWN_RELAY;
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'relay_unreachable' });
    release();
    await asked;
    await h.service.work.settled();
    expect(h.host.prestarts.size).toBe(0);
  });

  it('8. a request asked while Send’s guards run is refused and withdraws nothing: Send adopts', async () => {
    await harness();
    const id = await create();
    await ask(id);
    const store = intents();
    const put = store.put.bind(store);
    const guards = gate();
    let held = false;
    store.put = async (intent) => {
      if (intent.message !== null && !held) {
        held = true; // Send's guards write the message first, and are held there
        await guards.opened;
      }
      return put(intent);
    };
    const started = h.service.startSession(id, { message: MESSAGE, options: {} });
    await h.until(() => held);
    expect(await ask(id)).toMatchObject({ status: 'skipped', token: null });
    guards.open();
    expect(await started).toMatchObject({ status: 'starting' });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(withdrawCalls()).toEqual([]);
    expect(h.host.adoptions).toHaveLength(1);
  });

  it('9. a patch’s admission in transit, a move away and an edit back: the late cleanup never ends the newer request’s engine', async () => {
    await harness();
    const id = await create();
    const { token } = await ask(id); // generation 1
    const release = h.host.holdNextPrestartAnswer();
    await h.service.patch(id, { effort: 'high' }); // generation 2 admitted, its answer in transit
    await h.until(() => prestartCalls().length === 2);
    const moved = h.service.withdrawPrestart(id, token!); // the move away
    const back = ask(id, 'window-token-2'); // back here, an edit
    const answered = settledFlag(back);
    // the edit's request has reached its dispatch: sent (answered at once), or queued behind the two host calls before it
    const queued = () => (h.service as unknown as { prestarts: { ids: Map<string, { pending: number }> } }).prestarts.ids?.get(id)?.pending === 3;
    await h.until(() => answered() || prestartCalls().length === 3 || queued());
    release();
    await Promise.all([moved, back]);
    await h.service.work.settled();
    expect(h.host.prestarts.size).toBe(1); // the newer request's engine runs
    const live = h.host.prestarts.get(id)!;
    expect(withdrawCalls().map((w) => w.generation)).not.toContain(live.generation);
  });
});

describe('the window’s withdraw ahead of its own request (M4, Decision Log 14)', () => {
  it('a withdraw that reaches the spine before the request carrying its token: the request is skipped and dispatches nothing', async () => {
    await harness();
    const id = await create();
    await h.service.withdrawPrestart(id, 'window-token-1'); // the move, overtaking the edit's request on its way
    expect(await ask(id, 'window-token-1')).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
    expect(h.host.prestarts.size).toBe(0);
    // a later edit's request, under a token of its own, is served
    expect(await ask(id, 'window-token-2')).toMatchObject({ status: 'started', token: 'window-token-2' });
  });
});

// The xhigh panel on ticket 851, group B (the spine's fences and guards): each test stages its finding's scenario.
describe('the xhigh panel: the spine’s fences and guards', () => {
  it('sweep 4. a Send that reaches a host no longer listing engine.prestart offers no adopt, and launches as today', async () => {
    await harness();
    const id = await create();
    expect(await ask(id)).toMatchObject({ status: 'started' });
    h.host.capabilities = PEER_CAPABILITIES.engineHost.filter((c) => c !== ENGINE_PRESTART_CAPABILITY); // a pre-feature replacement host, otherwise compatible
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(launchCalls()).toHaveLength(1);
    expect(launchCalls()[0]).not.toHaveProperty('adopt');
  });

  it('scalpel-2 4. an admission whose reply was lost (its caller timed out) is still withdrawn, by the request the spine named', async () => {
    await harness();
    const id = await create();
    h.host.prestartReplyLost = true;
    expect(await ask(id)).toMatchObject({ status: 'skipped', token: null });
    await h.service.work.settled();
    expect(h.host.prestarts.size).toBe(0);
  });

  it('scalpel-2 5. an older draft’s request held in its guards past a newer draft’s warm engine dispatches nothing: the latest typing keeps the slot', async () => {
    const style = heldStyleRead();
    await harness(style.opts);
    installToHumanPlugin(h.trust.configHome, { declares: true });
    const older = await create();
    const newer = await create();
    const asked = ask(older);
    await h.until(style.reached);
    expect(await ask(newer)).toMatchObject({ status: 'started' });
    style.release();
    expect(await asked).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls().map((c) => c.spec.appSessionId)).toEqual([newer]);
    expect([...h.host.prestarts.keys()]).toEqual([newer]);
  });

  it('scalpel-3 3. trust revoked after the guards passed, before the launch directory is read: skipped, as a fresh Send would show its card', async () => {
    await harness({ launchGate: async () => (h.trust.write({}), null) });
    const id = await create();
    expect(intentFile(id)!.trust).toBe('unanswered');
    expect(await ask(id)).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
  });

  it('scalpel-3 4. the machine route’s base URL moving to a relay that is down after the guards: the final resolution is guarded, and skipped', async () => {
    const moved = async () => {
      userSettings({ env: { ANTHROPIC_BASE_URL: RELAY_URL } });
      h.host.relay = DOWN_RELAY;
      return null;
    };
    await harness({ settings: machineSettings, launchGate: moved });
    userSettings({ env: { ANTHROPIC_BASE_URL: 'https://elsewhere.example' } });
    const id = await create();
    expect(await ask(id)).toMatchObject({ status: 'skipped', token: null });
    expect(prestartCalls()).toEqual([]);
  });

  // A cold relay cache (the app's first draft, or past the cache's 5 s) is not a relay known to be down: typing never
  // probes, and the prestart starts; Send's own probe judges the relay, and a card there withdraws the prestart
  it('scalpel-3 5. a relay with no fresh check (a cold cache): the gateway route prestarts, asking no probe', async () => {
    await harness();
    h.host.relayCached = false;
    const id = await create();
    expect(await ask(id)).toMatchObject({ status: 'started' });
    expect(h.host.calledWith('engine.relayHealth')).toEqual([]);
    expect(prestartCalls()).toHaveLength(1);
  });
});

