// The hosted store's fixtures (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, Interfaces): the records,
// lists, calls and answers both sides of the store read, and the transcripts of the failures they must agree on. The
// hub's suites play the machine from them and the machine's suites the hub. Built with the package's own digest, so a
// fixture cannot disagree with it; `STORE_PINNED` is one digest computed outside the package, which holds the function.
// A press needs a signature, so the transcripts that hand one take it from the caller (`pressTranscripts`).
import { recordDigest, whoseDigest, type StoreEnvelope, type StoreRecord, type StoreStub, type StoreWhose } from '../src/store.ts';
import type { PressAnswer, StoreAnswersAnswer, StoreAnswersCall, StorePressesAnswer } from '../src/store-answer.ts';
import type { StoredPress } from '../src/store-press.ts';
import { STORE_PATHS, streamDigest, type StoreList, type StoreListAnswer, type StoreRecordsAnswer, type StoreRecordsCall, type StoreRefused, type StoreStatus } from '../src/store-sync.ts';
import {
  shownStreamDigest,
  type StoreFeedFrame,
  type StoreIndex,
  type StoreMachines,
  type StoreMark,
  type StoreMarkCall,
  type StoreMemberRefused,
  type StorePressSummary,
  type StorePressView,
  type StorePush,
  type StorePushCall,
  type StoreRead,
  type StoreRecordsRead,
  type StoreRecordsReadAnswer,
  type StoreStreamRead,
  type StoreWaiting,
} from '../src/store-member.ts';
import type { StoreChallenge, StoreSession, StoreSessionClaim } from '../src/store-session.ts';

export const STORE_ORG = 'org-store';
export const STORE_MACHINE = 'mref-store-0000001';
export const STORE_OWNER = 'a'.repeat(32);
export const STORE_OTHER = 'b'.repeat(32);
const SESSION = '5e0c1f2a-1111-4111-8111-111111111111';
const PROJECT = '7a1d2c3b-2222-4222-8222-222222222222';
const WRITER = `mini/${SESSION}`;
const FILE = 'c'.repeat(64);

const machine: StoreWhose = { of: 'machine' };
const session: StoreWhose = { of: 'session', session: SESSION, project: PROJECT, owners: [STORE_OWNER] };

const record = (envelope: StoreEnvelope, body: Record<string, unknown>): StoreRecord => ({ envelope, body });

const task = record(
  { v: 1, kind: 'task', id: 't-0001', whose: machine, lapses: null, bytes: [], notice: { id: 'task-t-0001-r3', line: 'Review the pull request' } },
  { title: 'Review the pull request', revision: 3, state: 'open' },
);
const closed = record(
  { v: 1, kind: 'task', id: 't-0002', whose: machine, lapses: '2026-12-31T09:00:00.000Z', bytes: [{ sha256: FILE, size: 2048, type: 'image/png' }] },
  { title: 'Check the recording', revision: 5, state: 'done' },
);
const question = record(
  { v: 1, kind: 'question', id: SESSION, whose: session, lapses: null, bytes: [], notice: { id: 'q3', line: 'Which branch ships?' } },
  { keeper: SESSION, generation: 1, questions: [{ id: 'q3', revision: 1, header: 'Which branch ships?' }] },
);
const message = record(
  { v: 1, kind: 'message', id: `${PROJECT}/${WRITER}/41`, stream: { project: PROJECT, writer: WRITER, seq: 41 }, whose: session, lapses: '2027-01-02T09:00:00.000Z', bytes: [] },
  { text: 'The build is green.', at: '2026-12-03T09:00:00.000Z' },
);
const stub: StoreStub = { stub: 'too-large', title: 'A task with four hundred comments', state: 'open' };

/** The digest of `STORE_FIXTURES.task` and the length of its canonical text, computed outside the package. */
export const STORE_PINNED = { digest: 'c813d0cbe62a6b1248a2e211f9bae76567f00fd56b0bd7884d21d113dbc10a23', bytes: 235, machineWhose: '3881c94d9d7d90ae294803b6eeba50a722805f464d753225a84911e3236d29cd' } as const;

