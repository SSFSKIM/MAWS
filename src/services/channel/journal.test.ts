// P5 O8 M7b (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O): the spine's journal of
// to-human entries per org project. Lane B's come from the owner channel's event batches through the one extraction
// (`@shared/owner/to-human-items`) and its answered questions from the owner channel's state; lane A's are handed in
// (`record`). Each is recorded once (`UNIQUE(src)`), kept to the newest 2,000 per project and 30 days, and placed in its
// project by sminos's id through the org-project join. A real index in a temporary directory; the engine host's events and
// the services bus are stand-ins.
import { ASYNC_RESULT } from '@shared/sheet/form';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId, SessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { sheetSrc, type HostEntry, type NewHostEntry } from '@shared/ipc/schema/channel';
import type { ProjectOrg } from '@shared/ipc/schema/session';
import type { OrgKey } from '@shared/machine/org-key';
import { answerText } from '@shared/owner/answer';
import { markIdOf } from '@shared/owner/marks';
import type { OwnerChannelState, OwnerMark } from '@shared/owner/state';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { validateEventPayload } from '@shared/ipc/validate';
import type { JournalRow } from '@shared/wire/journal';
import { loadJournal, loadUxwaveJournal } from '../../../test/support/fixtures';
import { joinQuestionText } from '../../../test/support/plugin-join-frames'; // board ticket 1120
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Normalizer } from '../../engine-host/normalizer';
import { Index } from '../index/index';
import type { SheetListener } from '../sheet/service';
import { CHANNEL_BOUNDS, CUT_MARKER } from './journal';
import { startChannel, type ProjectChannel } from './register';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-11-06T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const PLUGIN = 'mcp__to-human__message';

type Listener = (payload: unknown) => void;

function harness() {
  const dir = tempDir('maws-channel-');
  const index = new Index(join(dir.path, 'index.sqlite'));
  const host = new Map<string, Set<Listener>>();
  const taps = new Map<string, Set<Listener>>();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const emitted: EventPayload<'channel.changed'>[] = [];
  const logs: string[] = [];
  let clock = NOW;
  const on = (table: Map<string, Set<Listener>>) => (name: string, listener: Listener) => {
    const set = table.get(name) ?? new Set();
    table.set(name, set.add(listener));
    return () => void set.delete(listener);
  };
  // The owner channel's batch listener, registered before the project channel's as the spine composes them
  // (src/services/spine-root.ts): it reads each batch first and may state an answer delivered before lane B reads it.
  const ownerReads: ((appSessionId: AppSessionId, events: SessionEvent[]) => void)[] = [];
  on(host)('session.eventBatch', (payload) => {
    const { appSessionId, events } = payload as { appSessionId: AppSessionId; events: SessionEvent[] };
    for (const read of ownerReads) read(appSessionId, events);
  });
  // The question sheet's service (C5, §Z): a record per engine session, read on demand, and its changes announced. `models`
  // is what it answers for an address: under the session that keeps a record stored under another (C8), that record.
  const models = new Map<string, SheetModel>();
  const sheetListeners = new Set<SheetListener>();
  let sheetReads = 0;
  const sheet = {
    resolve: (session: string) => {
      const model = models.get(session);
      return model === undefined ? null : { storage: model.session };
    },
    read: async (session: string) => {
      sheetReads += 1;
      return models.get(session) ?? null;
    },
    onChange: (listener: SheetListener) => {
      sheetListeners.add(listener);
      return () => void sheetListeners.delete(listener);
    },
  };
  const channel: ProjectChannel = startChannel({
    index,
    sheet,
    onEvent: on(host) as never,
    onEmitted: on(taps) as never,
    register: ((name: string, handler: (input: unknown) => unknown) => void handlers.set(name, handler)) as never,
    emit: ((name: EventName, payload: EventPayload<'channel.changed'>) => {
      expect(name).toBe('channel.changed');
      expect(validateEventPayload(name, payload).ok, 'the event validates').toBe(true);
      emitted.push(payload);
      return true;
    }) as never,
    now: () => clock,
    log: (line) => void logs.push(line),
  });
  // a session in a checkout whose org project is not derived yet; `derive` gives it sminos's `smnsId` (null: a project no
  // org id joins), as the start's refresh does once git answers
  const pendingSession = (engine = `00000000-0000-4000-8000-${Math.floor(Math.random() * 1e12).toString().padStart(12, '0')}`) => {
    const directory = join(dir.path, `checkout-${Math.random().toString(36).slice(2)}`);
    mkdirSync(directory);
    const record = index.sessions.upsertFromSummary(summary({ directory, sessionId: engine as SessionId })).record;
    const derive = (smnsId: string | null) => {
      const org: ProjectOrg = smnsId === null ? { key: `folder:m:${record.projectId}` as OrgKey, name: 'x', source: 'folder', smnsId: null } : { key: `smns:${smnsId}` as OrgKey, name: 'x', source: 'smns', smnsId };
      index.projects.setOrg(record.projectId as ProjectId, org);
    };
    return { appSessionId: record.appId, engineSessionId: engine as SessionId, derive };
  };
  // a session in a checkout whose org project is sminos's `smnsId` (null: a project no org id joins)
  const session = (smnsId: string | null, engine?: string) => {
    const { derive, ...ids } = pendingSession(engine);
    derive(smnsId);
    return ids;
  };
  const batch = (appSessionId: AppSessionId, events: SessionEvent[]) => {
    for (const listener of host.get('session.eventBatch') ?? []) listener({ appSessionId, events });
  };
  const ownerState = (state: OwnerChannelState) => {
    for (const listener of taps.get('ownerChannel.changed') ?? []) listener({ appSessionId: state.appSessionId, state });
  };
  const history = (input: { project: string; before?: string; limit?: number }) => handlers.get('channel.history')!(input) as { entries: HostEntry[]; more: boolean };
  // the record of an engine session changed, as the sheet's service announces it (`appSessionId`: the index's join)
  const sheetChanged = (session: SessionId, appSessionId: AppSessionId | null, model: SheetModel | null) => {
    if (model === null) models.delete(session);
    else models.set(session, model);
    const summary = model === null ? null : ({ session, appSessionId, title: null, live: null, seq: model.seq, open: 0, queued: 0, pending: model.pending.length, hidden: 0, oldestAskedAt: null, unreadable: false } as SheetSummary);
    for (const listener of sheetListeners) listener(summary, session, null);
  };
  return {
    index, channel, emitted, logs, session, pendingSession, batch, ownerState, history, handlers, ownerReads, models, sheetChanged,
    sheetReads: () => sheetReads,
    rows: () => {
      const raw = new DatabaseSync(join(dir.path, 'index.sqlite'), { readOnly: true });
      try {
        return Number((raw.prepare('SELECT COUNT(*) AS n FROM channel_entries').get() as { n: number }).n);
      } finally {
        raw.close();
      }
    },
    tick: (ms: number) => void (clock += ms),
    dispose: () => {
      channel.stop();
      index.close();
      dir.dispose();
    },
  };
}

let seq = 0;
const ev = (engine: SessionId, at: string, body: Record<string, unknown>) =>
  ({ id: `ev-${++seq}`, sessionId: engine, at, seq, agentId: null, parentToolUseId: null, ...body }) as unknown as SessionEvent;
const block = (engine: SessionId, at: string, messageUuid: string, text: string, over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'assistant.block.complete', messageUuid, apiMessageId: `api-${messageUuid}`, blockIndex: 0, block: { type: 'text', text }, model: 'm', supersedes: [], aborted: false, userMessageUuids: [], ...over });
const toolUse = (engine: SessionId, at: string, toolUseId: string, toolName: string, input: unknown, over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'tool.use', toolUseId, toolName, input, apiMessageId: 'api-t', messageUuid: `mu-${toolUseId}`, ...over });
const toolResult = (engine: SessionId, at: string, toolUseId: string, isError = false, over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'tool.result', toolUseId, content: [{ type: 'text', text: isError ? 'refused' : 'sent' }], isError, structured: null, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: `res-${toolUseId}`, ...over });
const turnEnded = (engine: SessionId, at: string) =>
  ev(engine, at, { kind: 'turn.ended', result: 'success', isError: false, terminalReason: null, resultText: null, durationMs: 1, numTurns: 1, costUsd: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }, permissionDenials: [], errors: [], userMessageUuids: [] });

const askOpened = (engine: SessionId, at: string, askId: string, questions: unknown[], over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'maws.ask.opened', askId, toolUseId: askId, requestId: `req-${askId}`, blocking: true, title: 'Before I build', context: null, questions, ...over });
const askAnswered = (engine: SessionId, at: string, askId: string, answers: unknown[], over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'maws.ask.answered', askId, toolUseId: askId, answers, delivery: 'result', ...over });

