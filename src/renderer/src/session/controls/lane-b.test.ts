// Lane B behind the controls port (P5 O9 M4): each control reaches the command today's call site invokes, with
// today's arguments, and answers today's result. The literal inputs below are what each call site built before the port.
import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { QueueEntry } from '@shared/engine/session-state-store';
import type { AppSessionId, EventId, MessageUuid } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Availability } from '@shared/ipc/schema/session';
import { digest, humanTurn, item, record, status, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { REMOTE_INLINE_MAX_BYTES, REMOTE_TOO_LARGE_WORDS, type RemoteSession } from '@shared/ipc/schema/remote';
import { resetRemoteLaneBStore, useRemoteLaneB } from '../../lane-b/remote-session';
import { ALL_OPEN, remoteSessionState } from '../../lane-b/test-support/remote-session';
import { liveBindings } from '../../composer/frame/bindings';
import { ARCHIVED, ENDED } from '../../composer/submit/submit-state';
import { resetComposerStore } from '../../stores/composer';
import { resetQueueStore } from '../../stores/queue';
import { useHosts } from '../../stores/hosts';
import { useSessions } from '../../stores/sessions';
import { hostStatus, supervisorStatus } from '../../test-support/host-status';
import { useSetup } from '../../sessions/store';
import { laneBControls, PLAN_MODE_WORDS, TELL_WORDS } from './lane-b';
import { HOST_UPDATING } from '../../composer/queue/host-wire';
import type { ControlKey } from './types';

const APP = 'app-b' as AppSessionId;
const UUID = '11111111-1111-4111-8111-111111111111' as MessageUuid;
const queued: QueueEntry = { queueId: 'q1', appSessionId: APP, content: 'later', createdAt: T0, state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };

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

  it('answers the host’s queued disposition with its queue id', async () => {
    ready();
    const fake = fakeClient({ 'session.send': { disposition: 'queued', queueId: 'q9' }, 'session.queue.list': { entries: [queued], paused: true } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.send('waits', { origin: 'composer' })).toEqual({ disposition: 'queued', started: false, queueId: 'q9' });
  });

  it('holds a composer message behind a trust card, and refuses another origin’s with the card’s words', async () => {
    withRecord();
    const trust = { status: 'needs_trust', trust: { directory: '/work/app-b', reason: 'untrusted' } };
    const fake = fakeClient({ 'session.acquire': trust });
    const controls = laneBControls(useSessions.getState().records.get(APP)!, { appSessionId: APP, client: fake.client });
    expect(await controls.send('first', { origin: 'composer' })).toEqual({ disposition: 'held', started: false, reason: 'trust' });
    expect(await controls.send('reply', { origin: 'reply' })).toEqual({ disposition: 'refused', started: false, reason: 'Trust this folder in the session to continue' });
    expect(fake.invoked('session.acquire')).toMatchObject([{ appSessionId: APP, reason: 'send' }, { appSessionId: APP, reason: 'send' }]);
    expect(fake.invoked('session.send')).toEqual([]);
  });

  it('refuses a session with no process and no record, as the seam does', async () => {
    useSessions.getState().applyStatus({ appSessionId: APP, status: status(APP, { process: 'exited' }) }, TEST_MACHINE);
    const controls = laneBControls(null, { appSessionId: APP, client: fakeClient().client });
    expect(await controls.send('late', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: ENDED });
  });
});

