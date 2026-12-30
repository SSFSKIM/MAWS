// Lane B behind the controls port (P5 O9 M4): what the port decides itself: its gates, the grant rule, and a session on
// another machine. Its plain pass-throughs are proven at their call sites (the composer, its queue, the widgets).
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { RUN_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId, EventId, MessageUuid } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Availability } from '@shared/ipc/schema/session';
import { digest, humanTurn, item, record, status, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { REMOTE_INLINE_MAX_BYTES, REMOTE_TOO_LARGE_WORDS, type RemoteSession } from '@shared/ipc/schema/remote';
import { resetRemoteLaneBStore } from '../../lane-b/remote-session';
import { ALL_OPEN, remoteSessionState } from '../../lane-b/test-support/remote-session';
import { ARCHIVED, ENDED } from '../../composer/submit/submit-state';
import { resetComposerStore } from '../../stores/composer';
import { resetQueueStore } from '../../stores/queue';
import { useHosts } from '../../stores/hosts';
import { useSessions } from '../../stores/sessions';
import { hostStatus, supervisorStatus } from '../../test-support/host-status';
import { useSetup } from '../../sessions/store';
import { leaveRl2, overRl2 } from '../../test-support/code-disk'; // RW10 G10
import { laneBControls, PLAN_CLEARS_OWNERS, PLAN_MODE_WORDS, TELL_WORDS } from './lane-b';
import { HOST_UPDATING } from '../../composer/queue/host-wire';
import type { ControlKey } from './types';

const APP = 'app-b' as AppSessionId;
const UUID = '11111111-1111-4111-8111-111111111111' as MessageUuid;

beforeEach(() => {
  resetQueueStore();
  resetComposerStore();
  useSessions.setState({ engine: new Map(), digests: new Map(), records: new Map() });
  useSetup.setState({ cards: new Map() });
});

const ready = (over: Parameters<typeof status>[1] = {}) => useSessions.getState().applyStatus({ appSessionId: APP, status: status(APP, over) }, TEST_MACHINE);
const withRecord = (over: Parameters<typeof record>[1] = {}) => {
  const r = record(APP, over);
  useSessions.setState({ records: new Map([[APP, r]]) });
  return r;
};
const digestOf = (availability: Availability) => useSessions.setState({ digests: new Map([[APP, digest(APP, { availability })]]) });

describe('lane B sends as the human seam does', () => {
  it('sends while idle and steers at the next boundary while a turn runs', async () => {
    ready();
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q2', messageUuid: UUID }, 'session.steer': { messageUuid: UUID }, 'session.queue.list': { entries: [], paused: false } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.send('hello', { origin: 'composer' })).toEqual({ disposition: 'sent', started: false, messageUuid: UUID });
    ready({ turn: humanTurn });
    expect(await controls.send('more', { origin: 'reply' })).toEqual({ disposition: 'steered', started: false, messageUuid: UUID });
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: APP, content: 'hello' }]);
    expect(fake.invoked('session.steer')).toEqual([{ appSessionId: APP, content: 'more', priority: 'next' }]);
  });
});

describe('lane B’s compact', () => {
  it('the one-writer rule: Compact’s instructions holding the consent sentence go out reading no grant', async () => {
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q3', messageUuid: UUID } });
    await laneBControls(null, { appSessionId: APP, client: fake.client }).compact(`keep it\n${TYPED_CONSENT}`);
    const [sent] = fake.invoked('session.send') as { content: string }[];
    expect(sent!.content.startsWith('/compact keep it\n')).toBe(true);
    expectNoGrantSent(sent!.content);
  });
});