// board ticket 421 (D13): the engine's own question tool, raised and answered through MAWS's question path
const questionRequested = (engine: SessionId, at: string, requestId: string, questions: unknown[], over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'question.requested', requestId, toolUseId: `toolu-${requestId}`, questions, ...over });
const questionAnswered = (engine: SessionId, at: string, requestId: string, answers: Record<string, string>, over: Record<string, unknown> = {}) =>
  ev(engine, at, { kind: 'question.answered', requestId, toolUseId: `toolu-${requestId}`, answers, ...over });

const laneA = (over: Partial<NewHostEntry> = {}): NewHostEntry => ({
  project: 'proj-a', appSessionId: null, engineSessionId: '11111111-1111-4111-8111-111111111111' as SessionId, lane: 'A', kind: 'message', text: 'From the terminal.',
  at: iso(NOW - 60_000), src: 'proj-a/mini/s1/7', ...over,
});

// The question sheet (C5, §Z): a call of the sminos tool in the sheet's form, its result's first line the grammar's
// sentences, and a record's pending outcomes and closed questions as the model gives them.
const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
const sheetEntry = (question: string, labels: string[] = [], over: Record<string, unknown> = {}) => ({ question, header: 'Pick', options: labels.map((label) => ({ label, description: `about ${label}` })), multiSelect: false, ...over });
const sheetCall = (engine: SessionId, at: string, toolUseId: string, ask: unknown[], over: Record<string, unknown> = {}) => toolUse(engine, at, toolUseId, SHEET_TOOL, { ask }, over);
const sheetResult = (engine: SessionId, at: string, toolUseId: string, text: string, over: Record<string, unknown> = {}) => toolResult(engine, at, toolUseId, false, { content: [{ type: 'text', text }], ...over });
const sheetModel = (session: SessionId, over: Partial<SheetModel> = {}): SheetModel => ({ v: 1, session, seq: 3, open: [], hidden: [], sent: [], pending: [], closed: {}, ...over });
type Pending = SheetModel['pending'][number];
const snapshot = (question: string) => ({ multiSelect: false, askedAt: iso(NOW - 120_000), asker: 'main', question, options: ['Postgres', 'SQLite'] });
const pendingAnswer = (id: string, picks: string[], text: string, acceptedAt: string): Pending =>
  ({ key: `k-${id}`, id, revision: 1, by: 'maws', at: acceptedAt, acceptedAt, recipient: 'main', taken: false, acrossStop: false, question: snapshot(id), kind: 'answer', images: [], picks, text, places: [] }) as unknown as Pending;
const pendingDismissal = (id: string, acceptedAt: string): Pending =>
  ({ key: `k-${id}`, id, revision: 1, by: 'cli', at: acceptedAt, acceptedAt, recipient: 'main', taken: false, acrossStop: false, question: snapshot(id), kind: 'dismiss' }) as unknown as Pending;
const closed = (how: 'answered' | 'dismissed' | 'withdrawn', at: string, receipt?: string): SheetModel['closed'][string] =>
  ({ at, revision: 1, asker: 'main', how, ...(how === 'answered' ? { receipt, places: [1] } : {}) }) as SheetModel['closed'][string];