const status: StoreStatus = { on: true, readOnly: false, set: 7, private: [{ owners: [STORE_OWNER], count: 2, notices: ['private-0001'] }] };
/** H5: the same status saying what waits, as a machine says it to a hub whose welcome lists `store-waits`. */
const statusWaits: StoreStatus = { ...status, waits: [{ owners: [STORE_OWNER], count: 3 }] };
const entry = (r: StoreRecord) => ({ id: r.envelope.id, digest: recordDigest(r.envelope, r.body), whose: whoseDigest(r.envelope.whose) });

const wholeList: Extract<StoreList, { form: 'whole' }> = { v: 1, link: 12, list: 1, kind: 'task', status, form: 'whole', entries: [entry(task), entry(closed)] };
const streamList: Extract<StoreList, { form: 'streams' }> = {
  v: 1,
  link: 12,
  list: 2,
  kind: 'message',
  status: { on: true, readOnly: false, set: null, private: [] },
  form: 'streams',
  streams: [{ project: PROJECT, writer: WRITER, whose: whoseDigest(session), from: 30, to: 41, count: 4, digest: streamDigest([30, 33, 38, 41]) }],
};
const wholeAnswer: Extract<StoreListAnswer, { form: 'whole' }> = { v: 1, link: 12, list: 1, kind: 'task', form: 'whole', want: ['t-0001', 't-0002'] };
const streamAnswer: Extract<StoreListAnswer, { form: 'streams' }> = { v: 1, link: 12, list: 2, kind: 'message', form: 'streams', want: [{ project: PROJECT, writer: WRITER, after: 38, held: 3 }] };
const recordsCall: StoreRecordsCall = { v: 1, link: 12, list: 1, kind: 'task', records: [task, closed] };
const recordsAnswer: StoreRecordsAnswer = {
  v: 1,
  link: 12,
  list: 1,
  kind: 'task',
  records: [
    { id: 't-0001', taken: true, digest: recordDigest(task.envelope, task.body), lacks: [] },
    { id: 't-0002', taken: true, digest: recordDigest(closed.envelope, closed.body), lacks: [FILE] },
  ],
};

export const STORE_FIXTURES = {
  session: SESSION,
  project: PROJECT,
  writer: WRITER,
  file: FILE,
  task,
  closed,
  question,
  message,
  stub,
  status,
  statusWaits,
  wholeList,
  streamList,
  wholeAnswer,
  streamAnswer,
  recordsCall,
  recordsAnswer,
  bytesAnswer: { v: 1, sha256: FILE, size: 2048 },
} as const;

/** One exchange of a transcript: the machine's call and what the hub answers it. `call` names a key of `STORE_PATHS`,
 * with `bytes-put` for a file's upload, whose body is the file and is left out. */
export type StoreStep = {
  call: keyof typeof STORE_PATHS | 'bytes-put';
  note: string;
  body?: unknown;
  status: number;
  answer: unknown;
};
export type StoreTranscript = { name: string; about: string; steps: StoreStep[] };

const refused = (error: StoreRefused['error']): StoreRefused => ({ error });
const later: StoreList = { ...wholeList, list: 3, entries: [entry(task)] };

/** The three transcripts that hand no press. */
export const STORE_TRANSCRIPTS: StoreTranscript[] = [
  {
    name: 'a list answered twice',
    about: 'The answer to a list is lost. The machine sends the same list again and is answered again, from what the hub lacks at that moment; the same number with other content is refused.',
    steps: [
      { call: 'list', note: 'the list; its answer is lost on the way', body: wholeList, status: 200, answer: wholeAnswer },
      { call: 'list', note: 'the same list again: answered again, the same', body: wholeList, status: 200, answer: wholeAnswer },
      { call: 'records', note: 'one of the two records it wants', body: { ...recordsCall, records: [task] }, status: 200, answer: { ...recordsAnswer, records: [recordsAnswer.records[0]] } },
      { call: 'list', note: 'the same list once more, after a restart: answered from what is lacked now', body: wholeList, status: 200, answer: { ...wholeAnswer, want: ['t-0002'] } },
      { call: 'list', note: 'the same number with other content', body: { ...wholeList, entries: [entry(task)] }, status: 409, answer: refused('list-reused') },
    ],
  },
  {
    name: 'a record sent for an older list',
    about: 'A newer list dropped a record while its upload was on the way. The upload names the older list and is refused, so it cannot put the record back.',
    steps: [
      { call: 'list', note: 'the first list names two tasks', body: wholeList, status: 200, answer: wholeAnswer },
      { call: 'list', note: 'a newer list names one', body: later, status: 200, answer: { ...wholeAnswer, list: 3, want: ['t-0001'] } },
      { call: 'records', note: 'the dropped task, sent for the first list', body: { ...recordsCall, records: [closed] }, status: 409, answer: refused('stale-list') },
      { call: 'list', note: 'a list numbered below the last taken', body: { ...wholeList, list: 2 }, status: 409, answer: refused('stale-list') },
    ],
  },
  {
    name: 'a call under an older link',
    about: 'The machine reconnected: its link is 13. A list still on the way from link 12 is refused, and so are the records that would answer it.',
    steps: [
      { call: 'list', note: 'the present link', body: { ...wholeList, link: 13 }, status: 200, answer: { ...wholeAnswer, link: 13 } },
      { call: 'list', note: 'a list of the link before', body: { ...wholeList, list: 9 }, status: 409, answer: refused('stale-link') },
      { call: 'records', note: 'records naming the link before', body: recordsCall, status: 409, answer: refused('stale-list') },
      { call: 'bytes-put', note: 'a file no held record lacks', status: 409, answer: refused('not-wanted') },
    ],
  },
];