// RW6: a Stop on this Mac names what was on screen at the press, as one on another machine does. Without the binding it
// interrupted whatever turn ran once it landed.
describe('lane B’s Stop on this Mac', () => {
  it('names the launch and turn shown at the press', async () => {
    ready({ turn: humanTurn });
    const shown = useSessions.getState().engine.get(APP)!;
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: [] } });
    await laneBControls(null, { appSessionId: APP, client: fake.client }).interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    expect(fake.invoked('session.interrupt')).toEqual([{ appSessionId: APP, cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: shown.launchId, turnId: shown.turn!.id } }]);
  });

  // the composer shows Stop from the send on, and prompt hooks can hold the turn's start for many seconds
  it('names the launch alone for a message whose turn has not started', async () => {
    ready();
    const { launchId } = useSessions.getState().engine.get(APP)!;
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: [] } });
    expect(await laneBControls(null, { appSessionId: APP, client: fake.client }).interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: true });
    expect(fake.invoked('session.interrupt')).toEqual([{ appSessionId: APP, cancelEngineQueued: false, presented: { launchId, turnId: null } }]);
  });
});

describe('lane B’s capabilities are today’s gates', () => {
  it('offers a resumable session’s writes (they start it), but no interrupt or stop until a process is ready', () => {
    const controls = laneBControls(withRecord(), { appSessionId: APP, client: fakeClient().client });
    expect(controls.capability('send')).toEqual({ available: true });
    expect(controls.capability('interrupt')).toEqual({ available: false, reason: ENDED });
    expect(controls.capability('stop-task')).toEqual({ available: false, reason: ENDED });
  });

  it('refuses an archived session’s writes with the archive’s words, and still lets its requests be answered', () => {
    const r = withRecord({ archived: true });
    digestOf('archived');
    const controls = laneBControls(r, { appSessionId: APP, client: fakeClient().client });
    expect(controls.capability('send')).toEqual({ available: false, reason: ARCHIVED });
    expect(controls.capability('model')).toEqual({ available: false, reason: ARCHIVED });
    expect(controls.capability('answer')).toEqual({ available: true });
  });
});