/** What the read the lane makes of a record settles to: its promise, and the record it then hands the journal. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('the project channel journal', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => {
    h = harness();
  });
  afterEach(() => h.dispose());

  describe('lane B, from the owner channel’s event batches', () => {
    it('records a sent message-tool call once, in its session’s org project, at the call’s time, across a replay of its batches', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const use = toolUse(e, iso(NOW - 5_000), 'toolu_m1', PLUGIN, { text: 'Stage 1 is done: **37** labels missing.', final: false });
      const result = toolResult(e, iso(NOW - 4_000), 'toolu_m1');
      h.batch(appSessionId, [use]);
      expect(h.emitted, 'nothing before the result says it was sent').toEqual([]);
      h.batch(appSessionId, [result]);
      h.batch(appSessionId, [use]); // a resync burst replays both batches
      h.batch(appSessionId, [result]);
      const { entries, more } = h.history({ project: 'proj-1' });
      expect(more).toBe(false);
      expect(entries).toEqual([
        { id: expect.any(String), project: 'proj-1', appSessionId, engineSessionId: e, lane: 'B', kind: 'message', text: 'Stage 1 is done: **37** labels missing.', at: iso(NOW - 5_000), src: `proj-1/lane-b/${appSessionId}/call/toolu_m1` },
      ]);
      expect(h.emitted).toEqual([{ project: 'proj-1', entry: entries[0] }]);
    });

    it('records MAWS’s former message tool alike, and no refused call, call without words, call whose result never came, subagent’s call or other tool', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const at = iso(NOW - 9_000);
      h.batch(appSessionId, [
        toolUse(e, at, 'toolu_old', 'mcp__maws__message', { text: 'Recorded session.' }), toolResult(e, at, 'toolu_old'),
        toolUse(e, at, 'toolu_refused', PLUGIN, { text: 'Denied.' }), toolResult(e, at, 'toolu_refused', true),
        toolUse(e, at, 'toolu_blank', PLUGIN, { text: '  ' }), toolResult(e, at, 'toolu_blank'),
        toolUse(e, at, 'toolu_child', PLUGIN, { text: 'From a subagent.' }, { parentToolUseId: 'toolu_agent' }), toolResult(e, at, 'toolu_child', false, { parentToolUseId: 'toolu_agent' }),
        toolUse(e, at, 'toolu_bash', 'Bash', { text: 'ls' }), toolResult(e, at, 'toolu_bash'),
        toolUse(e, at, 'toolu_cut', PLUGIN, { text: 'Never answered.' }), turnEnded(e, at), // its result never comes
      ]);
      expect(h.history({ project: 'proj-1' }).entries.map((entry) => entry.text)).toEqual(['Recorded session.']);
    });

    it('records each message span of a finished text, once across a replay, and no essential, insight, plain word or API-error message', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const text = 'Working.\n<message>The build is green.</message>\n<essential>Read me.</essential>\n<insight>Why.</insight>\n<message>Second one.</message>';
      const batch = [block(e, iso(NOW - 3_000), 'mu-1', text), block(e, iso(NOW - 2_000), 'mu-2', '<message>An API error.</message>', { isApiErrorMessage: true })];
      h.batch(appSessionId, batch);
      h.batch(appSessionId, batch);
      const { entries } = h.history({ project: 'proj-1' });
      expect(entries.map(({ kind, text: words, src }) => ({ kind, text: words, src }))).toEqual([
        { kind: 'message', text: 'Second one.', src: `proj-1/lane-b/${appSessionId}/text/mu-1/0/m1` },
        { kind: 'message', text: 'The build is green.', src: `proj-1/lane-b/${appSessionId}/text/mu-1/0/m0` },
      ]);
      expect(h.emitted).toHaveLength(2);
    });

    it('records a question as it was asked and its answer once the owner channel delivers it, each once; no answer to a question it never recorded', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      h.batch(appSessionId, [block(e, asked, 'mu-q', 'Before.\n<need-input>Which backend should the board use?\n<choice recommended>Postgres</choice>\n<choice>SQLite</choice>\n</need-input>')]);
      const anchor = { messageUuid: 'mu-q' as never, blockIndex: 0, span: 0 };
      const head = 'Which backend should the board use?';
      const question = (state: OwnerMark['question']): OwnerMark => ({ id: markIdOf(appSessionId, 'need-input', anchor), kind: 'need-input', anchor, head, at: asked, item: true, question: state });
      const state = (marks: OwnerMark[]): OwnerChannelState => ({ appSessionId, lane: { on: true, override: 'inherit', applied: 'external-compatible-style', pending: null, mismatch: null }, marks });
      h.ownerState(state([question({ state: 'unanswered' })]));
      h.ownerState(state([question({ state: 'queued', text: answerText(head, 'Postgres'), origin: 'answer', members: [] })]));
      const answered = iso(NOW - 30_000);
      const delivered = state([question({ state: 'delivered', answer: { text: answerText(head, 'Postgres'), origin: 'answer', at: answered } })]);
      h.ownerState(delivered);
      h.ownerState(delivered); // the next change of the session states it again
      // a question delivered before this journal heard it asked (no back-fill)
      const earlier = { messageUuid: 'mu-old' as never, blockIndex: 0, span: 0 };
      h.ownerState(state([{ ...question({ state: 'delivered', answer: { text: answerText('Old?', 'Yes'), origin: 'legacy', at: answered } }), id: markIdOf(appSessionId, 'need-input', earlier), anchor: earlier, head: 'Old?' }]));
      const { entries } = h.history({ project: 'proj-1' });
      expect(entries.map(({ kind, text, choices, at }) => ({ kind, text, choices, at }))).toEqual([
        { kind: 'answered', text: 'Postgres', choices: undefined, at: answered },
        { kind: 'question', text: head, choices: ['Postgres', 'SQLite'], at: asked },
      ]);
      expect(entries[0]!.src).toBe(`proj-1/lane-b/${appSessionId}/answer/mu-q/0/q0/${encodeURIComponent(answered)}`);
      expect(h.emitted.map((event) => event.entry.kind)).toEqual(['question', 'answered']);
    });

    it('a reply that is no answer line is the answer as written; a question answered again records the new answer beside the first', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      h.batch(appSessionId, [block(e, iso(NOW - 60_000), 'mu-q', '<need-input>Ship it?</need-input>')]);
      const anchor = { messageUuid: 'mu-q' as never, blockIndex: 0, span: 0 };
      const delivered = (text: string, at: number): OwnerChannelState => ({
        appSessionId, lane: { on: true, override: 'inherit', applied: null, pending: null, mismatch: null },
        marks: [{ id: markIdOf(appSessionId, 'need-input', anchor), kind: 'need-input', anchor, head: 'Ship it?', at: iso(NOW - 60_000), item: true, question: { state: 'delivered', answer: { text, origin: 'reply', at: iso(at) } } }],
      });
      h.ownerState(delivered('Not yet: the tests are red.', NOW - 20_000));
      h.ownerState(delivered(answerText('Ship it?', 'Yes, now.'), NOW - 10_000));
      expect(h.history({ project: 'proj-1' }).entries.map((entry) => `${entry.kind}: ${entry.text}`)).toEqual(['answered: Yes, now.', 'answered: Not yet: the tests are red.', 'question: Ship it?']);
    });
    it('records nothing read back from disk (no back-fill): a backfilled history or a transcript followed while another process holds it', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const disk = (event: SessionEvent) => ({ ...event, seq: null }) as SessionEvent;
      h.batch(appSessionId, [
        disk(block(e, iso(NOW - 5_000), 'mu-d', '<message>From the transcript.</message>\n<need-input>Old question?</need-input>')),
        disk(toolUse(e, iso(NOW - 4_000), 'toolu_d', PLUGIN, { text: 'An old call.' })), disk(toolResult(e, iso(NOW - 4_000), 'toolu_d')),
      ]);
      expect(h.history({ project: 'proj-1' }).entries).toEqual([]);
    });

    it('records each question of a MAWS ask from its own record, with its options, and each answer once the ask is answered, each once', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const questions = [
        { id: 'q1', question: 'Which backend should the board use?', header: 'Backend', modality: 'choice', options: [{ label: 'Postgres' }, { label: 'SQLite' }] },
        { id: 'q2', question: 'What should it be called?', modality: 'text' },
        { id: 'q3', question: 'Which folders?', modality: 'folder', multiple: true },
      ];
      const opened = askOpened(e, asked, 'toolu_ask', questions);
      h.batch(appSessionId, [opened]);
      h.batch(appSessionId, [opened]); // a replay
      const answeredAt = iso(NOW - 30_000);
      const answered = askAnswered(e, answeredAt, 'toolu_ask', [
        { id: 'q1', question: questions[0]!.question, status: 'answered', value: ['SQLite'], otherText: 'for now', note: 'Postgres later.' },
        { id: 'q2', question: questions[1]!.question, status: 'answered', value: 'Board' },
        { id: 'q3', question: questions[2]!.question, status: 'decide_for_me' },
      ]);
      h.batch(appSessionId, [answered]);
      h.batch(appSessionId, [{ ...answered, delivery: 'steer' } as SessionEvent]); // the steer's meta row states it again
      const prefix = `proj-1/lane-b/${appSessionId}/ask/toolu_ask`;
      expect(h.history({ project: 'proj-1' }).entries.map(({ kind, text, choices, at, src }) => ({ kind, text, choices, at, src }))).toEqual([
        { kind: 'answered', text: 'decide for me', choices: undefined, at: answeredAt, src: `${prefix}/q3/answered` },
        { kind: 'answered', text: 'Board', choices: undefined, at: answeredAt, src: `${prefix}/q2/answered` },
        { kind: 'answered', text: 'SQLite; Other: for now\nnote: Postgres later.', choices: undefined, at: answeredAt, src: `${prefix}/q1/answered` },
        { kind: 'question', text: 'Which folders?', choices: undefined, at: asked, src: `${prefix}/q3` },
        { kind: 'question', text: 'What should it be called?', choices: undefined, at: asked, src: `${prefix}/q2` },
        { kind: 'question', text: 'Which backend should the board use?', choices: ['Postgres', 'SQLite'], at: asked, src: `${prefix}/q1` },
      ]);
      expect(h.emitted).toHaveLength(6);
    });

    // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D13): a session whose question tool is the
    // engine's answers its questions in MAWS through the request path; they reach the channel as a MAWS ask's do
    it('records each question of the engine’s own question tool with its options, and each answer, each once across a replay; a subagent’s too', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const option = (label: string) => ({ label, description: null, preview: null });
      const questions = [
        { question: 'Which backend should the board use?', header: 'Backend', options: [option('Postgres'), option('SQLite')], multiSelect: false },
        { question: 'Which folders?', header: 'Folders', options: [option('src'), option('test')], multiSelect: true },
      ];
      const requested = questionRequested(e, asked, 'req-1', questions);
      h.batch(appSessionId, [requested]);
      h.batch(appSessionId, [requested]); // a replay
      const answeredAt = iso(NOW - 30_000);
      const answered = questionAnswered(e, answeredAt, 'req-1', { 'Which backend should the board use?': 'SQLite', 'Which folders?': 'src, test' });
      h.batch(appSessionId, [answered, answered]);
      const prefix = `proj-1/lane-b/${appSessionId}/question/req-1/`;
      const { entries } = h.history({ project: 'proj-1' });
      expect(entries.map(({ kind, text, choices, at }) => ({ kind, text, choices, at }))).toEqual([
        { kind: 'answered', text: 'src, test', choices: undefined, at: answeredAt },
        { kind: 'answered', text: 'SQLite', choices: undefined, at: answeredAt },
        { kind: 'question', text: 'Which folders?', choices: ['src', 'test'], at: asked },
        { kind: 'question', text: 'Which backend should the board use?', choices: ['Postgres', 'SQLite'], at: asked },
      ]);
      // each question keyed by the request and a digest of its text, its answer under it
      const [folders, backend] = entries.slice(2).map((entry) => entry.src);
      expect(folders).toMatch(new RegExp(`^${prefix}[\\w-]+$`));
      expect(backend).toMatch(new RegExp(`^${prefix}[\\w-]+$`));
      expect(folders).not.toBe(backend);
      expect(entries.slice(0, 2).map((entry) => entry.src)).toEqual([`${folders}/answered`, `${backend}/answered`]);
      expect(h.emitted).toHaveLength(4);
      // a subagent's question, which the person answers alike; an answer to a request never heard asked records nothing
      h.batch(appSessionId, [
        questionRequested(e, iso(NOW - 9_000), 'req-sub', [{ question: 'Ship it?', header: 'Ship', options: [], multiSelect: false }], { parentToolUseId: 'toolu_agent' }),
        questionAnswered(e, iso(NOW - 8_000), 'req-sub', { 'Ship it?': 'Yes' }, { parentToolUseId: 'toolu_agent' }),
        questionAnswered(e, iso(NOW - 7_000), 'req-unheard', { 'Earlier?': 'No' }),
      ]);
      expect(h.history({ project: 'proj-1' }).entries.slice(0, 2).map((entry) => `${entry.kind}: ${entry.text}`)).toEqual(['answered: Yes', 'question: Ship it?']);
      expect(h.emitted).toHaveLength(6);
    });

    // Board ticket 1120: the engine's plugin join question (its own confirm, asked only while the session is idle) never
    // holds the session, so the channel records neither it nor its answer, whoever answered; its other confirms, the
    // mods consent among them, are recorded as any engine question.
    it('records no plugin join question and no answer to one, answered by MAWS or by the person; the mods consent is recorded with its answer', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const option = (label: string) => ({ label, description: '', preview: null });
      const join = (requestId: string, toolUseId: string) => questionRequested(e, iso(NOW - 9_000), requestId, [{ question: joinQuestionText(['e8-probe@e8-scratch']), header: 'Plugins', options: [option('Not now'), option('Turn it on')], multiSelect: false }], { toolUseId });
      const joinAnswer = (requestId: string, toolUseId: string, label: string) => questionAnswered(e, iso(NOW - 8_000), requestId, { [joinQuestionText(['e8-probe@e8-scratch'])]: label }, { toolUseId });
      const consent = 'Enable hot reloading for this session?\n\nMods in this session’s folder load now and reload when their files change.';
      h.batch(appSessionId, [
        join('join-quiet', 'confirm_a1'), joinAnswer('join-quiet', 'confirm_a1', 'Turn it on'), // MAWS's answer
        join('join-person', 'confirm_b2'), joinAnswer('join-person', 'confirm_b2', 'Not now'), // the person's, on the card
        questionRequested(e, iso(NOW - 7_000), 'mods', [{ question: consent, header: 'Mods', options: [option('How does this work?'), option('Enable for this session'), option('Not now')], multiSelect: false }], { toolUseId: 'confirm_c3' }),
        questionAnswered(e, iso(NOW - 6_000), 'mods', { [consent]: 'Enable for this session' }, { toolUseId: 'confirm_c3' }),
      ]);
      expect(h.history({ project: 'proj-1' }).entries.map((entry) => `${entry.kind}: ${entry.text}`)).toEqual(['answered: Enable for this session', `question: ${consent}`]);
      expect(h.emitted).toHaveLength(2);
    });

    // The tool-choice branch review: an entry's text is cut to CHANNEL_BOUNDS.textBytes, its `src` never is, so the
    // question's identity holds a digest of its text, the same size whatever the text, on the question and its answer.
    it('keys an engine question of any length by a digest of the same size, and still matches its answer', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const long = `Which of these should ship first? ${'Every detail of the plan, spelled out. '.repeat(8_000)}`;
      h.batch(appSessionId, [
        questionRequested(e, iso(NOW - 9_000), 'req-long', [{ question: long, header: 'Ship', options: [], multiSelect: false }, { question: 'Ship it?', header: 'Ship', options: [], multiSelect: false }]),
        questionAnswered(e, iso(NOW - 8_000), 'req-long', { [long]: 'The first.', 'Ship it?': 'Yes' }),
      ]);
      const { entries } = h.history({ project: 'proj-1' });
      expect(entries.map((entry) => `${entry.kind}: ${entry.text.slice(0, 16)}`)).toEqual(['answered: Yes', 'answered: The first.', 'question: Ship it?', 'question: Which of these s']);
      const [short, longSrc] = entries.slice(2).map((entry) => entry.src);
      expect(longSrc!.length).toBe(short!.length);
      expect(entries.slice(0, 2).map((entry) => entry.src)).toEqual([`${short}/answered`, `${longSrc}/answered`]);
    });

    // The tool-choice branch review: since board ticket 420 the host refuses a live ask that leaves `blocking` out (a
    // session following the ask's description from before), after the normaliser has opened it as a record is read. Its
    // question waits for the ask's fate and is never recorded when the call's result is the refusal; an ask recorded
    // before the ticket, which waited with no `blocking`, is recorded as it was, its question at the time it was asked.
    it('keeps an ask the host refused for leaving out `blocking` out of the channel; one that waited without it is recorded as before', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const question = { id: 'q1', question: 'Which colour should the chart use?', modality: 'choice', options: [{ label: 'Teal' }, { label: 'Amber' }] };
      const unstated = { questions: [{ question: question.question, options: question.options }] };
      const asked = iso(NOW - 60_000);
      // the refused call, then the agent's corrected retry
      h.batch(appSessionId, [toolUse(e, asked, 'toolu_bare', 'mcp__maws__ask', unstated), askOpened(e, asked, 'toolu_bare', [question])]);
      h.batch(appSessionId, [toolResult(e, iso(NOW - 59_000), 'toolu_bare', true)]);
      const retried = iso(NOW - 58_000);
      h.batch(appSessionId, [toolUse(e, retried, 'toolu_async', 'mcp__maws__ask', { ...unstated, blocking: false }), askOpened(e, retried, 'toolu_async', [question], { blocking: false })]);
      const prefix = `proj-1/lane-b/${appSessionId}/ask`;
      expect(h.history({ project: 'proj-1' }).entries.map(({ kind, at, src }) => ({ kind, at, src }))).toEqual([{ kind: 'question', at: retried, src: `${prefix}/toolu_async/q1` }]);
      // an ask written before the ticket: no `blocking`, admitted, answered later (and its batches replayed)
      const legacy = [toolUse(e, asked, 'toolu_legacy', 'mcp__maws__ask', unstated), askOpened(e, asked, 'toolu_legacy', [question])];
      const answeredAt = iso(NOW - 30_000);
      const answered = askAnswered(e, answeredAt, 'toolu_legacy', [{ id: 'q1', question: question.question, status: 'answered', value: ['Teal'] }]);
      h.batch(appSessionId, legacy);
      h.batch(appSessionId, [answered]);
      h.batch(appSessionId, [...legacy, answered]);
      // one cancelled when its process ended still put its question
      h.batch(appSessionId, [toolUse(e, asked, 'toolu_exit', 'mcp__maws__ask', unstated), askOpened(e, asked, 'toolu_exit', [question])]);
      h.batch(appSessionId, [ev(e, iso(NOW - 20_000), { kind: 'maws.ask.cancelled', askId: 'toolu_exit', toolUseId: 'toolu_exit', reason: 'exit' })]);
      expect(h.history({ project: 'proj-1' }).entries.map(({ kind, text, at, src }) => ({ kind, text, at, src }))).toEqual([
        { kind: 'answered', text: 'Teal', at: answeredAt, src: `${prefix}/toolu_legacy/q1/answered` },
        { kind: 'question', text: question.question, at: retried, src: `${prefix}/toolu_async/q1` },
        { kind: 'question', text: question.question, at: asked, src: `${prefix}/toolu_exit/q1` },
        { kind: 'question', text: question.question, at: asked, src: `${prefix}/toolu_legacy/q1` },
      ]);
      expect(h.emitted).toHaveLength(4);
    });

    // The same, from the wire as recorded, through the engine host's normaliser: the ask probe of pass 3 (written before
    // board ticket 420, its call with no `blocking`, waited for and answered) and ticket 421's refused ask and its retry.
    it('replays the recorded asks: one that waited with no `blocking` puts its questions and answers; a refused one none', () => {
      let clock = NOW;
      const replay = (appSessionId: AppSessionId, rows: JournalRow[]) => {
        const after = Date.parse(rows.at(-1)!.at) + 60_000; // read a minute after it was written, inside the channel's 30 days
        h.tick(after - clock);
        clock = after;
        const normalizer = new Normalizer({ appSessionId, launchId: 'journal', sessionId: null });
        h.batch(appSessionId, rows.flatMap((row) => normalizer.push(row)));
      };
      const legacy = h.session('proj-legacy');
      replay(legacy.appSessionId, loadJournal('pass3', 'p1-maws-ask-blocking'));
      const entries = h.history({ project: 'proj-legacy' }).entries;
      const asked = ['Which colour?', 'Which days?', 'What should the title be?', 'Which folder holds the assets?', 'Which repository is this for?'];
      expect(entries.filter((entry) => entry.kind === 'question').map((entry) => entry.text).sort()).toEqual([...asked].sort());
      expect(entries.filter((entry) => entry.kind === 'answered')).toHaveLength(asked.length);
      const refused = h.session('proj-refused');
      replay(refused.appSessionId, loadUxwaveJournal('uxwave-421-ask-refused'));
      expect(h.history({ project: 'proj-refused' }).entries.map(({ kind, text, src }) => ({ kind, text, src }))).toEqual([
        { kind: 'question', text: 'Which colour should the chart use?', src: `proj-refused/lane-b/${refused.appSessionId}/ask/toolu_stub_async/q1` },
      ]);
    });

    it('keeps every identity apart whatever its ids hold: a question named like another’s answer, ids with separators', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const questions = [
        { id: 'q', question: 'First?', modality: 'text' },
        { id: 'q/answered', question: 'Second?', modality: 'text' },
        { id: 'a%2Fb', question: 'Third?', modality: 'text' },
        { id: 'a/b', question: 'Fourth?', modality: 'text' },
      ];
      const opened = askOpened(e, iso(NOW - 9_000), 'toolu/ask', questions);
      const answered = askAnswered(e, iso(NOW - 8_000), 'toolu/ask', questions.map((q) => ({ id: q.id, question: q.question, status: 'answered', value: `for ${q.id}` })));
      h.batch(appSessionId, [opened, answered]);
      h.batch(appSessionId, [opened, answered]); // a replay: the same identities
      const { entries } = h.history({ project: 'proj-1' });
      expect(entries.map((entry) => `${entry.kind}: ${entry.text}`).sort()).toEqual([
        'answered: for a%2Fb', 'answered: for a/b', 'answered: for q', 'answered: for q/answered',
        'question: First?', 'question: Fourth?', 'question: Second?', 'question: Third?',
      ]);
      expect(new Set(entries.map((entry) => entry.src)).size).toBe(8);
      expect(entries.find((entry) => entry.text === 'Second?')!.src).toBe(`proj-1/lane-b/${appSessionId}/ask/toolu%2Fask/q%2Fanswered`);
    });

    it('records a need-input answer the owner channel states before lane B has read its question, as the spine’s listener order has it', () => {
      for (const placement of ['known', 'pending'] as const) {
        const s = h.pendingSession();
        if (placement === 'known') s.derive(`proj-${placement}`);
        const asked = iso(NOW - 60_000);
        const anchor = { messageUuid: `mu-${placement}` as never, blockIndex: 0, span: 0 };
        const delivered: OwnerChannelState = {
          appSessionId: s.appSessionId, lane: { on: true, override: 'inherit', applied: null, pending: null, mismatch: null },
          marks: [{ id: markIdOf(s.appSessionId, 'need-input', anchor), kind: 'need-input', anchor, head: 'Ship it?', at: asked, item: true, question: { state: 'delivered', answer: { text: answerText('Ship it?', 'Yes.'), origin: 'answer', at: iso(NOW - 30_000) } } }],
        };
        // a replayed batch holding the question and its answer: the owner channel reads it first and states the answer
        h.ownerReads.splice(0, Infinity, (appSessionId) => {
          if (appSessionId === s.appSessionId) h.ownerState(delivered);
        });
        h.batch(s.appSessionId, [block(s.engineSessionId, asked, `mu-${placement}`, '<need-input>Ship it?</need-input>')]);
        if (placement === 'pending') s.derive(`proj-${placement}`);
        expect(h.history({ project: `proj-${placement}` }).entries.map((entry) => `${entry.kind}: ${entry.text}`), placement).toEqual(['answered: Yes.', 'question: Ship it?']);
      }
      expect(h.logs).toEqual([]);
    });

    it('records a subagent’s ask, which the person answers alike, and no answer to an ask it never heard asked, nor one read back from disk', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const question = { id: 'q1', question: 'Ship it?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] };
      h.batch(appSessionId, [
        askOpened(e, iso(NOW - 9_000), 'toolu_sub', [question], { parentToolUseId: 'toolu_agent' }),
        askAnswered(e, iso(NOW - 8_000), 'toolu_sub', [{ id: 'q1', question: 'Ship it?', status: 'answered', value: ['Yes'] }], { parentToolUseId: 'toolu_agent' }),
        askAnswered(e, iso(NOW - 7_000), 'toolu_unheard', [{ id: 'q1', question: 'Earlier?', status: 'skipped' }]),
        { ...askOpened(e, iso(NOW - 6_000), 'toolu_disk', [question]), seq: null } as SessionEvent,
      ]);
      expect(h.history({ project: 'proj-1' }).entries.map((entry) => `${entry.kind}: ${entry.text}`)).toEqual(['answered: Yes', 'question: Ship it?']);
    });
  });

  // The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F25, §Z): lane B takes a
  // sheet question from the live call and its outcome from the record, each under the sheet's own src, which lane A's
  // entry for the same question or outcome shares.
  describe('lane B, the question sheet', () => {
    it('records each question a live sheet call added, with its options’ labels, under its sheet src; a revise, a refused entry, a call whose first line is not the sentences, an error and a replay record nothing; a subagent’s call alike', async () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const call = sheetCall(e, iso(NOW - 61_000), 'toolu_sheet1', [sheetEntry('Which backend should the board use?', ['Postgres', 'SQLite']), sheetEntry('What should it be called?')]);
      const result = sheetResult(e, asked, 'toolu_sheet1', 'Added q1, q2.');
      h.batch(appSessionId, [call, result]);
      h.batch(appSessionId, [call, result]); // a replay
      // a revise of q1 beside a refused entry; a call that did nothing; one whose outcome is not known; an error; a denial
      h.batch(appSessionId, [
        sheetCall(e, asked, 'toolu_sheet2', [sheetEntry('Which backend, given the load?', ['Postgres', 'SQLite'], { id: 'q1' }), sheetEntry('')]),
        sheetResult(e, asked, 'toolu_sheet2', 'Revised q1 (revision 2).\nNot done: entry 2: a question needs its text.'),
        sheetCall(e, asked, 'toolu_sheet3', [sheetEntry('Refused whole?')]),
        sheetResult(e, asked, 'toolu_sheet3', 'Nothing done.\nNot done: entry 1: too many open questions.'),
        sheetCall(e, asked, 'toolu_sheet4', [sheetEntry('Unknown outcome?')]),
        sheetResult(e, asked, 'toolu_sheet4', 'Outcome not known yet.'),
        sheetCall(e, asked, 'toolu_sheet5', [sheetEntry('Failed?')]),
        toolResult(e, asked, 'toolu_sheet5', true, { content: [{ type: 'text', text: 'Added q9.' }] }),
        sheetCall(e, asked, 'toolu_sheet6', [sheetEntry('Denied?')]),
        sheetResult(e, asked, 'toolu_sheet6', 'The user doesn’t want to proceed with this tool use.'),
        // today's tool answered: in its own form, and given the sheet's; and another tool that holds `questions`
        toolUse(e, asked, 'toolu_today', SHEET_TOOL, { questions: [sheetEntry('Today’s form?')] }),
        sheetResult(e, asked, 'toolu_today', ASYNC_RESULT),
        sheetCall(e, asked, 'toolu_today2', [sheetEntry('The sheet’s form?', ['a', 'b'])]),
        sheetResult(e, asked, 'toolu_today2', `${ASYNC_RESULT}\nThis session has no question sheet now: its questions have no ids, and none can be revised or withdrawn.`),
        toolUse(e, asked, 'toolu_other', 'mcp__other__quiz', { questions: [sheetEntry('Another tool’s?')] }),
        sheetResult(e, asked, 'toolu_other', 'Added q8.'),
      ]);
      // a subagent's call, read the same way
      const sub = { parentToolUseId: 'toolu_task', agentId: 'agent-1' };
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet7', [sheetEntry('Which fixture set?', ['small'])], sub), sheetResult(e, iso(NOW - 50_000), 'toolu_sheet7', 'Added q3 (entry 1).', sub)]);
      expect(h.history({ project: 'proj-1' }).entries.map(({ lane, kind, text, choices, at, src, appSessionId: app, engineSessionId }) => ({ lane, kind, text, choices, at, src, app, engineSessionId }))).toEqual([
        { lane: 'B', kind: 'question', text: 'Which fixture set?', choices: ['small'], at: iso(NOW - 50_000), src: sheetSrc('proj-1', e, 'q3', 'question'), app: appSessionId, engineSessionId: e },
        { lane: 'B', kind: 'question', text: 'What should it be called?', choices: undefined, at: asked, src: sheetSrc('proj-1', e, 'q2', 'question'), app: appSessionId, engineSessionId: e },
        { lane: 'B', kind: 'question', text: 'Which backend should the board use?', choices: ['Postgres', 'SQLite'], at: asked, src: sheetSrc('proj-1', e, 'q1', 'question'), app: appSessionId, engineSessionId: e },
      ]);
      expect(sheetSrc('proj-1', e, 'q1', 'question')).toBe(`proj-1/sheet/${e}/q1`);
      expect(h.emitted).toHaveLength(3);
      await settled();
      expect(h.history({ project: 'proj-1' }).entries).toHaveLength(3); // the record holds no outcome
    });

    it('records a call of today’s form that the sheet answered as it records a sheet call: each added question once, under its sheet src, and its outcome once; a denied one records nothing', async () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const change = 'This session\'s questions now go on the question sheet: this call returned at once; the answers reach you in a later message, so go on with what does not depend on them.';
      const batch = [
        toolUse(e, asked, 'toolu_crossed', SHEET_TOOL, { questions: [sheetEntry('Which backend?', ['Postgres', 'SQLite']), sheetEntry('Refused?', ['a', 'b']), sheetEntry('Which region?', ['eu', 'us'])], async: false }),
        sheetResult(e, asked, 'toolu_crossed', `Added q1 (entry 1), q2 (entry 3).\nNot done: entry 2, the sheet holds 500 open questions.\n${change}`),
        toolUse(e, asked, 'toolu_denied', SHEET_TOOL, { questions: [sheetEntry('Denied?', ['a', 'b'])] }),
        toolResult(e, asked, 'toolu_denied', true, { content: [{ type: 'text', text: 'Added q9.' }] }),
      ];
      h.batch(appSessionId, batch);
      h.batch(appSessionId, batch); // a replay
      await settled();
      const model = sheetModel(e, { closed: { q1: closed('answered', iso(NOW - 30_000), 'SQLite') } });
      h.sheetChanged(e, appSessionId, model);
      h.sheetChanged(e, appSessionId, model);
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.map(({ kind, text, choices, src }) => [kind, text, choices, src])).toEqual([
        ['answered', 'SQLite', undefined, sheetSrc('proj-1', e, 'q1', 'answered')],
        ['question', 'Which region?', ['eu', 'us'], sheetSrc('proj-1', e, 'q2', 'question')],
        ['question', 'Which backend?', ['Postgres', 'SQLite'], sheetSrc('proj-1', e, 'q1', 'question')],
      ]);
    });

    it('records each question’s outcome from the record, once: an answer pending as its picks and text, a dismissal; a closed one by its receipt, "Dismissed" or "Withdrawn"; at each change of the record', async () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const ask = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'].map((q) => sheetEntry(q, ['Postgres', 'SQLite']));
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet', ask), sheetResult(e, asked, 'toolu_sheet', 'Added q1, q2, q3, q4, q5, q6.')]);
      await settled();
      const t = (minute: number) => iso(NOW - 40 * 60_000 + minute * 60_000);
      const model = sheetModel(e, {
        pending: [pendingAnswer('q1', ['SQLite'], 'for now', t(1)), pendingDismissal('q2', t(2)), pendingAnswer('q6', [], 'Neither: a flat file.', t(6))],
        closed: {
          q1: closed('answered', t(1), 'SQLite'), q2: closed('dismissed', t(2)), q3: closed('answered', t(3), 'Postgres'), q4: closed('dismissed', t(4)), q5: closed('withdrawn', t(5)), q6: closed('answered', t(6), 'Neither: a flat file.'),
          q7: closed('answered', t(7), 'a question neither lane recorded'),
        },
      });
      h.sheetChanged(e, appSessionId, model);
      await settled();
      h.sheetChanged(e, appSessionId, model); // stated again: nothing more
      await settled();
      const answered = h.history({ project: 'proj-1' }).entries.filter((entry) => entry.kind === 'answered');
      expect(answered.map(({ lane, text, at, src }) => ({ lane, text, at, src })).sort((a, b) => a.at.localeCompare(b.at))).toEqual([
        { lane: 'B', text: 'SQLite; for now', at: t(1), src: sheetSrc('proj-1', e, 'q1', 'answered') },
        { lane: 'B', text: 'Dismissed', at: t(2), src: sheetSrc('proj-1', e, 'q2', 'answered') },
        { lane: 'B', text: 'Postgres', at: t(3), src: sheetSrc('proj-1', e, 'q3', 'answered') },
        { lane: 'B', text: 'Dismissed', at: t(4), src: sheetSrc('proj-1', e, 'q4', 'answered') },
        { lane: 'B', text: 'Withdrawn', at: t(5), src: sheetSrc('proj-1', e, 'q5', 'answered') },
        { lane: 'B', text: 'Neither: a flat file.', at: t(6), src: sheetSrc('proj-1', e, 'q6', 'answered') },
      ]);
      expect(h.emitted).toHaveLength(12);
      // a record gone, or one the index joins to no session, records nothing and reads nothing more
      const reads = h.sheetReads();
      h.sheetChanged(e, appSessionId, null);
      h.sheetChanged(e, null, model);
      await settled();
      expect(h.sheetReads()).toBe(reads);
      expect(h.logs).toEqual([]);
    });

    it('looks for the outcome right after the question is recorded, by one read of the record, and answers a question lane A recorded', async () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      // the record already shows q1 closed when the call's result is read (no change is announced after)
      h.models.set(e, sheetModel(e, { closed: { q1: closed('answered', iso(NOW - 30_000), 'SQLite'), q2: closed('withdrawn', iso(NOW - 20_000)) } }));
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet', [sheetEntry('Which backend?', ['Postgres', 'SQLite'])]), sheetResult(e, asked, 'toolu_sheet', 'Added q1.')]);
      expect(h.sheetReads()).toBe(1);
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.map(({ kind, text }) => [kind, text])).toEqual([['answered', 'SQLite'], ['question', 'Which backend?']]);
      // q2's question came by lane A only (its src the same): the record's next change answers it here
      h.channel.record(laneA({ project: 'proj-1', engineSessionId: e, kind: 'question', text: 'Ship it?', src: sheetSrc('proj-1', e, 'q2', 'question') }));
      h.sheetChanged(e, appSessionId, h.models.get(e)!);
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.map(({ lane, kind, text }) => [lane, kind, text])).toEqual([
        ['B', 'answered', 'Withdrawn'], ['B', 'answered', 'SQLite'], ['A', 'question', 'Ship it?'], ['B', 'question', 'Which backend?'],
      ]);
    });

    // Review finding 4: an outcome goes to the project its question was first recorded under, whatever project the
    // session's checkout joins by then; a question asked after the move is the new project's.
    it('records an outcome on its question’s own project after the session moved to another, and a later question on the new one', async () => {
      const { appSessionId, engineSessionId: e, derive } = h.pendingSession();
      derive('proj-1');
      const asked = iso(NOW - 60_000);
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet1', [sheetEntry('Which backend?')]), sheetResult(e, asked, 'toolu_sheet1', 'Added q1.')]);
      await settled();
      derive('proj-2');
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet2', [sheetEntry('Which name?')]), sheetResult(e, asked, 'toolu_sheet2', 'Added q2.')]);
      await settled();
      h.sheetChanged(e, appSessionId, sheetModel(e, { closed: { q1: closed('answered', iso(NOW - 30_000), 'SQLite'), q2: closed('withdrawn', iso(NOW - 20_000)) } }));
      await settled();
      const of = (project: string) => h.history({ project }).entries.map(({ kind, text, src }) => [kind, text, src]);
      expect(of('proj-1')).toEqual([
        ['answered', 'SQLite', sheetSrc('proj-1', e, 'q1', 'answered')],
        ['question', 'Which backend?', sheetSrc('proj-1', e, 'q1', 'question')],
      ]);
      expect(of('proj-2')).toEqual([
        ['answered', 'Withdrawn', sheetSrc('proj-2', e, 'q2', 'answered')],
        ['question', 'Which name?', sheetSrc('proj-2', e, 'q2', 'question')],
      ]);
      expect(h.logs).toEqual([]);
    });

    // The question sheet's C8 moved the conversation: the session MAWS runs, K, keeps the record of the session it
    // continued, stored under that session, S, and its calls add to that record. sminos keys the record's questions by S
    // (`sheet:<S>:<id>`), and so does lane B, by the record the sheet's service resolves K to; the service announces a
    // change under S.
    const STORED = '77777777-7777-4777-8777-777777777777' as SessionId;
    const keptBy = (keeper: SessionId, over: Partial<SheetModel> = {}) => sheetModel(STORED, { keeper, keeperGen: 1, ...over });
    const answeredQ1 = { closed: { q1: closed('answered', iso(NOW - 30_000), 'SQLite') } };
    it('keys a moved conversation’s question and its outcome by the record’s storage session', async () => {
      const { appSessionId, engineSessionId: k } = h.session('proj-1');
      h.models.set(k, keptBy(k));
      h.models.set(STORED, keptBy(k));
      const asked = iso(NOW - 60_000);
      h.batch(appSessionId, [sheetCall(k, asked, 'toolu_sheet', [sheetEntry('Which backend?', ['Postgres', 'SQLite'])]), sheetResult(k, asked, 'toolu_sheet', 'Added q1.')]);
      await settled();
      h.models.set(k, keptBy(k, answeredQ1));
      h.sheetChanged(STORED, appSessionId, keptBy(k, answeredQ1));
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.map(({ lane, kind, text, src }) => [lane, kind, text, src])).toEqual([
        ['B', 'answered', 'SQLite', sheetSrc('proj-1', STORED, 'q1', 'answered')],
        ['B', 'question', 'Which backend?', sheetSrc('proj-1', STORED, 'q1', 'question')],
      ]);
      expect(h.logs).toEqual([]);
    });

    // The service holds no record for K yet (the keeper change reaches it a moment after the file): the question is keyed
    // by K, as before, and its outcome stands beside it once a change of the record shows one, whoever keeps it by then
    for (const [what, keeper] of [['K keeping it', 'k'], ['K a former keeper, another session keeping it since', '88888888-8888-4888-8888-888888888888']] as const) {
      it(`keys it by the asking session while its record is not held, and its outcome beside it: ${what}`, async () => {
        const { appSessionId, engineSessionId: k } = h.session('proj-1');
        const asked = iso(NOW - 60_000);
        h.batch(appSessionId, [sheetCall(k, asked, 'toolu_sheet', [sheetEntry('Which backend?', ['Postgres', 'SQLite'])]), sheetResult(k, asked, 'toolu_sheet', 'Added q1.')]);
        await settled();
        const model = keeper === 'k' ? keptBy(k, answeredQ1) : keptBy(keeper as SessionId, { keeperGen: 2, formerKeepers: [k], ...answeredQ1 });
        h.models.set(k, model);
        h.sheetChanged(STORED, appSessionId, model);
        await settled();
        expect(h.history({ project: 'proj-1' }).entries.map(({ lane, kind, text, src }) => [lane, kind, text, src])).toEqual([
          ['B', 'answered', 'SQLite', sheetSrc('proj-1', k, 'q1', 'answered')],
          ['B', 'question', 'Which backend?', sheetSrc('proj-1', k, 'q1', 'question')],
        ]);
        expect(h.logs).toEqual([]);
      });
    }

    // C7's review: a question keyed by the asking session before the service read the keeper change keeps that key when
    // the engine host replays its batch after the service has read it, so the pair does not stand twice
    it('keeps a question’s first key when its batch is replayed after its record is held', async () => {
      const { appSessionId, engineSessionId: k } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const batch = () => h.batch(appSessionId, [sheetCall(k, asked, 'toolu_sheet', [sheetEntry('Which backend?', ['Postgres', 'SQLite'])]), sheetResult(k, asked, 'toolu_sheet', 'Added q1.')]);
      batch();
      await settled();
      h.models.set(k, keptBy(k));
      h.models.set(STORED, keptBy(k));
      batch();
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.map(({ lane, kind, src }) => [lane, kind, src])).toEqual([['B', 'question', sheetSrc('proj-1', k, 'q1', 'question')]]);
      expect(h.logs).toEqual([]);
    });

    // M5's fix wave 2 (re-review finding c): a record change reads no row of the journal for the outcomes already
    // recorded, and the question's project is never found by a scan
    it('a record change whose outcomes are all recorded reads nothing of the journal', async () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const asked = iso(NOW - 60_000);
      const ids = ['q1', 'q2', 'q3', 'q4', 'q5'];
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet', ids.map((id) => sheetEntry(`Which ${id}?`))), sheetResult(e, asked, 'toolu_sheet', 'Added q1, q2, q3, q4, q5.')]);
      await settled();
      const model = sheetModel(e, { closed: Object.fromEntries(ids.map((id) => [id, closed('withdrawn', iso(NOW - 20_000))])) });
      h.sheetChanged(e, appSessionId, model);
      await settled();
      expect(h.history({ project: 'proj-1' }).entries.filter((entry) => entry.kind === 'answered')).toHaveLength(5);
      const db = (h.index.channel as unknown as { db: { get: (...a: unknown[]) => unknown; all: (...a: unknown[]) => unknown } }).db;
      const read: string[] = [];
      const { get, all } = db;
      db.get = (...a: unknown[]) => (read.push(String(a[0])), get.apply(db, a));
      db.all = (...a: unknown[]) => (read.push(String(a[0])), all.apply(db, a));
      try {
        h.sheetChanged(e, appSessionId, model);
        await settled();
      } finally {
        db.get = get;
        db.all = all;
      }
      expect(read.filter((sql) => sql.includes('channel_entries'))).toEqual([]);
    });

    it('holds a sheet question until its project’s org id is derived, then records it and looks for its outcome', async () => {
      const { appSessionId, engineSessionId: e, derive } = h.pendingSession();
      const asked = iso(NOW - 60_000);
      h.models.set(e, sheetModel(e, { pending: [pendingDismissal('q1', iso(NOW - 10_000))], closed: { q1: closed('dismissed', iso(NOW - 10_000)) } }));
      h.batch(appSessionId, [sheetCall(e, asked, 'toolu_sheet', [sheetEntry('Which backend?')]), sheetResult(e, asked, 'toolu_sheet', 'Added q1.')]);
      h.sheetChanged(e, appSessionId, h.models.get(e)!); // the question held: the record shows no outcome of a question recorded
      await settled();
      expect(h.rows()).toBe(0);
      derive('proj-9');
      await settled();
      expect(h.history({ project: 'proj-9' }).entries.map(({ kind, text, src }) => [kind, text, src])).toEqual([
        ['answered', 'Dismissed', sheetSrc('proj-9', e, 'q1', 'answered')],
        ['question', 'Which backend?', sheetSrc('proj-9', e, 'q1', 'question')],
      ]);
    });
  });

  describe('the org-project join', () => {
    it('places a session’s entries in its checkout’s sminos project, and records nothing for a session no org project joins', () => {
      const one = h.session('proj-1');
      const two = h.session('proj-2');
      const none = h.session(null);
      for (const [s, word] of [[one, 'one'], [two, 'two'], [none, 'none']] as const) h.batch(s.appSessionId, [block(s.engineSessionId, iso(NOW - 1_000), `mu-${word}`, `<message>${word}</message>`)]);
      h.batch('app-unknown' as AppSessionId, [block('00000000-0000-4000-8000-000000000999' as SessionId, iso(NOW - 1_000), 'mu-x', '<message>a session the index holds no record of</message>')]);
      expect(h.history({ project: 'proj-1' }).entries.map((entry) => entry.text)).toEqual(['one']);
      expect(h.history({ project: 'proj-2' }).entries.map((entry) => entry.text)).toEqual(['two']);
      expect(h.emitted.map((event) => event.project)).toEqual(['proj-1', 'proj-2']);
    });

    it('holds what a session says before its project’s org id is derived and records it, in order, once it is; a project no org id joins drops it', () => {
      const early = h.pendingSession();
      const folder = h.pendingSession();
      const asked = iso(NOW - 60_000);
      h.batch(early.appSessionId, [block(early.engineSessionId, iso(NOW - 70_000), 'mu-e', '<message>Starting.</message>')]);
      h.batch(early.appSessionId, [block(early.engineSessionId, asked, 'mu-q', '<need-input>Ship it?</need-input>')]);
      h.batch(early.appSessionId, [askOpened(early.engineSessionId, asked, 'toolu_ask', [{ id: 'q1', question: 'Which one?', modality: 'text' }])]);
      h.batch(early.appSessionId, [askAnswered(early.engineSessionId, iso(NOW - 40_000), 'toolu_ask', [{ id: 'q1', question: 'Which one?', status: 'answered', value: 'The first.' }])]);
      const anchor = { messageUuid: 'mu-q' as never, blockIndex: 0, span: 0 };
      h.ownerState({
        appSessionId: early.appSessionId, lane: { on: true, override: 'inherit', applied: null, pending: null, mismatch: null },
        marks: [{ id: markIdOf(early.appSessionId, 'need-input', anchor), kind: 'need-input', anchor, head: 'Ship it?', at: asked, item: true, question: { state: 'delivered', answer: { text: answerText('Ship it?', 'Yes.'), origin: 'answer', at: iso(NOW - 30_000) } } }],
      });
      h.batch(folder.appSessionId, [block(folder.engineSessionId, iso(NOW - 1_000), 'mu-f', '<message>A folder’s.</message>')]);
      expect(h.emitted, 'nothing is recorded before the org id is known').toEqual([]);
      folder.derive(null);
      early.derive('proj-1');
      expect(h.emitted.map((event) => `${event.entry.kind}: ${event.entry.text}`), 'recorded in the order it was said, each answer after its question').toEqual([
        'message: Starting.', 'question: Ship it?', 'question: Which one?', 'answered: The first.', 'answered: Yes.',
      ]);
      expect(h.history({ project: 'proj-1' }).entries).toHaveLength(5);
      early.derive('proj-1'); // the project told again: nothing held is recorded twice
      expect(h.emitted).toHaveLength(5);
      expect(h.logs).toEqual([]);
    });

    it('holds at most CHANNEL_BOUNDS.held entries, letting the oldest go with one logged line', () => {
      const early = h.pendingSession();
      const over = 5;
      const said = Array.from({ length: CHANNEL_BOUNDS.held + over }, (_, n) => block(early.engineSessionId, iso(NOW - 3_000_000 + n * 1_000), `mu-${n}`, `<message>m${n}</message>`));
      h.batch(early.appSessionId, said);
      expect(h.logs).toEqual([expect.stringContaining(`more than ${CHANNEL_BOUNDS.held} entries wait for their project's org id`)]);
      early.derive('proj-1');
      expect(h.emitted).toHaveLength(CHANNEL_BOUNDS.held);
      expect(h.emitted[0]!.entry.text).toBe(`m${over}`);
      expect(h.logs).toEqual([expect.any(String), `${over} held entries were let go past ${CHANNEL_BOUNDS.held}`]);
    });
  });

  describe('lane A, handed in', () => {
    it('records a host message with its project and src, and a resend of the same src records and tells nothing', () => {
      h.channel.record(laneA());
      h.channel.record(laneA({ text: 'The resend.' })); // sminos resends its last 50 on a reconnect
      h.channel.record(laneA({ src: 'proj-a/mini/s1/8', kind: 'question', text: 'Which one?', choices: ['A', 'B'], at: '2026-11-06T13:00:00+02:00' }));
      const { entries } = h.history({ project: 'proj-a' });
      expect(entries.map(({ kind, text, choices, at, lane, appSessionId }) => ({ kind, text, choices, at, lane, appSessionId }))).toEqual([
        { kind: 'message', text: 'From the terminal.', choices: undefined, at: iso(NOW - 60_000), lane: 'A', appSessionId: null },
        { kind: 'question', text: 'Which one?', choices: ['A', 'B'], at: '2026-11-06T11:00:00.000Z', lane: 'A', appSessionId: null }, // 13:00 at +02:00, an hour earlier
      ]);
      expect(h.emitted.map((event) => event.entry.src)).toEqual(['proj-a/mini/s1/7', 'proj-a/mini/s1/8']);
    });

    it('drops an entry that is not one, logging it, and records the next', () => {
      h.channel.record({ ...laneA(), kind: 'note' } as never);
      h.channel.record({ ...laneA(), at: 'yesterday' });
      h.channel.record(laneA({ src: 'proj-a/mini/s1/9' }));
      expect(h.history({ project: 'proj-a' }).entries.map((entry) => entry.src)).toEqual(['proj-a/mini/s1/9']);
    });
  });

  describe('the bounds', () => {
    it('keeps the newest 2,000 entries of each project, whatever another project holds', () => {
      expect(CHANNEL_BOUNDS.perProject).toBe(2_000);
      for (let n = 0; n < 2_005; n++) h.channel.record(laneA({ src: `proj-a/mini/s1/${n}`, at: iso(NOW - 3_000_000 + n * 1_000), text: `m${n}` }));
      h.channel.record(laneA({ project: 'proj-b', src: 'proj-b/mini/s2/1' }));
      const pages: HostEntry[] = [];
      let before: string | undefined;
      for (;;) {
        const page = h.history({ project: 'proj-a', ...(before === undefined ? {} : { before }) });
        pages.push(...page.entries);
        if (!page.more) break;
        before = page.entries.at(-1)!.id;
      }
      expect(pages).toHaveLength(2_000);
      expect(pages[0]!.text).toBe('m2004');
      expect(pages.at(-1)!.text).toBe('m5');
      expect(h.history({ project: 'proj-b' }).entries).toHaveLength(1);
      // an entry older than every one the bound keeps is not kept, and not told
      const told = h.emitted.length;
      h.channel.record(laneA({ src: 'proj-a/mini/s1/old', at: iso(NOW - 3_600_000) }));
      expect(h.emitted).toHaveLength(told);
    });

    it('keeps 30 days: an older entry is never kept, and an entry ages out of history and the table', () => {
      expect(CHANNEL_BOUNDS.maxAgeMs).toBe(30 * DAY);
      h.channel.record(laneA({ src: 'proj-a/mini/s1/stale', at: iso(NOW - 31 * DAY) }));
      h.channel.record(laneA({ src: 'proj-a/mini/s1/aging', at: iso(NOW - 29 * DAY), text: 'aging' }));
      expect(h.history({ project: 'proj-a' }).entries.map((entry) => entry.text)).toEqual(['aging']);
      expect(h.emitted).toHaveLength(1);
      h.tick(2 * DAY);
      expect(h.history({ project: 'proj-a' }).entries).toEqual([]);
      h.channel.record(laneA({ project: 'proj-b', src: 'proj-b/mini/s2/1', at: iso(NOW) }));
      expect(h.rows(), 'the record pruned the aged entry from the table').toBe(1);
    });
  });

  describe('an entry’s id', () => {
    it('is never issued again once its entry is pruned: the endpoint seals cursors from it, and a device dedupes by them', () => {
      h.channel.record(laneA({ src: 'proj-a/mini/s1/aging', at: iso(NOW - 29 * DAY), text: 'aging' }));
      const [aged] = h.history({ project: 'proj-a' }).entries;
      h.tick(2 * DAY);
      h.index.channel.prune(NOW + 2 * DAY); // as a start prunes: the newest row, aged out, goes before anything is recorded
      expect(h.rows()).toBe(0);
      h.channel.record(laneA({ src: 'proj-a/mini/s1/new', at: iso(NOW + 2 * DAY), text: 'new' }));
      expect(h.rows()).toBe(1);
      const [fresh] = h.history({ project: 'proj-a' }).entries;
      expect(fresh!.text).toBe('new');
      expect(Number(fresh!.id)).toBeGreaterThan(Number(aged!.id));
    });
  });

  describe('an entry’s size', () => {
    it('cuts a text past CHANNEL_BOUNDS.textBytes at a character, with a visible marker, each option past choiceBytes alike, and keeps CHANNEL_BOUNDS.choices options', () => {
      const { appSessionId, engineSessionId: e } = h.session('proj-1');
      const long = 'é'.repeat(CHANNEL_BOUNDS.textBytes); // two bytes each
      h.batch(appSessionId, [toolUse(e, iso(NOW - 2_000), 'toolu_long', PLUGIN, { text: long }), toolResult(e, iso(NOW - 2_000), 'toolu_long')]);
      h.channel.record(laneA({ kind: 'question', text: 'Short.', choices: ['x'.repeat(CHANNEL_BOUNDS.choiceBytes + 1), 'kept'] }));
      const [message] = h.history({ project: 'proj-1' }).entries;
      const bytes = (text: string) => new TextEncoder().encode(text).length;
      expect(message!.text.endsWith(CUT_MARKER)).toBe(true);
      expect(bytes(message!.text)).toBeLessThanOrEqual(CHANNEL_BOUNDS.textBytes);
      expect(message!.text.slice(0, -CUT_MARKER.length)).toMatch(/^é+$/); // no character split
      const [question] = h.history({ project: 'proj-a' }).entries;
      expect(question!.text).toBe('Short.');
      expect(bytes(question!.choices![0]!)).toBeLessThanOrEqual(CHANNEL_BOUNDS.choiceBytes);
      expect(question!.choices![0]!.endsWith(CUT_MARKER)).toBe(true);
      expect(question!.choices![1]).toBe('kept');
      // a text at the bound is whole; options past the count are not kept
      h.channel.record(laneA({ src: 'proj-a/mini/s1/whole', text: 'a'.repeat(CHANNEL_BOUNDS.textBytes), kind: 'question', choices: Array.from({ length: CHANNEL_BOUNDS.choices + 3 }, (_, n) => `c${n}`) }));
      const [whole] = h.history({ project: 'proj-a' }).entries;
      expect(whole!.text).toHaveLength(CHANNEL_BOUNDS.textBytes);
      expect(whole!.choices).toHaveLength(CHANNEL_BOUNDS.choices);
      expect(whole!.choices!.at(-1)).toBe(`c${CHANNEL_BOUNDS.choices - 1}`);
    });
  });

  describe('channel.history', () => {
    it('pages newest first by `before` and `limit`, the same time ordered by arrival; a `before` it no longer holds answers none', () => {
      for (let n = 0; n < 5; n++) h.channel.record(laneA({ src: `proj-a/mini/s1/${n}`, at: iso(NOW - (n < 3 ? 10_000 : 20_000)), text: `m${n}` }));
      const first = h.history({ project: 'proj-a', limit: 2 });
      expect(first.entries.map((entry) => entry.text)).toEqual(['m2', 'm1']);
      expect(first.more).toBe(true);
      const second = h.history({ project: 'proj-a', limit: 2, before: first.entries[1]!.id });
      expect(second.entries.map((entry) => entry.text)).toEqual(['m0', 'm4']);
      const last = h.history({ project: 'proj-a', limit: 2, before: second.entries[1]!.id });
      expect(last).toEqual({ entries: [expect.objectContaining({ text: 'm3' })], more: false });
      expect(h.history({ project: 'proj-a', before: '999999' })).toEqual({ entries: [], more: false });
      expect(h.history({ project: 'proj-none' })).toEqual({ entries: [], more: false });
    });

    it('holds a page to CHANNEL_BOUNDS.pageBytes of JSON whatever its limit, `more` exact, and pages on from its last', () => {
      // 40 entries at the text bound: 2.5 MiB, past a page's bytes long before its 200
      for (let n = 0; n < 40; n++) h.channel.record(laneA({ src: `proj-a/mini/s1/${n}`, at: iso(NOW - 40_000 + n * 1_000), text: `${n}:`.padEnd(CHANNEL_BOUNDS.textBytes, 'x') }));
      const bytes = (entries: HostEntry[]) => entries.reduce((sum, entry) => sum + Buffer.byteLength(JSON.stringify(entry)), 0);
      const seen: string[] = [];
      let before: string | undefined;
      for (;;) {
        const page = h.history({ project: 'proj-a', ...(before === undefined ? {} : { before }) });
        expect(page.entries.length).toBeGreaterThan(0);
        expect(bytes(page.entries)).toBeLessThanOrEqual(CHANNEL_BOUNDS.pageBytes);
        // the next entry would pass the bound: the page is as full as it may be
        if (page.more) expect(bytes(page.entries) + bytes(h.history({ project: 'proj-a', before: page.entries.at(-1)!.id, limit: 1 }).entries)).toBeGreaterThan(CHANNEL_BOUNDS.pageBytes);
        seen.push(...page.entries.map((entry) => entry.text.split(':')[0]));
        expect(page.more).toBe(seen.length < 40);
        if (!page.more) break;
        before = page.entries.at(-1)!.id;
      }
      expect(seen).toEqual(Array.from({ length: 40 }, (_, n) => String(39 - n)));
    });
  });
});