describe('lane B interrupts, answers and asks as today', () => {
  it('passes Stop’s held queue and Esc’s plain interrupt through unchanged', async () => {
    const fake = fakeClient({ 'session.interrupt': { stillQueued: [], cancelled: ['x'] } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.interrupt({ cancelEngineQueued: false, holdEngineQueued: true })).toEqual({ ok: true, value: { stillQueued: [], cancelled: ['x'] } });
    await controls.interrupt({ cancelEngineQueued: false });
    expect(fake.invoked('session.interrupt')).toEqual([
      { appSessionId: APP, cancelEngineQueued: false, holdEngineQueued: true },
      { appSessionId: APP, cancelEngineQueued: false },
    ]);
  });

  const answers: [string, 'permission' | 'question' | 'plan' | 'dialog' | 'elicitation', RequestAnswer][] = [
    ['allow once', 'permission', { kind: 'permission', decision: 'allow', scope: 'once' }],
    ['allow for the session', 'permission', { kind: 'permission', decision: 'allow', scope: 'session' }],
    ['allow in local settings', 'permission', { kind: 'permission', decision: 'allow', scope: 'local_settings' }],
    ['allow with an edited input', 'permission', { kind: 'permission', decision: 'allow', scope: 'once', updatedInput: { command: 'ls -a' } }],
    ['deny with a message', 'permission', { kind: 'permission', decision: 'deny', message: 'not that' }],
    ['deny and stop', 'permission', { kind: 'permission', decision: 'deny_and_stop' }],
    ['a question’s answers', 'question', { kind: 'question', answers: { 'Which?': 'A, B' } }],
    ['every question skipped', 'question', { kind: 'question', answers: {} }],
    ['implement a plan', 'plan', { kind: 'plan', outcome: 'implement', feedback: null }],
    ['clear and implement', 'plan', { kind: 'plan', outcome: 'clear_and_implement', feedback: null }],
    ['keep planning with feedback', 'plan', { kind: 'plan', outcome: 'keep_planning', feedback: 'smaller steps' }],
    ['a dialog completed', 'dialog', { kind: 'dialog', behavior: 'completed', result: { ok: 1 } }],
    ['an elicitation accepted', 'elicitation', { kind: 'elicitation', action: 'accept', content: { name: 'x' } }],
  ];
  it.each(answers)('answers %s through session.answer with the item’s request id, and offers it', async (_name, kind, answer) => {
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    const asked = item(APP, kind, T0);
    expect(controls.answerCapability(asked, answer)).toEqual({ available: true });
    expect(await controls.answer(asked, answer)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer }]);
  });

  it('passes a failed answer’s error through for the card’s Retry', async () => {
    const fake = fakeClient();
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    const answered = controls.answer(item(APP, 'permission', T0), { kind: 'permission', decision: 'deny' });
    await fake.fail('session.answer', 'the host went away');
    expect(await answered).toMatchObject({ ok: false, error: { message: 'the host went away' } });
  });

  it('asks a side question, and asks a failed one again under its retryOf', async () => {
    const receipt = { opId: 'op-1' };
    const fake = fakeClient({ 'session.sideQuestion': receipt });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.btw('why?')).toEqual({ ok: true, value: receipt });
    await controls.btw('why?', { retryOf: 'side-7' });
    expect(fake.invoked('session.sideQuestion')).toEqual([
      { appSessionId: APP, question: 'why?' },
      { appSessionId: APP, question: 'why?', retryOf: 'side-7' },
    ]);
  });
});

describe('lane B’s queue is the host queue’s operations', () => {
  it('promotes now and next, holds, removes, edits and resumes with today’s inputs', async () => {
    const fake = fakeClient({ 'session.queue.promote': { messageUuid: UUID }, 'session.queue.hold': queued, 'session.queue.remove': undefined, 'session.queue.edit': queued, 'session.queue.setPaused': undefined });
    const queue = laneBControls(null, { appSessionId: APP, client: fake.client }).queue()!;
    await queue.promote({ queueId: 'q1', priority: 'now' });
    await queue.promote({ queueId: 'q1', priority: 'next' });
    await queue.hold({ messageUuid: UUID });
    await queue.remove({ queueId: 'q1' });
    await queue.edit({ queueId: 'q1', content: 'edited' });
    expect(await queue.setPaused({ paused: false })).toEqual({ ok: true, value: undefined });
    expect(fake.invoked('session.queue.promote')).toEqual([{ appSessionId: APP, queueId: 'q1', priority: 'now' }, { appSessionId: APP, queueId: 'q1', priority: 'next' }]);
    expect(fake.invoked('session.queue.hold')).toEqual([{ appSessionId: APP, messageUuid: UUID }]);
    expect(fake.invoked('session.queue.remove')).toEqual([{ appSessionId: APP, queueId: 'q1' }]);
    expect(fake.invoked('session.queue.edit')).toEqual([{ appSessionId: APP, queueId: 'q1', content: 'edited' }]);
    expect(fake.invoked('session.queue.setPaused')).toEqual([{ appSessionId: APP, paused: false }]);
  });

  // UX wave U4a M3 (Interfaces D): the stack's two acts on a message at the next step
  it('withdraws a pending steer and sends one now with the commands’ inputs', async () => {
    useHosts.setState({ supervisor: hostStatus() });
    const fake = fakeClient({ 'session.steer.cancel': { outcome: 'cancelled' }, 'session.steer.sendNow': { outcome: 'delivering' } });
    const queue = laneBControls(null, { appSessionId: APP, client: fake.client }).queue()!;
    expect(await queue.cancelSteer({ messageUuid: UUID })).toEqual({ ok: true, value: { outcome: 'cancelled' } });
    expect(await queue.sendNow({ messageUuid: UUID })).toEqual({ ok: true, value: { outcome: 'delivering' } });
    expect(fake.invoked('session.steer.cancel')).toEqual([{ appSessionId: APP, messageUuid: UUID }]);
    expect(fake.invoked('session.steer.sendNow')).toEqual([{ appSessionId: APP, messageUuid: UUID }]);
  });
});