/**
 * The two transcripts that hand a press: an answer whose confirmation is lost, and a press handed twice. `stored` is one
 * press as the hub hands it, and `receipt` what its door answered.
 */
export function pressTranscripts(stored: StoredPress, receipt: Record<string, unknown>): StoreTranscript[] {
  const key = stored.press.key;
  const ask = { v: 1, after: null };
  const handed: StorePressesAnswer = { v: 1, presses: [stored], more: false };
  const none: StorePressesAnswer = { v: 1, presses: [], more: false };
  const answer: PressAnswer = { v: 1, key, at: '2026-12-03T09:05:00.000Z', part: 'receipt', receipt };
  const call: StoreAnswersCall = { v: 1, answers: [answer] };
  const confirmed: StoreAnswersAnswer = { v: 1, confirmed: [{ key, part: 'receipt' }], gone: [] };
  return [
    {
      name: 'an answer not confirmed',
      about: 'The confirmation of an answer is lost. The machine sends the same answer again; the hub keeps the first and confirms again. An answer for a press the hub no longer holds is named gone.',
      steps: [
        { call: 'presses', note: 'the press is handed', body: ask, status: 200, answer: handed },
        { call: 'answers', note: 'the answer; its confirmation is lost on the way', body: call, status: 200, answer: confirmed },
        { call: 'answers', note: 'the same answer again', body: call, status: 200, answer: confirmed },
        { call: 'presses', note: 'no press is left', body: ask, status: 200, answer: none },
        { call: 'answers', note: 'a week and more later the hub has let the press go', body: call, status: 200, answer: { v: 1, confirmed: [], gone: [{ key, part: 'receipt' }] } },
      ],
    },
    {
      name: 'a press handed twice',
      about: 'The link drops while the door applies the press. On the next link the same press is handed again; the machine finds its key and answers what the door first answered.',
      steps: [
        { call: 'presses', note: 'the press is handed; the link drops before its answer', body: ask, status: 200, answer: handed },
        { call: 'presses', note: 'handed again, the same press', body: ask, status: 200, answer: handed },
        { call: 'answers', note: 'the first answer, once', body: call, status: 200, answer: confirmed },
        { call: 'presses', note: 'no press is left', body: ask, status: 200, answer: none },
      ],
    },
  ];
}

// ---- Z4: what a member reads (store-member.ts, store-session.ts) -------------------------------------------------

const read = (r: StoreRecord): StoreRead => ({ envelope: r.envelope, body: r.body, digest: recordDigest(r.envelope, r.body) });
const CHALLENGE = 'A'.repeat(43);
const KEY = '00000000-0000-4000-8000-000000000001';

