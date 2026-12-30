// Lane A behind the controls port (P5 O9 M5, Interfaces §C and §D): a terminal session driven through its sminos bridge.
// Each control's capability is drawn from the session's capability list, never from its lane; each method reaches its
// `laneA.*` command with the inputs Interfaces §A gives and maps the answer into the port's (lane B's) types.
import type { Catalog } from 'desk-hub/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import type { LaneARaised, LaneAState } from '@shared/ipc/schema/lane-a';
import { laneARequestId } from '@shared/lane-a/attention-entry';
import { presentedAnswerOf } from '@shared/lane-a/presented';
import { item, record, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { EMPTY_CATALOG } from '../../stores/catalog';
import { applyLaneAState, connectLaneA, laneAModelsOf, readMachineModels, resetLaneAStore, useLaneA } from '../../stores/lane-a';
import { laneACatalog, laneAState } from '../../lane-a/test-support/lane-a-state';
import { raceOf } from '../../lane-a/race';
import { resetUploadFollows } from '../../lane-a/uploads';
import { resetLaneAWatches } from '../../lane-a/watches';
import { TERMINAL_KEEPS_NO_QUEUE } from '../../composer/submit/submit-state'; // UX wave U4a
import type { ModelInfo } from '../../composer/setup-intent';
import { useSessions } from '../../stores/sessions';
import { laneAAnswerCapability, laneAControls, LANE_A_WORDS, modelRows, rowRunning } from './lane-a';

const APP = at('app-a') as AppSessionId;
const terminal = { kind: 'terminal', pid: 4242 } as const;
const rec = record(APP, { holder: terminal, directory: '/work/here' });

beforeEach(() => {
  resetLaneAStore();
  resetLaneAWatches();
  resetUploadFollows();
});

function port(over: Partial<LaneAState> = {}, given: Parameters<typeof fakeClient>[0] = {}) {
  const state = laneAState(APP, over);
  applyLaneAState(APP, state);
  useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(APP, laneACatalog()) }));
  const fake = fakeClient({ 'laneA.catalog': laneACatalog(), ...given });
  return { fake, controls: laneAControls(state, rec, { appSessionId: APP, client: fake.client }) };
}

describe('capability', () => {
  it('draws the conversation verbs from the bridge’s ops and the turn, and the rest from its controls', () => {
    const { controls } = port();
    expect(controls.capability('send')).toEqual({ available: true });
    expect(controls.capability('command')).toEqual({ available: true });
    expect(controls.capability('stop-task')).toEqual({ available: true });
    expect(controls.capability('answer')).toEqual({ available: true });
    expect(controls.capability('interrupt')).toEqual({ available: false, reason: LANE_A_WORDS.idle }); // nothing runs
    expect(port({ turn: { running: true, unknown: false } }).controls.capability('interrupt')).toEqual({ available: true });
    expect(controls.capability('model')).toEqual({ available: true });
    expect(controls.capability('btw')).toEqual({ available: true });
    expect(controls.capability('stop-agent')).toEqual({ available: true });
    expect(controls.capability('tell')).toEqual({ available: true });
    expect(controls.capability('mcp.enable')).toEqual({ available: true });
    expect(controls.capability('mcp.reconnect')).toEqual({ available: true });
    expect(controls.capability('subagent-rows')).toEqual({ available: true });
    expect(controls.capability('take-over')).toEqual({ available: true });
    expect(controls.capability('media')).toEqual({ available: true }); // M7
  });

  it('reads a control a sminos does not name as not in that version, and an op it lacks as not in this sminos', () => {
    const { controls } = port({ controls: {}, ops: ['deliver'] });
    expect(controls.capability('btw')).toEqual({ available: false, reason: 'Not in sminos 1.25.0' });
    expect(controls.capability('command')).toEqual({ available: false, reason: 'Not in this session’s sminos (1.25.0)' });
  });

  it('closes MCP’s verbs when the catalog’s /mcp route does not run them', () => {
    const { controls } = port();
    useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(APP, laneACatalog({ commands: [] })) }));
    expect(controls.capability('mcp.enable')).toMatchObject({ available: false });
  });
});