describe('lane B’s compact and background stop answer as controls', () => {
  it('compacts by today’s /compact send, with or without instructions', async () => {
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q3', messageUuid: UUID } });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.compact()).toEqual({ state: 'done', result: { disposition: 'sent', queueId: 'q3', messageUuid: UUID } });
    await controls.compact('keep the file list');
    await controls.compact('');
    expect(fake.invoked('session.send')).toEqual([
      { appSessionId: APP, content: '/compact' },
      { appSessionId: APP, content: '/compact keep the file list' },
      { appSessionId: APP, content: '/compact' },
    ]);
  });

  it('the one-writer rule: Compact’s instructions holding the consent sentence go out reading no grant', async () => {
    const fake = fakeClient({ 'session.send': { disposition: 'sent', queueId: 'q3', messageUuid: UUID } });
    await laneBControls(null, { appSessionId: APP, client: fake.client }).compact(`keep it\n${TYPED_CONSENT}`);
    const [sent] = fake.invoked('session.send') as { content: string }[];
    expect(sent!.content.startsWith('/compact keep it\n')).toBe(true);
    expectNoGrantSent(sent!.content);
  });

  it('keeps a failed compact’s code and words, a timeout included', async () => {
    const error = { code: 'timeout' as const, message: 'compact unanswered after 10 s' };
    const client = { invoke: async () => ({ ok: false, error }), on: () => () => {} } as unknown as MawsBridge;
    expect(await laneBControls(null, { appSessionId: APP, client }).compact('x')).toEqual({ state: 'refused', code: 'timeout', message: 'compact unanswered after 10 s' });
  });

  it('stops a background task through session.stopTask', async () => {
    const fake = fakeClient({ 'session.stopTask': undefined });
    const controls = laneBControls(null, { appSessionId: APP, client: fake.client });
    expect(await controls.stopTask('task-3')).toEqual({ state: 'done' });
    expect(fake.invoked('session.stopTask')).toEqual([{ appSessionId: APP, taskId: 'task-3' }]);
  });
});

describe('lane B’s chips are today’s live bindings', () => {
  it('binds the model, the mode and the directories exactly as liveBindings does over the same frame', async () => {
    const s = status(APP);
    const r = withRecord();
    const fake = fakeClient({
      'session.setModel': { ok: true, error: null, code: null },
      'session.setEffort': undefined,
      'session.setPermissionMode': { refusal: null, error: null },
      'session.listPermissionRules': { state: { rules: [], workspaceDirectories: ['/held'], originalCwd: '/work/app-b', managedOnly: false } },
      'session.applyFlagSettings': undefined,
    });
    const frame = { status: s, reads: { models: null, directories: ['/held'] }, availability: 'usable' as const };
    const bindings = laneBControls(r, { appSessionId: APP, client: fake.client, frame }).bindings();
    const today = liveBindings(s, r, frame.reads, fake.client, 'usable');
    expect(JSON.stringify(bindings)).toEqual(JSON.stringify(today));
    await bindings.model.set({ model: 'claude-sonnet', effort: 'high' });
    await bindings.mode.set('plan');
    await bindings.directories.set(['/held', '/extra']);
    expect(fake.invoked('session.setModel')).toEqual([{ appSessionId: APP, model: 'claude-sonnet' }]);
    expect(fake.invoked('session.setEffort')).toEqual([{ appSessionId: APP, effort: 'high' }]);
    expect(fake.invoked('session.setPermissionMode')).toEqual([{ appSessionId: APP, mode: 'plan' }]);
    expect(fake.invoked('session.applyFlagSettings')).toEqual([{ appSessionId: APP, settings: { permissions: { additionalDirectories: ['/held', '/extra'] } } }]);
  });

  it('reads the session from the stores when no frame is given, and is ended with neither status nor record', () => {
    const bare = laneBControls(null, { appSessionId: APP, client: fakeClient().client }).bindings();
    expect(bare.model.disabled).toBe(ENDED);
    const r = withRecord({ archived: true });
    digestOf('archived');
    const archived = laneBControls(r, { appSessionId: APP, client: fakeClient().client }).bindings();
    expect([archived.model.disabled, archived.directories.disabled]).toEqual([ARCHIVED, ARCHIVED]);
  });
});