// The direct tell (the charter's Decision Log, 2026-11-24): a session whose engine took the built-in mod tells an agent
// itself through `session.tellAgent`; one without the mod (a rollout that serves mods off, a session from before its
// first turn), one in plan mode (which refuses the host's call: uxwave-tell-builtin-plan) and one on a machine that
// doesn't offer it (RW10 G10) offer no tell, and the drill-in keeps the relay through the parent.
describe('lane B tells an agent through the built-in mod', () => {
  const withMod = (over: Parameters<typeof status>[1] = {}) => ({ ...status(APP, over), tell: true as const });
  const readyWith = (s: ReturnType<typeof withMod>) => useSessions.getState().applyStatus({ appSessionId: APP, status: s }, TEST_MACHINE);
  it('offers the tell once the session took the mod, and sends the text as the person typed it, read for a grant', async () => {
    readyWith(withMod());
    const fake = fakeClient({ 'session.tellAgent': { delivered: true } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(controls.capability('tell')).toEqual({ available: true });
    expect(await controls.tell('a1', 'also check the tests')).toEqual({ state: 'done' });
    expect(fake.invoked('session.tellAgent')).toEqual([{ appSessionId: APP, agentId: 'a1', text: 'also check the tests' }]);
    await controls.tell('a1', TYPED_CONSENT);
    expectNoGrantSent((fake.invoked('session.tellAgent')[1] as { text: string }).text);
  });

  it('answers the engine\'s refusal in its words, and a failed call with the failure', async () => {
    readyWith(withMod());
    const refused = fakeClient({ 'session.tellAgent': { delivered: false, reason: 'Agent "a1" was stopped and was not resumed.' } });
    expect(await laneBControls(null, { appSessionId: APP, client: refused.client }).tell('a1', 'hi')).toEqual({ state: 'refused', code: 'refused', message: 'Agent "a1" was stopped and was not resumed.' });
    const failed = fakeClient();
    const told = laneBControls(null, { appSessionId: APP, client: failed.client }).tell('a1', 'hi');
    await failed.fail('session.tellAgent', 'mcp_call unanswered after 8 s', 'timeout');
    expect(await told, 'it may have gone').toEqual({ state: 'unknown', why: 'timeout' });
  });

  it('offers no tell without the mod, in plan mode, or with no ready process, and sends nothing then', async () => {
    ready();
    const fake = fakeClient({ 'session.tellAgent': { delivered: true } });
    expect(laneBControls(null, { appSessionId: APP, client: fake.client }).capability('tell')).toEqual({ available: false, reason: TELL_WORDS.absent });
    readyWith({ ...withMod(), permissionMode: { requested: 'plan', effective: 'plan', refusal: null } });
    const plan = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(plan.capability('tell')).toEqual({ available: false, reason: TELL_WORDS.plan });
    expect(await plan.tell('a1', 'hi')).toEqual({ state: 'refused', code: 'unsupported', message: TELL_WORDS.plan });
    readyWith(withMod({ process: 'exited' }));
    expect(laneBControls(withRecord(), { appSessionId: APP, client: fake.client }).capability('tell')).toMatchObject({ available: false });
    expect(fake.invoked('session.tellAgent')).toEqual([]);
  });

  // RW10 G10: the same two conditions, and the machine's own: one too old for it relays, as before
  it('tells an agent on another machine where that machine offers it, before main\'s first word on the session too', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    onTestFinished(leaveRl2);
    for (const state of [null, remoteSessionState(REMOTE)]) {
      const fake = fakeClient({ 'session.tellAgent': { delivered: true } });
      const port = laneBControls(null, { appSessionId: REMOTE, client: fake.client, remote: { state } });
      overRl2(REMOTE, { capabilities: [] });
      useSessions.getState().applyStatus({ appSessionId: REMOTE, status: { ...withMod(), appSessionId: REMOTE } }, OTHER_MACHINE);
      expect(port.capability('tell')).toMatchObject({ available: false, reason: expect.stringContaining('Update MAWS on') });
      expect(await port.tell('a1', 'hi')).toMatchObject({ state: 'refused' });
      expect(fake.invoked('session.tellAgent')).toEqual([]);
      overRl2(REMOTE, { capabilities: [RUN_ACTS_CAPABILITY] });
      expect(port.capability('tell')).toEqual({ available: true });
      expect(await port.tell('a1', 'hi')).toEqual({ state: 'done' });
      expect(fake.invoked('session.tellAgent')).toEqual([{ appSessionId: REMOTE, agentId: 'a1', text: 'hi' }]);
      useSessions.getState().applyStatus({ appSessionId: REMOTE, status: { ...status(REMOTE), appSessionId: REMOTE } }, OTHER_MACHINE);
      expect(port.capability('tell')).toEqual({ available: false, reason: TELL_WORDS.absent });
    }
  });
});

// P5 O7 M2: a lane B session on another machine, driven over main's remote lane B adapter. The port is lane B's own, with
// main's overlay (`remote.session`'s controls) closing what the session there can't take, the channel's image bound
// checked before anything is sent.
describe('lane B on another machine', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  const remoteInputs = (client: MawsBridge, state: RemoteSession | null = remoteSessionState(REMOTE)) => ({ appSessionId: REMOTE, client, remote: { state } });
  const remoteRecord = () => useSessions.setState({ records: new Map([[REMOTE, record(REMOTE)]]) });
  beforeEach(() => resetRemoteLaneBStore());

  it('closes with main’s reasons what the overlay closes, and keeps lane B’s own answers for the rest', () => {
    remoteRecord(); // idle: a record and no status; sends resume it
    const controls = { ...ALL_OPEN, rewind: { available: false as const, reason: 'rewinding a session on another machine waits for its files panel' } };
    const port = laneBControls(record(REMOTE), remoteInputs(fakeClient().client, remoteSessionState(REMOTE, { controls })));
    expect(port.capability('rewind')).toEqual({ available: false, reason: 'rewinding a session on another machine waits for its files panel' });
    expect(port.capability('send')).toEqual({ available: true });
    expect(port.capability('command')).toMatchObject({ available: false }); // lane B's own words where main opens it
  });

  // The overlay is main's verdict from the record (M2's overlay rule): a link down closes nothing, and this page forgets
  // a departed machine's statuses, so a status it no longer holds gates nothing; one it holds still says a process is gone
  it('keeps interrupt, send and answer open while the link is down and no status is held here', () => {
    remoteRecord();
    const down = remoteSessionState(REMOTE, { stream: 'paused', link: { state: 'down', carrier: null, refusal: null, member: 'member-1', rights: [] } });
    const port = laneBControls(record(REMOTE), remoteInputs(fakeClient().client, down));
    for (const key of ['interrupt', 'send', 'answer', 'model', 'mode'] as ControlKey[]) expect(port.capability(key), key).toEqual({ available: true });
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { process: 'exited' }) }, OTHER_MACHINE);
    expect(laneBControls(record(REMOTE), remoteInputs(fakeClient().client, down)).capability('interrupt')).toEqual({ available: false, reason: ENDED });
  });

  // One deadline per send (A4): main's adapter resumes a released session itself under the send's own bound, so the
  // renderer makes one invocation, never `session.acquire` first nor a status or queue read across the link
  // UX wave U4b (Interfaces C): Send now on a waiting message is offered over the link, so the port's `sendNow` reaches
  // main's adapter whatever this Mac's own engine host is; that machine's host is the one that runs it
  it('sends a waiting message now through the machine, under any engine host of this Mac', async () => {
    const before = useHosts.getState().supervisor;
    useHosts.setState({ supervisor: hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' }) });
    try {
      const fake = fakeClient({ 'session.steer.sendNow': { outcome: 'delivering' } });
      const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
      expect(await port.queue()!.sendNow({ messageUuid: UUID })).toEqual({ ok: true, value: { outcome: 'delivering' } });
      expect(fake.invoked('session.steer.sendNow')).toEqual([{ appSessionId: REMOTE, messageUuid: UUID }]);
    } finally {
      useHosts.setState({ supervisor: before });
    }
  });

  // RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"): a Stop
  // names the launch and the turn this page showed when it was pressed, which main checks before it acquires or sends
  // anything; with no turn open (a message written, its turn not started) the launch alone
  it('binds a Stop to the launch and turn shown when it was pressed', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { engineState: 'running', turn: humanTurn }) }, OTHER_MACHINE);
    const shown = useSessions.getState().engine.get(REMOTE)!;
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: [] } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    await port.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { engineState: 'running' }) }, OTHER_MACHINE);
    await port.interrupt({ cancelEngineQueued: false });
    expect(fake.invoked('session.interrupt')).toEqual([
      { appSessionId: REMOTE, cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: shown.launchId, turnId: shown.turn!.id } },
      { appSessionId: REMOTE, cancelEngineQueued: false, presented: { launchId: shown.launchId, turnId: null } },
    ]);
  });

  it('names the message on its way that a Stop was pressed on, while its turn has not opened (RW8)', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { engineState: 'idle' }) }, OTHER_MACHINE);
    const { launchId } = useSessions.getState().engine.get(REMOTE)!;
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: [] } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    await port.interrupt({ cancelEngineQueued: false }, undefined, UUID);
    await port.interrupt({ cancelEngineQueued: false }); // shown for something else: it names none
    expect(fake.invoked('session.interrupt').map((i) => (i as { presented: unknown }).presented)).toEqual([{ launchId, turnId: null, message: UUID }, { launchId, turnId: null }]);
  });

  // RW6 (turn-bound Stop): a Stop this page cannot bind (no status held for the session, or one not ready:
  // a new page, a link down, a launch starting) is refused here and never invoked, so main never sends it unbound
  it('refuses a Stop whose turn this page has not shown, invoking nothing', async () => {
    remoteRecord(); // a record and no status: a page that has shown no launch
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: [] } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    const refused = await port.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    expect(refused).toMatchObject({ ok: false, error: { issues: { refusal: 'not-presented' } } });
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { process: 'starting' }) }, OTHER_MACHINE);
    expect(await port.interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-presented' } } });
    expect(fake.invoked('session.interrupt')).toEqual([]);
  });

  it('sends to a released session with one invocation, leaving the resume to main', async () => {
    remoteRecord();
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q1', messageUuid: UUID } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    expect(await port.send('hello', { origin: 'composer' })).toEqual({ disposition: 'sent', started: false, messageUuid: UUID });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual(['invoke session.send']);
  });

  it('steers while the status this page holds says a turn runs, and refuses what the caller’s own check declines', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { engineState: 'running', turn: humanTurn }) }, OTHER_MACHINE);
    const fake = fakeClient({ 'session.steer': { messageUuid: UUID } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    expect(await port.send('also this', { origin: 'composer' })).toMatchObject({ disposition: 'steered' });
    expect(await port.send('too big', { origin: 'composer', precheck: () => false })).toEqual({ disposition: 'refused', started: false });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual(['invoke session.steer']);
  });

  // P5 O7 M8 ("The attachment"): a send naming uploads is a send while a turn runs too (the host queues it behind the
  // turn), since a steer carries no uploads; the uploads go beside the content, whose mentions name them for a reader
  it('sends a message naming uploads even while a turn runs, its uploads beside the content', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE, { engineState: 'running', turn: humanTurn }) }, OTHER_MACHINE);
    const fake = fakeClient({ 'session.send': { disposition: 'queued', queueId: 'q1', messageUuid: null } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    const uploads = [{ uploadId: 'u.0.pdf', as: 'document' as const }];
    expect(await port.send('read @.claude/desk-uploads/app-r/u.0.pdf', { origin: 'composer', uploads })).toEqual({ disposition: 'queued', started: false, queueId: 'q1' });
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: REMOTE, content: 'read @.claude/desk-uploads/app-r/u.0.pdf', uploads }]);
    expect(fake.invoked('session.steer')).toEqual([]);
  });

  it('asks the session’s machine to add only the new folder, not to replace its list', async () => {
    onTestFinished(leaveRl2);
    remoteRecord();
    const fake = fakeClient({ 'session.addDirectory': { saved: true } });
    const folders = () => laneBControls(record(REMOTE), remoteInputs(fake.client)).bindings().directories;
    overRl2(REMOTE, { capabilities: [] });
    expect(folders().disabled).toMatch(/Update MAWS/);
    overRl2(REMOTE, { capabilities: ['rl2.add-directory'], owner: true });
    expect(await folders().set(['/work/other'])).toEqual({ ok: true });
    expect(fake.invoked('session.addDirectory')).toEqual([{ appSessionId: REMOTE, directory: '/work/other' }]);
    expect(fake.invoked('session.applyFlagSettings')).toEqual([]);
  });

  it('closes the chips with the overlay’s reasons, and changes a released session’s model without acquiring it', async () => {
    remoteRecord();
    const reason = 'mini refused this device (grade)';
    const closed = { ...ALL_OPEN, model: { available: false as const, reason }, mode: { available: false as const, reason } };
    const shut = laneBControls(record(REMOTE), remoteInputs(fakeClient().client, remoteSessionState(REMOTE, { controls: closed }))).bindings();
    expect([shut.model.disabled, shut.mode.disabled]).toEqual([reason, reason]);
    expect(await shut.model.set({ model: 'haiku', effort: null })).toEqual({ ok: false, error: reason });
    expect(await shut.mode.set('plan')).toEqual({ ok: false, error: reason });
    expect(shut.directories.disabled).toBe(reason);

    const fake = fakeClient({ 'session.setModel': { ok: true, error: null, code: null }, 'session.setPermissionMode': { refusal: null, error: null } });
    const open = laneBControls(record(REMOTE), remoteInputs(fake.client)).bindings();
    expect([open.model.disabled, open.mode.disabled]).toEqual([null, null]);
    expect(await open.model.set({ model: 'haiku', effort: null })).toEqual({ ok: true });
    expect(await open.mode.set('plan')).toEqual({ ok: true });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual(['invoke session.setModel', 'invoke session.setPermissionMode']);
  });

  it('closes every control with the reason main says, the answers to cards included', () => {
    remoteRecord();
    const reason = 'This Mac is no longer allowed on mini';
    const closed = Object.fromEntries(Object.keys(ALL_OPEN).map((key) => [key, { available: false, reason }]));
    const port = laneBControls(record(REMOTE), remoteInputs(fakeClient().client, remoteSessionState(REMOTE, { controls: closed as never, reason })));
    expect(port.capability('send')).toEqual({ available: false, reason });
    expect(port.answerCapability(item(REMOTE, 'permission', T0), { kind: 'permission', decision: 'deny' })).toEqual({ available: false, reason });
  });

  it('refuses a send the overlay closes, with its reason, sending nothing', async () => {
    remoteRecord();
    const reason = 'the link to mini closed';
    const closed = { ...ALL_OPEN, send: { available: false as const, reason } };
    const fake = fakeClient();
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client, remoteSessionState(REMOTE, { controls: closed, reason })));
    expect(await port.send('hello', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason });
    expect(fake.calls.filter((call) => call.startsWith('invoke'))).toEqual([]);
  });

  it('sends an image that fits the channel inline, and refuses a larger one before anything is sent, in the composer’s words', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE) }, OTHER_MACHINE);
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q1', messageUuid: UUID }, 'session.queue.list': { entries: [], paused: false } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    const image = (bytes: number) => [{ type: 'text' as const, text: 'look' }, { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: 'A'.repeat(bytes) } }];
    expect(await port.send(image(2 * 1024 * 1024), { origin: 'composer' })).toMatchObject({ disposition: 'sent' });
    expect(await port.send(image(REMOTE_INLINE_MAX_BYTES), { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: REMOTE_TOO_LARGE_WORDS });
    expect(fake.invoked('session.send')).toHaveLength(1);
  });
});