const machines: StoreMachines = { v: 1, machines: [{ ref: STORE_MACHINE, name: 'mini', store: true }] };
const index: StoreIndex = {
  v: 1,
  machine: STORE_MACHINE,
  heard: '2026-12-03T09:00:00.000Z',
  silent: false,
  kinds: [
    { kind: 'task', listed: '2026-12-03T09:00:00.000Z', status: { on: true, readOnly: false, set: 7 }, private: 2, form: 'whole', records: [{ id: 't-0001', digest: recordDigest(task.envelope, task.body) }] },
    {
      kind: 'message',
      listed: '2026-12-03T09:00:00.000Z',
      status: { on: true, readOnly: false, set: null },
      private: 0,
      form: 'streams',
      streams: [{ project: PROJECT, writer: WRITER, session: SESSION, from: 41, to: 41, count: 1, digest: shownStreamDigest([{ seq: 41, digest: recordDigest(message.envelope, message.body) }]), mark: 41 }],
    },
  ],
  presses: [{ key: KEY, kind: 'task', record: 't-0001', recorded: '2026-12-03T09:00:01.000Z', state: 'answered', parts: 1 }],
};
const pressSummary: StorePressSummary = index.presses[0];
const pressView: StorePressView = { fate: { key: KEY, state: 'waiting' }, kind: 'task', record: 't-0001', recorded: '2026-12-03T09:00:01.000Z' };
/** The same press as its presser reads it while it waits or is handed: with its lines. */
const pressViewLines: StorePressView = { ...pressView, lines: [{ key: 'line-0001', v: 1, act: 'done', task: 't-0001', revision: 3, text: '', wake: null }] };
const recordsRead: StoreRecordsRead = { v: 1, kind: 'task', ids: ['t-0001', 't-0002'] };
const recordsReadAnswer: StoreRecordsReadAnswer = { v: 1, records: [read(task)], rest: ['t-0002'] };
const streamRead: StoreStreamRead = { v: 1, records: [read(message)], more: false };
const markCall: StoreMarkCall = { v: 1, kind: 'message', project: PROJECT, writer: WRITER, seq: 41 };
const mark: StoreMark = { v: 1, seq: 41 };
const pushCall: StorePushCall = { v: 1, endpoint: 'https://push.test/endpoint-1', keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) }, kinds: ['task', 'question'] };
const feedStore: StoreFeedFrame = { t: 'store', machine: STORE_MACHINE, kinds: ['task'] };
const feedPress: StoreFeedFrame = { t: 'press', machine: STORE_MACHINE, key: KEY };
const pushNotice: StorePush = { v: 1, store: 'notice', machine: STORE_MACHINE, name: 'mini', kind: 'question', record: SESSION, notice: 'q3', line: 'Which branch ships?', session: SESSION };
const pushPrivate: StorePush = { v: 1, store: 'private', machine: STORE_MACHINE, name: 'mini', kind: 'question', count: 2 };
/** H5: a message's push, naming the thread that wrote it and what waits on the member it goes to. */
const pushMessage: StorePush = {
  v: 1,
  store: 'notice',
  machine: STORE_MACHINE,
  name: 'mini',
  kind: 'message',
  record: message.envelope.id,
  notice: 'bold-italic',
  line: 'Can I push to main?',
  session: SESSION,
  alias: 'release-train',
  waiting: 5,
};
const waiting: StoreWaiting = { v: 1, waiting: 5 };
const memberRefused: StoreMemberRefused = { error: 'press-refused', message: 'the press is not proven', refusal: 'not-proven', detail: 'expired' };
const challenge: StoreChallenge = { v: 1, challenge: CHALLENGE, expires: '2026-12-03T09:02:00.000Z' };
const sessionClaim: StoreSessionClaim = { v: 1, org: STORE_ORG, member: STORE_OWNER, challenge: CHALLENGE, origin: 'https://site.test' };
const signedIn: StoreSession = { v: 1, member: STORE_OWNER, device: 'dev-browser', until: '2027-01-02T09:00:00.000Z' };

/** One taken value of each shape a member's routes carry (Z4). A sign-in's call, a request's proof and a press need a
 * signature, so a suite makes them with `StoreSigner`. */
export const STORE_MEMBER_FIXTURES = {
  machines,
  index,
  pressSummary,
  pressView,
  pressViewLines,
  read: read(task),
  recordsRead,
  recordsReadAnswer,
  streamRead,
  markCall,
  mark,
  pushCall,
  feedStore,
  feedPress,
  pushNotice,
  pushPrivate,
  pushMessage,
  waiting,
  memberRefused,
  challenge,
  sessionClaim,
  session: signedIn,
} as const;