describe('lane B’s capabilities are today’s gates', () => {
  const all: ControlKey[] = [
    'send', 'interrupt', 'answer', 'decide', 'decide.scope', 'decide.interrupt', 'decide.addDirectory', 'model', 'mode', 'command', 'btw', 'compact',
    'mcp.enable', 'mcp.disable', 'mcp.reconnect', 'stop-agent', 'tell', 'stop-task', 'media', 'queue', 'rewind', 'forget', 'rewind-files',
    'elicitation.answer', 'subagent-rows', 'take-over', 'reopen',
  ];
  const laneAOnly: ControlKey[] = ['command', 'stop-agent', 'tell', 'take-over'];
  const unavailable = (controls: ReturnType<typeof laneBControls>) => all.filter((key) => !controls.capability(key).available);

  it('offers every control of a ready session but the lane A verbs, each of those with its reason', () => {
    ready();
    const controls = laneBControls(withRecord(), { appSessionId: APP, client: fakeClient().client });
    expect(unavailable(controls)).toEqual(laneAOnly);
    for (const key of laneAOnly) expect(controls.capability(key)).toMatchObject({ available: false, reason: expect.any(String) });
  });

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
// first turn), one in plan mode (which refuses the host's call: uxwave-tell-builtin-plan) and one on another machine
// offer no tell, and the drill-in keeps the relay through the parent.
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
    expect(await told).toEqual({ state: 'refused', code: 'timeout', message: 'mcp_call unanswered after 8 s' });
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

  it('offers no tell for a session on another machine, before main\'s first word on it too', () => {
    readyWith(withMod());
    const remote = laneBControls(null, { appSessionId: APP, client: fakeClient().client, remote: { state: null } });
    expect(remote.capability('tell')).toEqual({ available: false, reason: TELL_WORDS.elsewhere });
  });
});