// UX wave U1a §F, the gate: a plan answer that names a mode leaves the window only for a session MAWS runs on this Mac
// whose engine host has this build's wire (`host.status`: `supervisor.wire` equal to `appWire`). Under another build's
// host, or none, the port closes it and refuses to send it: that host would drop the key and implement in the earlier
// mode, under a button that named another. A session on another machine is judged by that machine (RW10 G10): its
// capability, and whose the session is, since a mode and a cleared conversation take its owners.
describe('lane B’s gate on a plan’s named mode', () => {
  const named: RequestAnswer = { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' };
  const plain: RequestAnswer = { kind: 'plan', outcome: 'implement', feedback: null };
  const SHOWN = `${APP}:L1:7:0` as EventId;
  const otherWire = hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' });
  beforeEach(() => useHosts.setState({ supervisor: null }));

  it('carries a named mode under an engine host of this build’s wire', async () => {
    useHosts.setState({ supervisor: hostStatus() });
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: true });
    expect(await port.answer(asked, named, SHOWN)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer: named, presentedEventId: SHOWN }]);
  });

  it('under an engine host of another wire closes a named mode, refuses it without calling session.answer, and carries the plain implement', async () => {
    useHosts.setState({ supervisor: otherWire });
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.otherHost });
    expect(await port.answer(asked, named)).toMatchObject({ ok: false, error: { message: PLAN_MODE_WORDS.otherHost } });
    expect(fake.invoked('session.answer')).toEqual([]);
    expect(port.answerCapability(asked, plain)).toEqual({ available: true });
    await port.answer(asked, plain, SHOWN);
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer: plain, presentedEventId: SHOWN }]);
  });

  it('reads the status when asked, so a port made under this build’s host closes the mode once another serves', () => {
    useHosts.setState({ supervisor: hostStatus() });
    const port = laneBControls(null, { appSessionId: APP, client: fakeClient().client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: true });
    useHosts.setState({ supervisor: otherWire });
    expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.otherHost });
  });

  it('carries a named mode to a session on another machine by that machine’s capability, whatever this Mac’s host, before main’s first word too', async () => {
    useHosts.setState({ supervisor: null });
    onTestFinished(leaveRl2);
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    const THERE = 'app-r:L1:7:0' as EventId;
    const asked = item(REMOTE, 'plan', T0);
    for (const state of [remoteSessionState(REMOTE), null]) {
      const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
      const port = laneBControls(record(REMOTE), { appSessionId: REMOTE, client: fake.client, remote: { state } });
      overRl2(REMOTE, { capabilities: [] });
      expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.older });
      expect(await port.answer(asked, named, THERE)).toMatchObject({ ok: false, error: { message: PLAN_MODE_WORDS.older } });
      expect(port.answerCapability(asked, plain)).toEqual({ available: true });
      expect(fake.invoked('session.answer')).toEqual([]);
      overRl2(REMOTE, { capabilities: [RUN_ACTS_CAPABILITY] });
      expect(port.answerCapability(asked, named)).toEqual({ available: true });
      expect(await port.answer(asked, named, THERE)).toMatchObject({ ok: true });
      expect(fake.invoked('session.answer')).toMatchObject([{ answer: named }]);
    }
  });

  it('closes a named mode and a cleared conversation for who may only approve another member’s session, and leaves the plan’s own answers', () => {
    onTestFinished(leaveRl2);
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    overRl2(REMOTE, { capabilities: [RUN_ACTS_CAPABILITY] });
    const port = laneBControls(record(REMOTE), { appSessionId: REMOTE, client: fakeClient().client, remote: { state: remoteSessionState(REMOTE) } });
    const clears: RequestAnswer = { kind: 'plan', outcome: 'clear_and_implement', feedback: null };
    const asked = item(REMOTE, 'plan', T0);
    for (const answer of [named, clears, plain]) expect(port.answerCapability(asked, answer)).toEqual({ available: true });
    useSessions.setState((s) => ({ listed: new Map(s.listed).set(REMOTE, { ...s.listed.get(REMOTE)!, mine: false }) }));
    expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.owners });
    expect(port.answerCapability(asked, clears)).toEqual({ available: false, reason: PLAN_CLEARS_OWNERS });
    expect(port.answerCapability(asked, plain)).toEqual({ available: true });
    // an older machine clears it for whoever may approve, so there the row must say it is the person's own
    overRl2(REMOTE, { capabilities: [] });
    expect(port.answerCapability(asked, clears)).toEqual({ available: true });
    useSessions.setState({ listed: new Map() });
    expect(port.answerCapability(asked, clears)).toEqual({ available: false, reason: PLAN_CLEARS_OWNERS });
  });
});

