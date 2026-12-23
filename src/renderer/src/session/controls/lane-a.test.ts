// Lane A behind the controls port (P5 O9 M5, Interfaces §C and §D): a terminal session driven through its sminos bridge.
// Each control's capability is drawn from the session's capability list, never from its lane; each method reaches its
// `laneA.*` command with the inputs Interfaces §A gives and maps the answer into the port's (lane B's) types.
import type { Catalog } from 'desk-hub/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import type { LaneARaised, LaneAState } from '@shared/ipc/schema/lane-a';
import { item, record, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { EMPTY_CATALOG } from '../../stores/catalog';
import { applyLaneAState, connectLaneA, laneAModelsOf, readMachineModels, resetLaneAStore, useLaneA } from '../../stores/lane-a';
import { laneACatalog, laneAState } from '../../lane-a/test-support/lane-a-state';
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

  it('names why each gap is closed, none hidden', () => {
    const { controls } = port();
    expect(controls.capability('mode')).toEqual({ available: false, reason: LANE_A_WORDS.mode });
    expect(controls.capability('queue')).toEqual({ available: false, reason: LANE_A_WORDS.queue });
    expect(controls.capability('rewind')).toEqual({ available: false, reason: LANE_A_WORDS.rewind });
    expect(controls.capability('decide.interrupt')).toEqual({ available: false, reason: 'Deny-and-interrupt is answered in the terminal' });
    expect(controls.capability('forget')).toEqual({ available: false, reason: 'Forget runs in the terminal' });
    expect(controls.capability('rewind-files')).toEqual({ available: false, reason: 'File rollback runs in the terminal' });
    expect(controls.capability('elicitation.answer')).toEqual({ available: false, reason: LANE_A_WORDS.elicitation });
    expect(controls.capability('mcp.disable')).toEqual({ available: false, reason: 'The route table drops /mcp disable on this engine' });
    expect(controls.capability('reopen')).toMatchObject({ available: false });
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

  it('keeps a refusal’s reason, and hands a send whose fate is not known yet to the strip', async () => {
    const refused = port({}, { 'laneA.send': { key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' } });
    expect(await refused.controls.send('x', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: 'too many messages waiting for this session' });
    const key = { writer: 'maws/m', seq: 3 };
    const later = port({}, { 'laneA.send': { key, state: 'submitted' } });
    expect(await later.controls.send('slow words', { origin: 'composer' })).toEqual({ disposition: 'unconfirmed', started: false, pendingKey: key }); // UX wave U5a: the strip's key
    expect(useLaneA.getState().pendingSends.get(APP)).toEqual([{ key, text: 'slow words', state: 'sending', reason: null }]);
  });

  // UX wave U5a (decision 8): the pending send is named by its key; with none the bridge made no pending send to name
  it('an unconfirmed answer naming no key holds nothing and carries no key', async () => {
    const { controls } = port({}, { 'laneA.send': { key: null, state: 'submitted' } });
    expect(await controls.send('lost words', { origin: 'comment' })).toEqual({ disposition: 'unconfirmed', started: false });
    expect(useLaneA.getState().pendingSends.get(APP)).toBeUndefined();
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

  // UX wave U4a (l3-input-08): Enter sends a draft of any line count, and a terminal session's send is the same call
  it('delivers a draft of several lines as one laneA.send, as one line goes', async () => {
    const { fake, controls } = port({}, { 'laneA.send': { key: { writer: 'maws/m', seq: 4 }, state: 'entered', uuid: 'row-4' } });
    expect(await controls.send('one\ntwo\nthree', { origin: 'composer' })).toMatchObject({ disposition: 'sent' });
    expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: APP, text: 'one\ntwo\nthree' }]);
  });

  // UX wave U4a (l3-input-03; Interfaces D): MAWS keeps no queue for a terminal session, so ⌘Enter during its turn is
  // refused with the sentence and nothing goes; with no turn running it sends as Enter does
  it('refuses a prompt kept for after the turn while a turn runs, sending nothing; idle, it sends', async () => {
    const busy = port({ turn: { running: true, unknown: false } }, { 'laneA.send': { key: { writer: 'maws/m', seq: 5 }, state: 'entered', uuid: 'row-5' } });
    const precheck = () => true;
    expect(await busy.controls.send('later', { origin: 'composer', when: 'after', precheck })).toEqual({ disposition: 'refused', started: false, reason: TERMINAL_KEEPS_NO_QUEUE });
    expect(await busy.controls.send([{ type: 'text', text: 'later' }], { origin: 'composer', when: 'after' })).toEqual({ disposition: 'refused', started: false, reason: TERMINAL_KEEPS_NO_QUEUE });
    expect(busy.fake.calls.filter((c) => ['invoke laneA.send', 'invoke laneA.media', 'invoke laneA.command'].includes(c))).toEqual([]);
    expect(TERMINAL_KEEPS_NO_QUEUE).toBe('A terminal session takes a message at its next step; MAWS cannot hold one for after the turn');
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
    expect(await unknown.controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: LANE_A_WORDS.unknownMedia });
    expect([...refused.fake.invoked('laneA.send'), ...unknown.fake.invoked('laneA.send')]).toEqual([]);
  });

  it('says the files went when the words then are refused', async () => {
    const { controls } = port({}, { 'laneA.media': done, 'laneA.send': { key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' } });
    expect(await controls.send([image('iVBO'), { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: LANE_A_WORDS.wordsAfterFiles('too many messages waiting for this session') });
  });

  it('refuses a block that is neither words nor a base64 image or PDF, sending nothing', async () => {
    const { fake, controls } = port({}, { 'laneA.media': done });
    expect(await controls.send([{ type: 'image', source: { type: 'url', url: 'https://x' } }, { type: 'text', text: 'look' }] as never, { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: LANE_A_WORDS.otherContent });
    expect([...fake.invoked('laneA.media'), ...fake.invoked('laneA.send')]).toEqual([]);
  });
});

describe('the other controls', () => {
  it('interrupts for Stop and Esc alike, the queue flags ignored', async () => {
    const { fake, controls } = port({ turn: { running: true, unknown: false } }, { 'laneA.interrupt': { state: 'done', result: {} } });
    expect(await controls.interrupt({ cancelEngineQueued: false, holdEngineQueued: true })).toEqual({ ok: true, value: { stillQueued: [], cancelled: [] } });
    expect(await controls.interrupt({ cancelEngineQueued: false })).toMatchObject({ ok: true });
    expect(fake.invoked('laneA.interrupt')).toEqual([{ appSessionId: APP }, { appSessionId: APP }]);
  });

  it('maps a refusal and an unknown outcome into the port’s error shape, never a new code', async () => {
    const refused = port({}, { 'laneA.interrupt': { state: 'refused', code: 'no-bridge', message: 'gone' } });
    expect(await refused.controls.interrupt({ cancelEngineQueued: false })).toEqual({ ok: false, error: { code: 'internal', message: 'gone', issues: { refusal: 'no-bridge' } } });
    const unknown = port({}, { 'laneA.btw': { state: 'unknown', why: 'timeout' } });
    expect(await unknown.controls.btw('why?')).toMatchObject({ ok: false, error: { code: 'internal', issues: { unknown: 'timeout' } } });
  });

  it('asks a side question as an op, a retry asking again', async () => {
    const { fake, controls } = port({}, { 'laneA.btw': { state: 'done', result: { started: true, id: 'cmd-9' } } });
    expect(await controls.btw('why?', { retryOf: 'cmd-1' })).toEqual({ ok: true, value: { opId: 'cmd-9' } });
    expect(fake.invoked('laneA.btw')).toEqual([{ appSessionId: APP, prompt: 'why?' }]);
  });

  it('compacts, runs a command, stops and tells a subagent and stops a background task', async () => {
    const done = { state: 'done', result: {} };
    const { fake, controls } = port({}, { 'laneA.compact': done, 'laneA.command': done, 'laneA.stopAgent': done, 'laneA.tell': done, 'laneA.stopTask': done });
    await controls.compact('keep the file list');
    await controls.compact();
    await controls.command('mcp', 'enable github');
    await controls.stopAgent('agent-1');
    await controls.tell('agent-1', 'wrap up');
    await controls.stopTask('task-7');
    expect(fake.invoked('laneA.compact')).toEqual([{ appSessionId: APP, instructions: 'keep the file list' }, { appSessionId: APP }]);
    expect(fake.invoked('laneA.command')).toEqual([{ appSessionId: APP, name: 'mcp', args: 'enable github' }]);
    expect(fake.invoked('laneA.stopAgent')).toEqual([{ appSessionId: APP, agentId: 'agent-1' }]);
    expect(fake.invoked('laneA.tell')).toEqual([{ appSessionId: APP, agentId: 'agent-1', text: 'wrap up' }]);
    expect(fake.invoked('laneA.stopTask')).toEqual([{ appSessionId: APP, taskId: 'task-7' }]);
  });

  it('has no MAWS queue, and reports its turn as the bridge does', () => {
    expect(port().controls.queue()).toBeNull();
    expect(port({ turn: { running: true, unknown: false } }).controls.turn()).toEqual({ running: true });
  });
});

describe('the chips', () => {
  it('names the override, else the session’s model, with its version, and lists what the terminal’s aliases run', () => {
    const { controls } = port({ override: { model: 'haiku', effort: 'low' } });
    const model = controls.bindings().model;
    expect(model.label).toBe('Haiku 4.5 Low');
    expect(model.value).toEqual({ model: 'haiku', effort: 'low' });
    expect(model.options.map((o) => [o.value, o.displayName])).toEqual([['opus', 'Opus 4.5'], ['sonnet', 'Sonnet 4.5'], ['haiku', 'Haiku 4.5']]);
    // UX wave U4a (decision 19): no status, so no Fast; the tooltip keeps the alias
    expect(port().controls.bindings().model.name).toMatchObject({ name: 'Opus 4.5', fast: false, display: 'Opus 4.5', alias: 'opus' });
  });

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

  it('chooses an alias the terminal does not map by the id the list gives it', () => {
    expect(modelRows(catalogOf({ sonnet: null, opus: null, haiku: null }), MACHINE).slice(0, 4).map((r) => r.value)).toEqual(['claude-opus-5-6[1m]', 'claude-fable-5-2[1m]', 'claude-sonnet-5-6', 'claude-haiku-5-5']);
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

  // U1a §G: the dismissal of an asynchronous question, by what the bridge declares, and never on another machine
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
    for (const given of [controls, { ...controls, 'decide.dismiss': { available: true } }]) {
      const { controls: c } = remotePort({ pending: [asked], controls: given });
      expect(c.answerCapability(there, dismiss)).toEqual({ available: false, reason: 'Dismiss it in the terminal on mini' });
      expect(c.answerCapability(there, { kind: 'question', answers: { 'Which?': 'A' } })).toEqual({ available: true });
    }
  });

  it('answers through laneA.answer with the item’s request', async () => {
    const { fake, controls: c } = port({ pending: [raised()] }, { 'laneA.answer': { outcome: 'delivered' } });
    const asked = item(APP, 'permission', T0, { request: { requestId: 'req-1' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    expect(await c.answer(asked, { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(fake.invoked('laneA.answer')).toEqual([{ appSessionId: APP, request: 'req-1', answer: { kind: 'permission', decision: 'allow', scope: 'once' } }]);
  });

  // P5 O9 M6: the race (Q3)
  it('closes every answer past a background request’s window, and when the bridge said the terminal answers it', async () => {
    const asked = item(APP, 'permission', T0, { request: { requestId: 'req-1' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    const later = new Date(Date.now() + 60_000).toISOString();
    const open = port({ pending: [raised({ agentId: 'a1', deadline: later })] }).controls;
    expect(open.answerCapability(asked, { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ available: true });
    const closedNow = port({ pending: [raised({ agentId: 'a1', deadline: new Date(Date.now() + 100).toISOString() })] }).controls;
    expect(closedNow.answerCapability(asked, { kind: 'permission', decision: 'deny' })).toEqual({ available: false, reason: 'Answer this in the terminal' });
    const { controls: told } = port({ pending: [raised()] }, { 'laneA.answer': { outcome: 'not_pending', settled: null, terminalOnly: true, message: 'the terminal answers it' } });
    expect(await told.answer(asked, { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ ok: true, value: { outcome: 'not_pending' } });
    expect(told.answerCapability(asked, { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ available: false, reason: 'Answer this in the terminal' });
  });

  it('keeps the settlement a late answer was told, so the card says who won', async () => {
    const asked = item(APP, 'permission', T0, { request: { requestId: 'req-1' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    const { controls: c } = port({ pending: [raised()] }, { 'laneA.answer': { outcome: 'not_pending', settled: { winner: 'terminal', outcome: 'allow', by: 'terminal' }, message: 'already answered' } });
    expect(await c.answer(asked, { kind: 'permission', decision: 'allow', scope: 'once' })).toEqual({ ok: true, value: { outcome: 'not_pending' } });
    expect(useLaneA.getState().told.get(APP)?.get('req-1')).toEqual({ winner: 'terminal', outcome: 'allow', by: 'terminal' });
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
    expect(controls.capability('media')).toEqual({ available: false, reason: LANE_A_WORDS.remoteMedia });
    for (const key of ['send', 'command', 'model', 'btw', 'compact', 'stop-agent', 'tell', 'mcp.enable', 'answer'] as const) expect(controls.capability(key), key).toEqual({ available: true });
    expect(controls.capability('mode')).toEqual({ available: false, reason: LANE_A_WORDS.mode });
  });

  it('keeps a remote gap’s words once the machine’s process has ended, where a local session’s are its own', () => {
    const { controls } = remotePort({ bridge: 'none', link: { ...LINK, reason: 'The session ended on mini' } });
    expect(controls.capability('reopen')).toEqual({ available: false, reason: LANE_A_WORDS.remoteReopen });
    expect(controls.capability('take-over')).toEqual({ available: false, reason: LANE_A_WORDS.remoteTakeOver });
    expect(port().controls.capability('reopen')).toEqual({ available: false, reason: LANE_A_WORDS.reopen });
  });

  it('names the machine in a route’s reason, where a local session’s says this Mac', () => {
    const named = laneACatalog({ commands: [{ name: 'doctor', description: 'Diagnose', source: 'builtin', route: { class: 'local', enabled: false, reason: 'runs only in the terminal on <machine>', measured: 'M' } }] });
    const reasonOf = (controls: ReturnType<typeof port>['controls']) => {
      useLaneA.setState((s) => ({ catalogs: new Map(s.catalogs).set(APP, named) }));
      return controls.slash(EMPTY_CATALOG, new Set()).catalog.unavailable?.doctor;
    };
    expect(reasonOf(remotePort().controls)).toBe('runs only in the terminal on mini');
    expect(reasonOf(port().controls)).toBe('runs only in the terminal on this Mac');
  });

  it('reads its turn from the state main folds from the plane', () => {
    expect(remotePort().controls.turn()).toEqual({ running: false });
    expect(remotePort({ turn: { running: true, unknown: false } }).controls.turn()).toEqual({ running: true });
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

  it('shows a control’s act on its way by its progress, and opens the control again at its outcome', () => {
    const acts: LaneAState['acts'] = [
      { id: 'op-1', control: 'interrupt', progress: 'accepted', at: AT },
      { id: 'op-2', control: 'command', target: 'mcp', progress: 'sent', at: AT },
      { id: 'op-3', control: 'decide', target: 'toolu_1', progress: 'waiting', at: AT },
    ];
    const pending = remotePort({ turn: { running: true, unknown: false }, acts }).controls;
    expect(pending.capability('interrupt')).toEqual({ available: false, reason: 'mini has it' });
    expect(pending.capability('mcp.enable')).toEqual({ available: false, reason: 'Sent to mini' });
    expect(pending.capability('send')).toEqual({ available: true }); // another control is not held by it
    expect(pending.answerCapability(asking('toolu_1'), ALLOW)).toEqual({ available: false, reason: 'Waiting to reach mini' });
    expect(pending.answerCapability(asking('toolu_2'), ALLOW)).toEqual({ available: true });
    const done = remotePort({ turn: { running: true, unknown: false }, acts: [] }).controls;
    expect(done.capability('interrupt')).toEqual({ available: true });
    expect(done.capability('mcp.enable')).toEqual({ available: true });
  });
});

// The architect's ask (M9's renderer half, "Grade refusal"): a member who only views a session is refused `grade` by the
// session's machine. The act leaves `acts` at its outcome, so the control is usable again, the refusal's words are what
// its caller shows, and a send keeps its text with them.
describe('a grade refusal on another machine', () => {
  const WORDS = 'you can’t do that on this session';
  const running = { turn: { running: true, unknown: false } };

  it('a control: shown pending while its act is out, then usable again, the refusal’s words in its answer', async () => {
    expect(remotePort({ ...running, acts: [{ id: 'op-1', control: 'interrupt', progress: 'accepted', at: AT }] }).controls.capability('interrupt')).toEqual({ available: false, reason: 'mini has it' });
    const after = remotePort(running, { 'laneA.interrupt': { state: 'refused', code: 'grade', message: WORDS } });
    expect(await after.controls.interrupt({ cancelEngineQueued: false, holdEngineQueued: true })).toEqual({ ok: false, error: expect.objectContaining({ message: WORDS, issues: { refusal: 'grade' } }) });
    expect(after.controls.capability('interrupt')).toEqual({ available: true });
    const command = remotePort(running, { 'laneA.command': { state: 'refused', code: 'grade', message: WORDS } });
    expect(await command.controls.command('rename', 'x')).toEqual({ state: 'refused', code: 'grade', message: WORDS });
    expect(command.controls.capability('command')).toEqual({ available: true });
  });

  it('a send: refused with the words and its text kept by the composer; one whose fate came later kept by the strip with them', async () => {
    const { controls } = remotePort({}, { 'laneA.send': { key: { writer: 'remote/m', seq: 1 }, state: 'refused', reason: WORDS, code: 'grade' } });
    expect(await controls.send('hello', { origin: 'composer' })).toEqual({ disposition: 'refused', started: false, reason: WORDS });
    const key = { writer: 'remote/m', seq: 2 };
    const slow = remotePort({}, { 'laneA.send': { key, state: 'submitted' } });
    expect(await slow.controls.send('slow words', { origin: 'composer' })).toEqual({ disposition: 'unconfirmed', started: false, pendingKey: key });
    applyLaneAState(APP, laneAState(APP, { link: LINK, acts: [], deliveries: [{ key, at: AT, state: 'refused', reason: WORDS }] }));
    expect(useLaneA.getState().pendingSends.get(APP)).toEqual([{ key, text: 'slow words', state: 'refused', reason: WORDS }]);
  });
});