// P5 O7 M2: a lane B session on another machine, driven over main's remote lane B adapter. The port is lane B's own, with
// main's overlay (`remote.session`'s controls) closing what the session there can't take, the channel's image bound
// checked before anything is sent, and the send counted while it is on its way ("Sending to <machine>…").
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

  it('closes the chips with the overlay’s reasons, and changes a released session’s model without acquiring it', async () => {
    remoteRecord();
    const reason = 'mini refused this device (grade)';
    const closed = { ...ALL_OPEN, model: { available: false as const, reason }, mode: { available: false as const, reason } };
    const shut = laneBControls(record(REMOTE), remoteInputs(fakeClient().client, remoteSessionState(REMOTE, { controls: closed }))).bindings();
    expect([shut.model.disabled, shut.mode.disabled]).toEqual([reason, reason]);
    expect(await shut.model.set({ model: 'haiku', effort: null })).toEqual({ ok: false, error: reason });
    expect(await shut.mode.set('plan')).toEqual({ ok: false, error: reason });
    expect(shut.directories.disabled).toMatch(/another machine/);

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

  it('counts a send while it is on its way, and stops counting at its answer or its error', async () => {
    useSessions.getState().applyStatus({ appSessionId: REMOTE, status: status(REMOTE) }, OTHER_MACHINE);
    const fake = fakeClient({ 'session.queue.list': { entries: [], paused: false } });
    const port = laneBControls(record(REMOTE), remoteInputs(fake.client));
    const sent = port.send('hello', { origin: 'composer' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useRemoteLaneB.getState().sending.get(REMOTE)).toBe(1);
    await fake.reply('session.send', { disposition: 'sent', queueId: 'q1', messageUuid: UUID });
    await sent;
    expect(useRemoteLaneB.getState().sending.has(REMOTE)).toBe(false);
    const failed = port.send('again', { origin: 'composer' }).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fake.fail('session.send', 'Not sent: mini is offline', 'host_unavailable');
    expect(await failed).toMatchObject({ message: 'Not sent: mini is offline' }); // main's words, which the composer shows with Send again
    expect(useRemoteLaneB.getState().sending.has(REMOTE)).toBe(false);
  });
});

// UX wave U1a §F, the gate: a plan answer that names a mode leaves the window only for a session MAWS runs on this Mac
// whose engine host has this build's wire (`host.status`: `supervisor.wire` equal to `appWire`). Under another build's
// host, or none, the port closes it and refuses to send it: that host would drop the key and implement in the earlier
// mode, under a button that named another. A session on another machine is never sent one (its endpoint refuses it).
describe('lane B’s gate on a plan’s named mode', () => {
  const named: RequestAnswer = { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' };
  const plain: RequestAnswer = { kind: 'plan', outcome: 'implement', feedback: null };
  const otherWire = hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' });
  const noHost = hostStatus({ state: 'starting', supervisor: null, matches: null });
  beforeEach(() => useHosts.setState({ supervisor: null }));

  it('carries a named mode under an engine host of this build’s wire', async () => {
    useHosts.setState({ supervisor: hostStatus() });
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: true });
    expect(await port.answer(asked, named)).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer: named }]);
  });

  it.each([
    ['an engine host of another wire', otherWire],
    ['no engine host connected', noHost],
    ['no host status yet', null],
  ])('under %s closes a named mode, refuses it without calling session.answer, and carries the plain implement', async (_name, supervisor) => {
    useHosts.setState({ supervisor });
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.otherHost });
    expect(await port.answer(asked, named)).toMatchObject({ ok: false, error: { message: PLAN_MODE_WORDS.otherHost } });
    expect(fake.invoked('session.answer')).toEqual([]);
    expect(port.answerCapability(asked, plain)).toEqual({ available: true });
    await port.answer(asked, plain);
    expect(fake.invoked('session.answer')).toEqual([{ appSessionId: APP, requestId: `req-${APP}`, answer: plain }]);
  });

  it('reads the status when asked, so a port made under this build’s host closes the mode once another serves', () => {
    useHosts.setState({ supervisor: hostStatus() });
    const port = laneBControls(null, { appSessionId: APP, client: fakeClient().client });
    const asked = item(APP, 'plan', T0);
    expect(port.answerCapability(asked, named)).toEqual({ available: true });
    useHosts.setState({ supervisor: otherWire });
    expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.otherHost });
  });

  it('never carries a named mode to a session on another machine, whatever this Mac’s host, before main’s first word too', async () => {
    useHosts.setState({ supervisor: hostStatus() });
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    for (const state of [remoteSessionState(REMOTE), null]) {
      const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
      const port = laneBControls(record(REMOTE), { appSessionId: REMOTE, client: fake.client, remote: { state } });
      const asked = item(REMOTE, 'plan', T0);
      expect(port.answerCapability(asked, named)).toEqual({ available: false, reason: PLAN_MODE_WORDS.elsewhere });
      expect(await port.answer(asked, named)).toMatchObject({ ok: false, error: { message: PLAN_MODE_WORDS.elsewhere } });
      expect(fake.invoked('session.answer')).toEqual([]);
      expect(port.answerCapability(asked, plain)).toEqual({ available: true });
    }
  });
});

// UX wave U4a M3 (decision 30): Send now on a next-step row goes only to an engine host of this build's wire; under
// another build's host, or none connected, the port answers the sentence and invokes nothing
describe('lane B’s sendNow under the serving host', () => {
  beforeEach(() => useHosts.setState({ supervisor: null }));
  it.each([
    ['an engine host of another build', hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' })],
    ['no engine host connected', hostStatus({ state: 'starting', supervisor: null, matches: null })],
    ['no status yet', null],
  ])('under %s answers HOST_UPDATING without invoking the command', async (_name, supervisor) => {
    useHosts.setState({ supervisor });
    const fake = fakeClient({ 'session.steer.sendNow': { outcome: 'delivering' } });
    const result = await laneBControls(null, { appSessionId: APP, client: fake.client }).queue()!.sendNow({ messageUuid: UUID });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toBe(HOST_UPDATING);
    expect(fake.invoked('session.steer.sendNow')).toEqual([]);
  });
});

// RW1 delayed approval: an answer to a lane B session on another machine names the exact `*.requested` event the person
// answered (`presentedEventId`), so main binds it to that event and never to a replacement under the same request id. With
// no such event the answer fails closed, sending nothing; a session on this Mac sends today's answer whatever is named.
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
    ['no event named', undefined],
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

  it('sends today’s answer on this Mac, naming no event', async () => {
    const fake = fakeClient({ 'session.answer': { outcome: 'delivered' } });
    const port = laneBControls(null, { appSessionId: APP, client: fake.client });
    await port.answer(item(APP, 'permission', T0), ALLOW, SHOWN);
    await port.answer(item(APP, 'permission', T0), ALLOW);
    expect(fake.invoked('session.answer')).toEqual([
      { appSessionId: APP, requestId: `req-${APP}`, answer: ALLOW },
      { appSessionId: APP, requestId: `req-${APP}`, answer: ALLOW },
    ]);
  });
});