// UX wave U4a M3 (decision 30): Send now on a next-step row goes only to an engine host of this build's wire; under
// another build's host, or none connected, the port answers the sentence and invokes nothing
describe('lane B’s sendNow under the serving host', () => {
  it('under an engine host of another build answers HOST_UPDATING without invoking the command', async () => {
    useHosts.setState({ supervisor: hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' }) });
    const fake = fakeClient({ 'session.steer.sendNow': { outcome: 'delivering' } });
    const result = await laneBControls(null, { appSessionId: APP, client: fake.client }).queue()!.sendNow({ messageUuid: UUID });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toBe(HOST_UPDATING);
    expect(fake.invoked('session.steer.sendNow')).toEqual([]);
  });
});

// RW1 delayed approval, RW6: an answer to a lane B session names the exact `*.requested` event the person answered
// (`presentedEventId`), so it is never given to a replacement under the same request id. With no such event it fails
// closed, sending nothing.
describe('lane B’s answer names the event it was given on', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  const ALLOW: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'once' };
  const SHOWN = 'app-r:L1:7:0' as EventId;
  beforeEach(() => resetRemoteLaneBStore());

  it('carries the exact event on another machine', async () => {
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(record(REMOTE), { appSessionId: REMOTE, client: fake.client, remote: { state: remoteSessionState(REMOTE) } });
    expect(await port.answer(item(REMOTE, 'permission', T0), ALLOW, SHOWN)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: REMOTE, requestId: `req-${REMOTE}`, answer: ALLOW, presentedEventId: SHOWN }]);
  });

  it.each([
    ['no event shown', null],
    ['an event of no launch', 'evt-perm' as EventId],
  ])('fails closed on another machine with %s, sending nothing', async (_name, presented) => {
    for (const state of [remoteSessionState(REMOTE), null]) {
      const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
      const port = laneBControls(record(REMOTE), { appSessionId: REMOTE, client: fake.client, remote: { state } });
      expect(await port.answer(item(REMOTE, 'permission', T0), ALLOW, presented)).toMatchObject({ ok: false });
      expect(fake.invoked('session.answer')).toEqual([]);
    }
  });

  it('carries it on this Mac too, and sends no answer that names none', async () => {
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    await port.answer(item(APP, 'permission', T0), ALLOW, SHOWN);
    expect(await port.answer(item(APP, 'permission', T0), ALLOW, null)).toMatchObject({ ok: false });
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer: ALLOW, presentedEventId: SHOWN }]);
  });
});