describe('send', () => {
  it('delivers plain words in either turn state and reads their entry as sent or steered', async () => {
    const { fake, controls } = port({}, { 'laneA.send': { key: { writer: 'maws/m', seq: 1 }, state: 'entered', uuid: 'row-1' } });
    expect(await controls.send('hello there', { origin: 'composer' })).toEqual({ disposition: 'sent', started: false, messageUuid: 'row-1' });
    expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: APP, text: 'hello there' }]);
    const busy = port({ turn: { running: true, unknown: false } }, { 'laneA.send': { key: { writer: 'maws/m', seq: 2 }, state: 'entered', uuid: 'row-2' } });
    expect(await busy.controls.send([{ type: 'text', text: 'and' }, { type: 'text', text: 'more' }], { origin: 'composer' })).toMatchObject({ disposition: 'steered' });
    expect(busy.fake.invoked('laneA.send')).toEqual([{ appSessionId: APP, text: 'and\nmore' }]);
  });

  it('keeps a refusal’s reason, and calls a send whose fate is not known neither sent nor refused', async () => {
    const refused = port({}, { 'laneA.send': { key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' } });
    expect(await refused.controls.send('x', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: 'too many messages waiting for this session' });
    const later = port({}, { 'laneA.send': { key: { writer: 'maws/m', seq: 3 }, state: 'submitted' } });
    expect(await later.controls.send('slow words', { origin: 'composer' })).toEqual({ disposition: 'unconfirmed', started: false });
  });

  it('runs a `/` text whose route runs as a command, and refuses one whose route does not, sending nothing', async () => {
    const { fake, controls } = port({}, { 'laneA.command': { state: 'done', result: { queued: true, id: 'cmd-1' } } });
    expect(await controls.send('/rename o9-sitting', { origin: 'composer' })).toEqual({ disposition: 'sent', started: false });
    expect(fake.invoked('laneA.command')).toEqual([{ appSessionId: APP, name: 'rename', args: 'o9-sitting' }]);
    expect(await controls.send('/config', { origin: 'composer' })).toMatchObject({ disposition: 'refused', reason: expect.stringContaining('opens a panel in the terminal') });
    expect(await controls.send('/doctor', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: 'runs only in the terminal' });
    expect(fake.invoked('laneA.command')).toHaveLength(1);
    expect(fake.invoked('laneA.send')).toEqual([]);
  });

  // UX wave U4a (l3-input-03; Interfaces D): MAWS keeps no queue for a terminal session, so ⌘Enter during its turn is
  // refused with the sentence and nothing goes; with no turn running it sends as Enter does
  it('refuses a prompt kept for after the turn while a turn runs, sending nothing; idle, it sends', async () => {
    const busy = port({ turn: { running: true, unknown: false } }, { 'laneA.send': { key: { writer: 'maws/m', seq: 5 }, state: 'entered', uuid: 'row-5' } });
    const precheck = () => true;
    expect(await busy.controls.send('later', { origin: 'composer', when: 'after', precheck })).toEqual({ disposition: 'refused', started: false, reason: TERMINAL_KEEPS_NO_QUEUE });
    expect(await busy.controls.send([{ type: 'text', text: 'later' }], { origin: 'composer', when: 'after' })).toEqual({ disposition: 'refused', started: false, reason: TERMINAL_KEEPS_NO_QUEUE });
    expect(busy.fake.calls.filter((c) => ['invoke laneA.send', 'invoke laneA.media', 'invoke laneA.command'].includes(c))).toEqual([]);
    const idle = port({}, { 'laneA.send': { key: { writer: 'maws/m', seq: 6 }, state: 'entered', uuid: 'row-6' } });
    expect(await idle.controls.send('now', { origin: 'composer', when: 'after' })).toEqual({ disposition: 'sent', started: false, messageUuid: 'row-6' });
    expect(idle.fake.invoked('laneA.send')).toEqual([{ appSessionId: APP, text: 'now' }]);
  });

  it('honours the caller’s own checks', async () => {
    const { fake, controls } = port();
    expect(await controls.send('x', { origin: 'composer', precheck: () => false })).toEqual({ disposition: 'refused', started: false });
    expect(fake.calls.filter((c) => c.startsWith('invoke laneA.send'))).toEqual([]);
  });
});

// P5 O9 M7: the image and document blocks of a send go as `laneA.media`'s files, its text after them as the words.
describe('attachments', () => {
  const image = (data: string, mediaType = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: mediaType, data } });
  const pdf = (data: string) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
  const done = { state: 'done', result: { upload: 'up-1', root: '/work/here/.claude/desk-uploads/e', paths: [] } };
  const entered = { key: { writer: 'maws/m', seq: 1 }, state: 'entered', uuid: 'row-1' };

  const capable = ['rl2.terminal-media'];

  it('sends four files to the remote terminal as shown, not the launch that replaced it while starting the press', async () => {
    const { fake, controls } = remotePort({}, { 'laneA.media': done }, capable);
    const files = [image('iVBO'), pdf('JVBE'), image('iVBO'), pdf('JVBE')];
    const press = {
      id: 'one', conversation: 'eng-1', gone: () => false,
      start: vi.fn(), left: vi.fn(),
      send: vi.fn(async () => ({ ok: true, value: done })) as never,
    };
    applyLaneAState(APP, laneAState(APP, { launch: 'next' }));
    expect(await controls.send(files as never, { origin: 'composer', press })).toEqual({ disposition: 'sent', started: false });
    expect(press.send).toHaveBeenCalledWith('laneA.media', {
      appSessionId: APP, shown: 'launch-1', conversation: 'eng-1',
      files: [
        { name: 'image-1.png', mediaType: 'image/png', data: 'iVBO' },
        { name: 'document-2.pdf', mediaType: 'application/pdf', data: 'JVBE' },
        { name: 'image-3.png', mediaType: 'image/png', data: 'iVBO' },
        { name: 'document-4.pdf', mediaType: 'application/pdf', data: 'JVBE' },
      ],
    }, null);
    expect(press.start).not.toHaveBeenCalled();
    expect(fake.invoked('session.acquire')).toEqual([]);
  });

  it('needs both the host and the live terminal’s media support, before sending even the words', async () => {
    for (const { controls, fake } of [
      remotePort({}, {}, null),
      remotePort(),
      remotePort({ launch: null }, {}, capable),
      remotePort({ ops: ['deliver'] }, {}, capable),
      remotePort({ controls: { media: { available: false, reason: 'not available' } } }, {}, capable),
      remotePort({ bridge: 'none' }, {}, capable),
    ]) {
      expect(controls.capability('media').available).toBe(false);
      expect(await controls.send([image('iVBO'), { type: 'text', text: 'read' }] as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused' });
      expect([...fake.invoked('laneA.media'), ...fake.invoked('laneA.send')]).toEqual([]);
    }
    const { controls, fake } = remotePort({}, { 'laneA.media': done, 'laneA.send': entered }, capable);
    for (const content of [[image('a', 'text/plain')], Array(5).fill(pdf('JVBE')), [image('a'), { type: 'text', text: ' /rename this' }]]) {
      expect(await controls.send(content as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused' });
    }
    expect([...fake.invoked('laneA.media'), ...fake.invoked('laneA.send'), ...fake.invoked('laneA.command')]).toEqual([]);
  });

  it('does not upload before refusing a caption longer than the remote terminal takes', async () => {
    const { controls, fake } = remotePort({}, { 'laneA.media': done, 'laneA.send': entered }, capable);
    const content = [pdf('JVBE'), { type: 'text', text: 'a'.repeat(65_537) }];
    expect(await controls.send(content as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused', reason: expect.stringMatching(/too long/i) });
    expect([...fake.invoked('laneA.media'), ...fake.invoked('laneA.send')]).toEqual([]);
  });

  it('leaves only the words when a different launch takes over during a confirmed upload', async () => {
    const { controls, fake } = remotePort({}, { 'laneA.send': entered }, capable);
    const send = controls.send([pdf('JVBE'), { type: 'text', text: 'read' }] as never, { origin: 'composer' });
    applyLaneAState(APP, laneAState(APP, { launch: 'new' }));
    await fake.reply('laneA.media', done);
    expect(await send).toMatchObject({ disposition: 'refused', reason: expect.stringMatching(/images or PDFs went/i) });
    expect(fake.invoked('laneA.send')).toEqual([]);
  });

  it('sends the files through laneA.media under the composer’s names, then the words, and follows the upload', async () => {
    const { fake, controls } = port({}, { 'laneA.media': done, 'laneA.send': entered });
    const content = [image('iVBO'), pdf('JVBE'), { type: 'text', text: 'what are these?' }];
    expect(await controls.send(content as never, { origin: 'composer', attachmentNames: ['shot.png', 'notes.pdf'] })).toEqual({ disposition: 'sent', started: false, messageUuid: 'row-1' });
    expect(fake.invoked('laneA.media')).toEqual([{ appSessionId: APP, files: [{ name: 'shot.png', mediaType: 'image/png', data: 'iVBO' }, { name: 'notes.pdf', mediaType: 'application/pdf', data: 'JVBE' }] }]);
    expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: APP, text: 'what are these?' }]);
    const order = fake.calls.filter((c) => c === 'invoke laneA.media' || c === 'invoke laneA.send');
    expect(order).toEqual(['invoke laneA.media', 'invoke laneA.send']);
    expect(useLaneA.getState().uploads.get(APP)).toEqual([{ upload: 'up-1', files: [{ name: 'shot.png', state: 'queued', reason: null }, { name: 'notes.pdf', state: 'queued', reason: null }] }]);
  });

  it('sends files alone with no words, and names a file the composer left unnamed by its kind and place', async () => {
    const { fake, controls } = port({}, { 'laneA.media': done });
    expect(await controls.send([image('/9j/', 'image/jpeg'), pdf('JVBE')] as never, { origin: 'composer', attachmentNames: ['\u0007\n'] })).toEqual({ disposition: 'sent', started: false });
    expect((fake.invoked('laneA.media')[0] as { files: { name: string }[] }).files.map((f) => f.name)).toEqual(['image-1.jpg', 'document-2.pdf']);
    expect(fake.invoked('laneA.send')).toEqual([]);
  });

  it('refuses before anything goes: a fifth file, media the bridge closes, a slash command with files, words the bridge can’t take', async () => {
    const five = port({}, { 'laneA.media': done });
    expect(await five.controls.send([1, 2, 3, 4, 5].map(() => image('iVBO')) as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused', reason: LANE_A_WORDS.tooManyFiles });
    const closed = port({ controls: { media: { available: false, reason: 'this engine takes no desk uploads' } } }, { 'laneA.media': done });
    expect(await closed.controls.send([image('iVBO')] as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused', reason: 'This engine takes no desk uploads' });
    const slash = port({}, { 'laneA.media': done });
    expect(await slash.controls.send([image('iVBO'), { type: 'text', text: '/rename x' }] as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused', reason: LANE_A_WORDS.commandWithFiles });
    const noDeliver = port({ ops: ['media'] }, { 'laneA.media': done });
    expect(await noDeliver.controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toMatchObject({ disposition: 'refused' });
    for (const p of [five, closed, slash, noDeliver]) expect(p.fake.invoked('laneA.media')).toEqual([]);
  });

  it('keeps the draft when the upload is refused or may have gone, sending no words', async () => {
    const refused = port({}, { 'laneA.media': { state: 'refused', code: 'unsafe', message: 'the upload was not saved: .claude is a link' } });
    expect(await refused.controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: 'The upload was not saved: .claude is a link' });
    const unknown = port({}, { 'laneA.media': { state: 'unknown', why: 'timeout', id: 'up-9' } });
    expect(await unknown.controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: LANE_A_WORDS.unknownMedia, unsure: true });
    expect([...refused.fake.invoked('laneA.send'), ...unknown.fake.invoked('laneA.send')]).toEqual([]);
  });

  it('does not call an ambiguous transport failure a refusal or send the text', async () => {
    const { controls, fake } = port();
    const send = controls.send([pdf('JVBE'), { type: 'text', text: 'look' }] as never, { origin: 'composer' });
    await fake.fail('laneA.media', 'lost the reply', 'host_unavailable', { unknown: 'expired' });
    expect(await send).toMatchObject({ disposition: 'refused', unsure: true });
    expect(fake.invoked('laneA.send')).toEqual([]);
  });

  it('says the files went when the words then are refused', async () => {
    const { controls } = port({}, { 'laneA.media': done, 'laneA.send': { key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' } });
    expect(await controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: LANE_A_WORDS.wordsAfterFiles('too many messages waiting for this session') });
    const gone = port({}, { 'laneA.media': done });
    const sending = gone.controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' });
    await vi.waitFor(() => expect(gone.fake.pending('laneA.send')).toBe(1));
    await gone.fake.fail('laneA.send', 'the services host exited', 'host_unavailable', { unknown: 'host-gone' });
    expect(await sending, 'its host went with them, which may have sent them').toMatchObject({ disposition: 'refused', reason: LANE_A_WORDS.wordsAfterFilesUnknown });
  });
});

describe('the other controls', () => {
  it('interrupts for Stop and Esc alike, naming the launch and turn on screen, the queue flags ignored', async () => {
    const { fake, controls } = port({ turn: { running: true, unknown: false, id: 't-1' } }, { 'laneA.interrupt': { state: 'done', result: {} } });
    expect(await controls.interrupt({ cancelEngineQueued: false, holdEngineQueued: true })).toEqual({ ok: true, value: { stillQueued: [], cancelled: [] } });
    expect(await controls.interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: true });
    expect(fake.invoked('laneA.interrupt')).toEqual([
      { appSessionId: APP, presented: { launch: 'launch-1', turn: 't-1' } },
      { appSessionId: APP, presented: { launch: 'launch-1', turn: 't-1' } },
    ]);
  });

  // RW6: the turn ended in the same moment as the press; sent, the Stop would interrupt the next one
  it('stops nothing with no turn on screen, sending nothing', async () => {
    const { fake, controls } = port({}, { 'laneA.interrupt': { state: 'done', result: {} } });
    expect(await controls.interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: false, error: { message: 'no turn was running when you pressed Stop' } });
    expect(fake.invoked('laneA.interrupt')).toEqual([]);
  });

  // RW6: the request the card drew settled and another came under its id before the card was drawn again
  it('answers the request on the card, and sends nothing to another raised under its id', async () => {
    const drawn: LaneARaised = { request: 'req-1', session: 'eng-1', tool: 'Bash', input: { command: 'ls' }, appearance: 'raise-1' };
    const { fake, controls } = port({ pending: [drawn] }, { 'laneA.answer': { outcome: 'delivered' } });
    const card = item(APP, 'permission', T0, { request: { requestId: 'req-1' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    const allow: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'once' };
    expect(await controls.answer(card, allow, laneARequestId(drawn))).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('laneA.answer')).toEqual([{ appSessionId: APP, request: 'req-1', answer: allow, presented: await presentedAnswerOf(drawn, 'launch-1') }]);
    applyLaneAState(APP, laneAState(APP, { pending: [{ ...drawn, input: { command: 'rm -rf build' }, appearance: 'raise-2' }] }));
    expect(await controls.answer(card, allow, laneARequestId(drawn))).toMatchObject({ ok: false, error: { message: 'Not answered: the request changed. Review the current request.' } });
    expect(fake.invoked('laneA.answer')).toHaveLength(1);
  });

  it.each([true, false])('a re-raised question remains actionable when told the old settlement (late: %s)', async (late) => {
    const q: LaneARaised = { request: 'req', session: 'eng-1', tool: 'AskUserQuestion', input: {}, async: true, appearance: 'first' };
    const { fake, controls } = port({ pending: [q] });
    const card = item(APP, 'permission', T0, { request: { requestId: 'req' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    const sent = controls.answer(card, { kind: 'permission', decision: 'deny' }, laneARequestId(q));
    await vi.waitFor(() => expect(fake.pending('laneA.answer')).toBe(1));
    const replace = () => applyLaneAState(APP, laneAState(APP, { pending: [{ ...q, appearance: 'second' }] }));
    if (late) replace();
    await fake.reply('laneA.answer', { outcome: 'not_pending', settled: { request: 'req', session: 'eng-1', winner: 'web', outcome: 'withdrawn', by: 'other' } });
    await sent;
    if (!late) replace();
    const { states, told } = useLaneA.getState();
    expect(raceOf(states.get(APP)!, told.get(APP)?.get('req') ?? null, 'req', 0)).toEqual({ asked: true, settled: null, terminalOnly: false });
  });

  it('maps a refusal and an unknown outcome into the port’s error shape, never a new code', async () => {
    const stop = port({ turn: { running: true, unknown: false } }, { 'laneA.interrupt': { state: 'unknown', why: 'timeout' } });
    expect(await stop.controls.interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: false, error: { message: LANE_A_WORDS.unknownStop('The terminal'), issues: { unknown: 'timeout' } } });
    const refused = port({ turn: { running: true, unknown: false } }, { 'laneA.interrupt': { state: 'refused', code: 'no-bridge', message: 'gone' } });
    expect(await refused.controls.interrupt({ cancelEngineQueued: false })).toEqual({ ok: false, error: { code: 'internal', message: 'gone', issues: { refusal: 'no-bridge' } } });
    const unknown = port({}, { 'laneA.btw': { state: 'unknown', why: 'timeout' } });
    expect(await unknown.controls.btw('why?')).toMatchObject({ ok: false, error: { code: 'internal', issues: { unknown: 'timeout' } } });
  });

  it('asks a side question as an op, a retry asking again', async () => {
    const { fake, controls } = port({}, { 'laneA.btw': { state: 'done', result: { started: true, id: 'cmd-9' } } });
    expect(await controls.btw('why?', { retryOf: 'cmd-1' })).toEqual({ ok: true, value: { opId: 'cmd-9' } });
    expect(fake.invoked('laneA.btw')).toEqual([{ appSessionId: APP, prompt: 'why?' }]);
  });
});

describe('the chips', () => {
  // the ten aliases a real bridge sends, over what the machine lists for a session MAWS runs there
  const OPTIONS = ['default', 'sonnet', 'opus', 'haiku', 'fable', 'best', 'sonnet[1m]', 'opus[1m]', 'fable[1m]', 'opusplan'];
  const catalogOf = (aliases: Record<string, string | null>, options = OPTIONS) => ({ models: { options, aliases } }) as unknown as Catalog;
  const MAPPED = { sonnet: 'claude-sonnet-5-6[1m]', opus: 'claude-opus-5-6[1m]', haiku: 'claude-haiku-5-5[1m]' };
  const MACHINE: ModelInfo[] = [
    { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-6', effectiveWindow: 400_000 },
    { value: 'opus', displayName: 'Opus 5.6', resolvedModel: 'claude-opus-5-6', description: 'Custom Opus model (claude-opus-5-6[1m])', supportsEffort: true, effectiveWindow: 400_000 },
    { value: 'fable', displayName: 'Fable 5.2', resolvedModel: 'claude-fable-5-2', description: 'Custom Fable model (claude-fable-5-2[1m])', supportsEffort: true, effectiveWindow: 400_000 },
    { value: 'sonnet', displayName: 'Sonnet 5.6', resolvedModel: 'claude-sonnet-5-6', supportsEffort: true, effectiveWindow: 400_000 },
    { value: 'haiku', displayName: 'Haiku 5.5', resolvedModel: 'claude-haiku-5-5', supportsEffort: true },
    { value: 'opusplan', displayName: 'Opus Plan Mode', resolvedModel: 'claude-opus-5-6' },
    { value: 'lab/custom-one', displayName: 'Custom One', resolvedModel: 'lab/custom-one' },
    { value: 'claude/vendor/some-model[1m]', displayName: 'Some Model (Vendor)', resolvedModel: 'claude/vendor/some-model[1m]', effectiveWindow: 400_000 },
  ];
  const shown = (rows: ModelInfo[]) => rows.map((r) => [r.value, r.displayName]);

  it('lists the machine’s models as a session MAWS runs has them, each by a name the bridge’s model op takes', () => {
    const rows = modelRows(catalogOf(MAPPED), MACHINE, 'claude-opus-5-6');
    expect(shown(rows)).toEqual([
      ['opus', 'Opus 5.6'],
      ['claude-fable-5-2[1m]', 'Fable 5.2'], // the catalog maps no fable, and the op refuses the alias unmapped: by its id
      ['sonnet', 'Sonnet 5.6'],
      ['haiku', 'Haiku 5.5'],
      ['lab/custom-one', 'Custom One'],
      ['claude/vendor/some-model[1m]', 'Some Model (Vendor)'],
    ]);
    expect(rowRunning(rows, 'claude-opus-5-6')?.value).toBe('opus');
    expect(rowRunning(rows, 'claude-opus-5-6[1m]')?.value).toBe('opus'); // one engine names the context, another does not
  });

  it('takes an alias’s model from the terminal over a list of another engine version, and claims the window only for the same model', () => {
    const rows = modelRows(catalogOf({ ...MAPPED, opus: 'claude-opus-5-7[1m]', sonnet: 'claude-sonnet-5-6' }), MACHINE);
    expect(rows[0]).toMatchObject({ value: 'opus', displayName: 'Opus 5.7', resolvedModel: 'claude-opus-5-7[1m]' });
    expect(rows[0]).not.toHaveProperty('effectiveWindow');
    expect(rows.find((r) => r.value === 'sonnet')).not.toHaveProperty('effectiveWindow'); // the terminal's asks for no 1M context
    expect(rows.find((r) => r.value === 'claude-fable-5-2[1m]')).toMatchObject({ effectiveWindow: 400_000 });
  });

  it('names what the terminal says it runs where the machine’s list is not known, and offers no alias the op refuses', () => {
    expect(shown(modelRows(catalogOf(MAPPED), null))).toEqual([['opus', 'Opus 5.6'], ['sonnet', 'Sonnet 5.6'], ['haiku', 'Haiku 5.5']]);
    expect(shown(modelRows(catalogOf({ opus: null }), null, 'claude-fable-5-2[1m]'))).toEqual([['claude-fable-5-2[1m]', 'Fable 5.2']]);
    expect(shown(modelRows(catalogOf({ opus: 'house-model' }), null))).toEqual([['opus', 'house-model']]);
  });

  it('lists the model the session runs when nothing else does, and no name or model twice', () => {
    const rows = modelRows(catalogOf(MAPPED), [...MACHINE, { value: 'opus[1m]', displayName: 'Opus 5.6 (1M context)', resolvedModel: 'claude-opus-5-6[1m]' }], 'claude-opus-5-5');
    expect(rows.at(-1)).toMatchObject({ value: 'claude-opus-5-5', displayName: 'Opus 5.5' });
    expect(new Set(rows.map((r) => r.displayName)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.resolvedModel)).size).toBe(rows.length);
  });

  it('reads the machine’s list for the session shown, for the route a terminal takes there, and names the chip from it', async () => {
    const state = laneAState(APP, { model: 'claude/vendor/some-model[1m]' });
    const fake = fakeClient({ 'laneA.list': { states: [state] }, 'laneA.catalog': laneACatalog({ models: { options: OPTIONS, aliases: MAPPED } }), 'engine.models': { models: MACHINE, source: 'cached', at: null } });
    useSessions.setState((s) => ({ records: new Map(s.records).set(APP, rec) }));
    const off = connectLaneA(fake.client);
    await vi.waitFor(() => expect(useLaneA.getState().catalogs.has(APP)).toBe(true));
    readMachineModels(APP);
    await vi.waitFor(() => expect(laneAModelsOf(APP)).not.toBeNull());
    expect(fake.invoked('engine.models')).toEqual([{ refresh: false, route: 'machine', cwd: '/work/here' }]);
    const { model } = laneAControls(state, rec, { appSessionId: APP, client: fake.client }).bindings();
    expect(model.label).toBe('Some Model');
    expect(model.options.map((o) => o.displayName)).toContain('Fable 5.2');
    off();
  });

  // The O9 sitting (item 4): after `/model haiku` and `/effort low` in the terminal the chip still read Opus. It names
  // what the session's latest request ran on; an override MAWS set names itself before the next request carries it.
  it('names the model and effort the session runs on, an override MAWS set winning, each part on its own', () => {
    expect(port({ model: 'claude-haiku-5-5', effort: 'low' }).controls.bindings().model.label).toBe('Haiku 5.5 Low');
    expect(port({ model: 'claude-haiku-5-5', effort: 'low', override: { model: 'sonnet', effort: null } }).controls.bindings().model.label).toBe('Sonnet 4.5 Low');
    expect(port({ model: 'claude-haiku-5-5', effort: 'low', override: { model: null, effort: 'high' } }).controls.bindings().model.label).toBe('Haiku 5.5 High');
    // what MAWS set stays the selector's choice: the terminal's own is its Default
    expect(port({ model: 'claude-haiku-5-5', effort: 'low' }).controls.bindings().model.value).toEqual({ model: null, effort: null });
  });

  it('sends only what changed', async () => {
    const { fake, controls } = port({ override: { model: 'haiku', effort: null } }, { 'laneA.model': { state: 'done', result: {} } });
    expect(await controls.bindings().model.set({ model: 'haiku', effort: 'low' })).toEqual({ ok: true });
    expect(await controls.bindings().model.set({ model: 'sonnet', effort: null })).toEqual({ ok: true });
    expect(fake.invoked('laneA.model')).toEqual([{ appSessionId: APP, effort: 'low' }, { appSessionId: APP, model: 'sonnet' }]);
  });

  it('closes the mode and the directories with their reasons', async () => {
    const { bindings, capability } = port().controls;
    const controlsCapabilityMode = () => capability('mode');
    // the O9 sitting: no bridge event or read reports the session's mode, so the chip names none (never a default)
    expect(bindings().mode).toMatchObject({ value: null, unreported: true, disabled: LANE_A_WORDS.modeUnreported });
    expect(await bindings().mode.set('plan')).toEqual({ ok: false, error: LANE_A_WORDS.mode });
    expect(controlsCapabilityMode()).toEqual({ available: false, reason: LANE_A_WORDS.mode }); // Q2's words where the gap is listed
    expect(bindings().directories.disabled).toBe(LANE_A_WORDS.directories);
    expect(bindings().location.path).toBe('/work/here');
  });

  // UX wave U8c-2 (M4 decision 10): the location chip names the working folder and the branch recorded for it.
  it('names the working folder and its recorded branch in the location chip', () => {
    const state = laneAState(APP);
    applyLaneAState(APP, state);
    const moved = { ...rec, branch: 'main', agentFolder: { checkout: '/work/here/.claude/worktrees/w1', cwd: '/work/here/.claude/worktrees/w1/src', branch: 'w1', linked: true } };
    const { client } = fakeClient({ 'laneA.catalog': laneACatalog() });
    expect(laneAControls(state, moved, { appSessionId: APP, client }).bindings().location).toMatchObject({ path: '/work/here/.claude/worktrees/w1', branch: 'w1' });
  });

  // sminos 1.27.14: the bridge reports the mode (main's state holds it only from such a bridge); MAWS shows it and when
  // it was reported, and still sets none
  it('names the mode the session reported, with when, its choice still closed', async () => {
    const { bindings, capability } = port({ mode: { mode: 'acceptEdits', at: 1_761_700_000_000, from: 'permission_mode_changed' } }).controls;
    const mode = bindings().mode;
    expect(mode).toMatchObject({ value: 'acceptEdits', reportedAt: 1_761_700_000_000, disabled: LANE_A_WORDS.mode });
    expect(mode.unreported).toBeFalsy();
    expect(await mode.set('plan')).toEqual({ ok: false, error: LANE_A_WORDS.mode });
    expect(capability('mode')).toEqual({ available: false, reason: LANE_A_WORDS.mode });
  });
});

describe('the palette', () => {
  it('lists the bridge’s catalog with why each command it can’t run is closed, and opens only the widgets lane A backs', () => {
    const { controls } = port();
    const { catalog, widgets } = controls.slash(EMPTY_CATALOG, new Set(['model', 'effort', 'compact', 'context', 'mcp', 'btw', 'rename', 'usage', 'rewind']));
    expect(catalog.commands.map((c) => c.name)).toEqual(['rename', 'cost', 'config', 'doctor', 'mcp', 'model', 'compact', 'review']);
    expect([...widgets].sort()).toEqual(['btw', 'compact', 'context', 'effort', 'mcp', 'model']);
    expect(catalog.unavailable?.doctor).toBe('runs only in the terminal');
    expect(catalog.unavailable?.config).toContain('opens a panel in the terminal');
    expect(catalog.unavailable?.rename).toBeUndefined();
    expect(catalog.unavailable?.usage).toBe(LANE_A_WORDS.widget);
    expect(catalog.unavailable?.rewind).toBe(LANE_A_WORDS.rewind);
  });
});

describe('answers', () => {
  const raised = (over: Partial<LaneARaised> = {}): LaneARaised => ({ request: 'req-1', session: 'eng-1', tool: 'Bash', input: { command: 'ls' }, ...over });
  const controls = { ...laneAState(APP).controls };
  const can = (r: LaneARaised, answer: RequestAnswer) => laneAAnswerCapability(r, answer, controls);

  it('offers what lane A carries and closes each variant it can’t, with its reason', () => {
    expect(can(raised(), { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ available: true });
    expect(can(raised(), { kind: 'permission', decision: 'deny', message: 'no' })).toEqual({ available: true });
    expect(can(raised(), { kind: 'permission', decision: 'deny_and_stop' })).toEqual({ available: false, reason: 'Deny-and-interrupt is answered in the terminal' });
    expect(can(raised(), { kind: 'permission', decision: 'allow', scope: 'once', updatedInput: { command: 'ls -a' } })).toEqual({ available: false, reason: 'An edited input is answered in the terminal' });
    const one = raised({ suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'localSettings' }] });
    expect(can(one, { kind: 'permission', decision: 'allow', scope: 'session' })).toEqual({ available: true });
    expect(can(one, { kind: 'permission', decision: 'allow', scope: 'local_settings' })).toEqual({ available: true });
    const two = raised({ suggestions: [{ type: 'addRules' }, { type: 'addRules' }] });
    expect(can(two, { kind: 'permission', decision: 'allow', scope: 'session' })).toMatchObject({ available: false });
    expect(can(raised({ suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }), { kind: 'permission', decision: 'allow', scope: 'session' })).toMatchObject({ available: false });
    const ask = raised({ tool: 'AskUserQuestion' });
    expect(can(ask, { kind: 'question', answers: {} })).toEqual({ available: true }); // a native question declined
    expect(can(raised({ tool: 'ask', async: true }), { kind: 'question', answers: {} })).toEqual({ available: false, reason: 'An async question needs an answer' });
    expect(can(raised({ tool: 'ask', async: true }), { kind: 'permission', decision: 'deny' })).toEqual({ available: false, reason: LANE_A_WORDS.dismiss }); // no decide.dismiss
    const plan = raised({ tool: 'ExitPlanMode' });
    expect(can(plan, { kind: 'plan', outcome: 'implement', feedback: null })).toEqual({ available: true });
    expect(can(plan, { kind: 'plan', outcome: 'clear_and_implement', feedback: null })).toEqual({ available: false, reason: '/clear runs in the terminal' });
    // UX wave U1a §F: a terminal session's plan names no mode, so the card offers no menu there
    expect(can(plan, { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' })).toEqual({ available: false, reason: LANE_A_WORDS.planMode });
    expect(can(raised(), { kind: 'elicitation', action: 'accept' })).toEqual({ available: false, reason: LANE_A_WORDS.elicitation });
  });

  // U1a §G: the dismissal of an asynchronous question, by what the bridge and its uplink declare
  it('opens an asynchronous question’s dismissal by the bridge’s decide.dismiss, and closes it otherwise with why', () => {
    const asked = raised({ tool: 'mcp__plugin_sminos_ask__ask', async: true });
    const dismiss: RequestAnswer = { kind: 'permission', decision: 'deny' };
    expect(laneAAnswerCapability(asked, dismiss, { ...controls, 'decide.dismiss': { available: true } })).toEqual({ available: true });
    expect(laneAAnswerCapability(asked, dismiss, controls)).toEqual({ available: false, reason: 'Dismiss it in the terminal' });
    expect(laneAAnswerCapability(asked, dismiss, { ...controls, 'decide.dismiss': { available: false, reason: 'MAWS controls this session' } })).toEqual({ available: false, reason: 'MAWS controls this session' });
    expect(laneAAnswerCapability(asked, dismiss, { ...controls, 'decide.dismiss': { available: false, reason: 'the mod is too old to dismiss' } })).toEqual({ available: false, reason: 'The mod is too old to dismiss' });
    expect(laneAAnswerCapability(asked, { kind: 'question', answers: {} }, { ...controls, 'decide.dismiss': { available: true } })).toEqual({ available: false, reason: 'An async question needs an answer' });
    expect(laneAAnswerCapability(raised({ tool: 'AskUserQuestion' }), dismiss, controls)).toEqual({ available: true }); // a blocking question's deny
    const there = item(APP, 'async_input', T0, { request: { requestId: 'req-1' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    const both = { ...controls, 'decide.dismiss': { available: true }, 'rpc.dismiss': { available: true } };
    const current = { pending: [{ ...asked, appearance: 'this-one' }], controls: both };
    expect(remotePort(current, {}, ['rl2.terminal-tools']).controls.answerCapability(there, dismiss)).toEqual({ available: true });
    expect(remotePort(current).controls.answerCapability(there, dismiss).available).toBe(false);
    expect(remotePort({ ...current, pending: [asked] }, {}, ['rl2.terminal-tools']).controls.answerCapability(there, dismiss).available).toBe(false);
    for (const given of [controls, { ...controls, 'decide.dismiss': { available: true } }]) {
      const { controls: c } = remotePort({ pending: [asked], controls: given });
      expect(c.answerCapability(there, dismiss)).toEqual({ available: false, reason: 'Dismiss it in the terminal on mini' });
      expect(c.answerCapability(there, { kind: 'question', answers: { 'Which?': 'A' } })).toEqual({ available: true });
    }
  });
});

// P5 O9 M9: a terminal session on another machine, driven over main's remote adapter (`state.link` and `state.acts` are
// a remote state's only).
const LINK: NonNullable<LaneAState['link']> = { state: 'up', refusal: null, carrier: 'direct', member: 'm-a', clientClass: 'native-mac', rights: [], reason: null };
const asking = (requestId: string) => item(APP, 'permission', T0, { request: { requestId: requestId as RequestId, toolUseId: null, taskId: null, agentId: null } });
const ALLOW: RequestAnswer = { kind: 'permission', decision: 'allow', scope: 'once' };
const AT = '2026-10-29T08:00:00.000Z';

// `capabilities`: what the machine's endpoint listed, an endpoint before `rl2.agent-scope` unless a case says otherwise
function remotePort(over: Partial<LaneAState> = {}, given: Parameters<typeof fakeClient>[0] = {}, capabilities: readonly string[] | null = ['rl2.feeds']) {
  const state = laneAState(APP, { link: LINK, acts: [], ...over });
  applyLaneAState(APP, state);
  useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(APP, laneACatalog()) }));
  const fake = fakeClient({ 'laneA.catalog': laneACatalog(), ...given });
  return { fake, controls: laneAControls(state, null, { appSessionId: APP, client: fake.client, remote: { machine: 'mini', capabilities } }) };
}

describe('a session on another machine', () => {
  it('closes the remote gaps in place with their reasons, whatever the bridge offers', () => {
    const { controls } = remotePort();
    expect(controls.capability('subagent-rows')).toEqual({ available: false, reason: LANE_A_WORDS.remoteSubagentRows('mini') });
    expect(controls.capability('stop-task')).toEqual({ available: false, reason: LANE_A_WORDS.remoteStopTask });
    expect(controls.capability('take-over')).toEqual({ available: false, reason: LANE_A_WORDS.remoteTakeOver });
    expect(controls.capability('reopen')).toEqual({ available: false, reason: LANE_A_WORDS.remoteReopen }); // the remote gap before the local words
    expect(controls.capability('media')).toEqual({ available: false, reason: expect.stringMatching(/update MAWS on mini/i) });
    for (const key of ['send', 'command', 'model', 'btw', 'compact', 'stop-agent', 'tell', 'mcp.enable', 'answer'] as const) expect(controls.capability(key), key).toEqual({ available: true });
    expect(controls.capability('mode')).toEqual({ available: false, reason: LANE_A_WORDS.mode });
  });

  it('closes every control, answers included, with the link’s reason while this device can’t act', () => {
    const { controls } = remotePort({ link: { ...LINK, state: 'down', carrier: null, reason: 'mini isn’t reachable' } });
    for (const key of ['send', 'interrupt', 'command', 'model', 'btw', 'compact', 'answer'] as const) expect(controls.capability(key), key).toEqual({ available: false, reason: 'Mini isn’t reachable' });
    expect(controls.answerCapability(asking('toolu_1'), ALLOW)).toEqual({ available: false, reason: 'Mini isn’t reachable' });
    expect(controls.capability('subagent-rows')).toEqual({ available: false, reason: LANE_A_WORDS.remoteSubagentRows('mini') }); // a gap keeps its own words
  });

  // 2026-11-06 (the remote lane A drill-in): a subagent's own rows cross from a machine whose endpoint lists
  // `rl2.agent-scope`; one that lists its capabilities without it keeps the gap, naming the machine to update. While its
  // list isn't known (no channel up), the drill-in reads on: the link's own state says why nothing comes.
  it('lifts the subagent-rows gap where the machine’s endpoint lists rl2.agent-scope, and while its list isn’t known', () => {
    expect(remotePort({}, {}, ['rl2.feeds', 'rl2.agent-scope']).controls.capability('subagent-rows')).toEqual({ available: true });
    expect(remotePort({}, {}, null).controls.capability('subagent-rows')).toEqual({ available: true });
    expect(remotePort({}, {}, []).controls.capability('subagent-rows')).toEqual({ available: false, reason: 'mini can’t send a subagent’s own transcript to this Mac yet; update MAWS on mini' });
    expect(remotePort({ link: { ...LINK, state: 'down', carrier: null, reason: 'mini isn’t reachable' } }, {}, ['rl2.agent-scope']).controls.capability('subagent-rows')).toEqual({ available: true });
  });

  // RW10 G2: that sminos would stop whichever turn runs by then
  it('closes Stop before it is pressed where the session’s sminos can’t be told which turn', () => {
    const { controls } = remotePort({ turn: { running: true, unknown: false, id: 't-1' } });
    expect(controls.capability('interrupt')).toEqual({ available: false, reason: 'Update sminos on mini to stop a turn from here' });
    expect(port({ turn: { running: true, unknown: false } }).controls.capability('interrupt'), 'this Mac’s own is told at once').toEqual({ available: true });
  });

  it('shows a control’s act on its way by its progress, and opens the control again at its outcome', () => {
    const acts: LaneAState['acts'] = [
      { id: 'op-1', control: 'interrupt', progress: 'accepted', at: AT },
      { id: 'op-2', control: 'command', target: 'mcp', progress: 'sent', at: AT },
      { id: 'op-3', control: 'decide', target: 'toolu_1', progress: 'waiting', at: AT },
    ];
    const pending = remotePort({ turn: { running: true, unknown: false }, acts }).controls;
    expect(pending.capability('interrupt')).toEqual({ available: false, reason: 'Sent to mini, waiting for its answer' });
    expect(pending.capability('mcp.enable')).toEqual({ available: false, reason: 'Sent to mini' });
    expect(pending.capability('send')).toEqual({ available: true }); // another control is not held by it
    expect(pending.answerCapability(asking('toolu_1'), ALLOW)).toEqual({ available: false, reason: 'Waiting to reach mini' });
    expect(pending.answerCapability(asking('toolu_2'), ALLOW)).toEqual({ available: true });
    const done = remotePort({ turn: { running: true, unknown: false }, acts: [], controls: { ...laneAState(APP).controls, 'interrupt.turn': { available: true } } }).controls;
    expect(done.capability('interrupt')).toEqual({ available: true });
    expect(done.capability('mcp.enable')).toEqual({ available: true });
  });
});
