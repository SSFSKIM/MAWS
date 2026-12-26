// Question sheet records for tests (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §E): a fixture of
// the pinned set seeded under a scratch sminos home, and a fixture's outcome staged for the stand-in door
// (test/support/fake-sminos-cli.mjs) to replay. The fixtures are read in place and never edited.
import { copyFileSync, cpSync, mkdirSync, readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SHEET_FIXTURES = join(__dirname, '../fixtures/sheet/set/fixtures');
export const FAKE_SMINOS = join(__dirname, 'fake-sminos-cli.mjs');

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
export const fixtureSession = (name: string): string => (readJson(join(SHEET_FIXTURES, name, 'case.json')) as { session: string }).session;

/**
 * The model this build's reader computes from one side of a fixture: the case's `show.<side>.json`, what a reader of the
 * set's version 6 prints (the hosted store's H4 made MAWS's reader one of version 4, the question sheet's C9 one of
 * version 6: a video's `changed`). A case new in version 4, 5 or 6 also publishes `earlier.<side>.json`, what a reader of
 * the version before computes from the same record, which no reader of this build is. Null where the side has no record.
 */
export function readerModel(name: string, side: 'before' | 'after'): unknown {
  return readJson(join(SHEET_FIXTURES, name, `show.${side}.json`));
}

/**
 * A seeded record: a fixture's `before` record under `<home>/sheet/`, its inbox cut to the offset its `state.json`
 * records. A fixture's `before` holds the inbox lines its step is about to apply; copied whole, those answers would
 * already stand queued. `as` seeds it as another session's record (its directory and its `state.json`'s `session`), so
 * one fixture can stand for two sessions of a launch. Answers the record's session. `files` (the question sheet's C9,
 * Track V): bytes written into the record by their path in it (`refs/<sha256>`, `videos/<sha256>`) before any reader sees
 * the record, so a file its state names is there when the state is.
 */
export function seedRecord(home: string, name: string, side: 'before' | 'after' = 'before', as?: string, edit?: (state: StoredState) => StoredState, files: Record<string, Buffer> = {}): string {
  const fixture = fixtureSession(name);
  const session = as ?? fixture;
  const from = join(SHEET_FIXTURES, name, side, 'sheet', fixture);
  const record = join(home, 'sheet', session);
  mkdirSync(join(home, 'sheet'), { recursive: true });
  // `edit` (the question sheet's C5, M5): the record is made whole beside its place, its `state.json` the edit's, and
  // moved there in one rename, so no reader sees the fixture's own state first
  const made = edit === undefined && Object.keys(files).length === 0 ? record : join(home, 'sheet', `${session}.seed`);
  cpSync(from, made, { recursive: true });
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(made, path)), { recursive: true });
    writeFileSync(join(made, path), bytes);
  }
  const state = readJson(join(made, 'state.json')) as StoredState & { inbox: { offset: number } };
  if (as !== undefined || edit !== undefined) writeFileSync(join(made, 'state.json'), JSON.stringify((edit ?? ((same: StoredState) => same))({ ...state, session })));
  const { inbox } = state;
  try {
    truncateSync(join(made, 'inbox.jsonl'), inbox.offset);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (made !== record) renameSync(made, record);
  return session;
}

/**
 * A fixture's `after` staged for the stand-in door: its `state.json`, and its own keys in inbox order (`keys.json`).
 * `as` stages it for a record `seedRecord` seeded as another session's (its `state.json`'s `session` that one's).
 */
export function stageOutcome(home: string, name: string, keys: readonly string[], as?: string): void {
  const fixture = fixtureSession(name);
  const next = join(home, 'sheet', `${as ?? fixture}.next`);
  mkdirSync(next, { recursive: true });
  const after = join(SHEET_FIXTURES, name, 'after', 'sheet', fixture, 'state.json');
  if (as === undefined) copyFileSync(after, join(next, 'state.json'));
  else writeFileSync(join(next, 'state.json'), JSON.stringify({ ...(readJson(after) as Record<string, unknown>), session: as }));
  writeFileSync(join(next, 'keys.json'), JSON.stringify(keys));
}

/**
 * The tool's own step to a fixture's `after` on a record `seedRecord` seeded from its `before` (the question sheet's C8,
 * M3: a keeper change, a fallback): the `after` inbox, of which the seeded one is a prefix, then its `state.json` by a
 * rename, so no reader sees the new state before its lines. `as` as for `seedRecord`.
 */
export function stepToAfter(home: string, name: string, as?: string): void {
  const fixture = fixtureSession(name);
  const session = as ?? fixture;
  const from = join(SHEET_FIXTURES, name, 'after', 'sheet', fixture);
  const record = join(home, 'sheet', session);
  copyFileSync(join(from, 'inbox.jsonl'), join(record, 'inbox.jsonl'));
  const temporary = join(record, '.state.step.json');
  writeFileSync(temporary, JSON.stringify({ ...(readJson(join(from, 'state.json')) as Record<string, unknown>), session }));
  renameSync(temporary, join(record, 'state.json'));
}

export type StoredState = { seq: number; nextId: number; questions: Record<string, unknown>[]; closed: Record<string, unknown> } & Record<string, unknown>;

/**
 * A step of the tool's own, done to a seeded record by a test: `edit` gives the record's next `state.json` (its `seq`
 * moved on here), which replaces the old one by a rename as the tool writes it, so no reader sees half of it. No fixture
 * of the pinned set has a question open on one side and added or withdrawn on the other; a test that needs one derives
 * it from a seeded record with these steps (`asked`, `withdrawn`), in the record's own shapes.
 */
export function rewriteState(home: string, session: string, edit: (state: StoredState) => StoredState): void {
  const file = join(home, 'sheet', session, 'state.json');
  const state = readJson(file) as StoredState;
  const temporary = join(home, 'sheet', session, '.state.rewrite.json');
  writeFileSync(temporary, JSON.stringify({ ...edit(state), seq: state.seq + 1 }));
  renameSync(temporary, file);
}

/** A question asked by a later call: the last question's shape, under the record's next id. */
export const asked = (question: string, at: string, callId: string) => (state: StoredState): StoredState => ({
  ...state,
  nextId: state.nextId + 1,
  questions: [...state.questions, { ...state.questions.at(-1), id: `q${state.nextId}`, revision: 1, question, askedAt: at, callId, references: [] }],
});

/** An open question withdrawn: out of `questions`, into `closed` as `withdrawn`. */
export const withdrawn = (id: string, at: string) => (state: StoredState): StoredState => {
  const { asker, header, question, revision } = state.questions.find((q) => q.id === id) as { asker: unknown; header?: string; question: string; revision: number };
  return { ...state, questions: state.questions.filter((q) => q.id !== id), closed: { ...state.closed, [id]: { asker, at, ...(header !== undefined && { header }), how: 'withdrawn', question, revision } } };
};

type Asker = 'main' | { agentId: string; name: string };
type Stored = { id: string; asker: Asker; header?: string; question: string; revision: number; options: { label: string }[] };
const take = (state: StoredState, id: string) => state.questions.find((q) => q.id === id) as unknown as Stored;
const closing = (state: StoredState, id: string, entry: Record<string, unknown>): StoredState => {
  const { asker, header, question, revision } = take(state, id);
  return { ...state, questions: state.questions.filter((q) => q.id !== id), closed: { ...state.closed, [id]: { asker, ...(header !== undefined && { header }), question, revision, ...entry } } };
};

/** Every open question made the main conversation's, asked by the one call `callId` (a call that asked them together). */
export const oneCall = (callId: string) => (state: StoredState): StoredState => ({ ...state, questions: state.questions.map((q) => ({ ...q, callId, asker: 'main' })) });

/** An open question rewritten by its asker: its next revision, in new words. */
export const revised = (id: string, question: string) => (state: StoredState): StoredState => ({
  ...state,
  questions: state.questions.map((q) => (q.id === id ? { ...q, question, revision: (q.revision as number) + 1 } : q)),
});

/** An open question answered with `picks` (its labels) and delivered: out of `questions`, into `closed` with its receipt. */
export const closedAnswered = (id: string, picks: string[], key: string, at: string) => (state: StoredState): StoredState => {
  const { options } = take(state, id);
  const places = picks.map((pick) => options.findIndex((option) => option.label === pick) + 1);
  return closing(state, id, { how: 'answered', at, key, places, receipt: picks.join(', ') });
};

/** How a question closes under sminos of the set's version 7 (`closedWhole`): dismissed, withdrawn, or answered with this. */
export type WholeOutcome = 'dismissed' | 'withdrawn' | { picks?: string[]; text?: string; images?: string[]; at?: string };

/**
 * An open question closed as sminos closes one from the set's version 7 on (the question sheet's C11; its §3, "A closed
 * question is kept whole"), its outcome delivered: `closed/<id>.json`, the question as the record held it with its answer,
 * written before the state that names the closing, whose own entry keeps the short form: the question's first 200
 * characters and, for an answer, the receipt and the line the model was told.
 */
export function closeWhole(home: string, session: string, id: string, at: string, outcome: WholeOutcome): void {
  const record = join(home, 'sheet', session);
  const question = take(readJson(join(record, 'state.json')) as StoredState, id);
  const how = typeof outcome === 'string' ? outcome : 'answered';
  const key = `maws-closed-${id}`;
  const { picks = [], text = '', images = [], at: given = at } = typeof outcome === 'string' ? {} : outcome;
  mkdirSync(join(record, 'closed'), { recursive: true });
  writeFileSync(join(record, 'closed', `${id}.json`), JSON.stringify({ v: 1, id, how, at, question, ...(how === 'answered' && { answer: { key, picks, text, images, at: given, by: 'maws' } }) }));
  const start = [...question.question].slice(0, 200).join('');
  const told = picks.length > 0 ? `${picks.join(', ')}.${text === '' ? '' : ` Their text: ${JSON.stringify(text)}`}` : `their text: ${JSON.stringify(text)}`;
  const answered = { key, places: picks.map((pick) => question.options.findIndex((option) => option.label === pick) + 1), receipt: picks.length > 0 ? picks.join(', ') : [...text].slice(0, 80).join(''), answer: [...`${JSON.stringify(question.question)} → ${told}`].slice(0, 2000).join('') };
  rewriteState(home, session, (state) => closing(state, id, { how, at, question: start, ...(how === 'answered' && answered), ...(how !== 'withdrawn' && { deliveredAt: at }) }));
}

/**
 * An open question answered with `picks` and applied by the tool (the question sheet's C5, M5), not yet delivered: closed
 * with its receipt as `closedAnswered` closes it, and its outcome pending for the main conversation, in the record's
 * shape (the pinned set's `two-surfaces` `after`), by `by` and accepted at `at`.
 */
export const applied = (id: string, picks: string[], key: string, at: string, by: 'page' | 'maws' | 'desk' | 'cli') => (state: StoredState): StoredState => {
  const { asker, header, question, revision, options, askedAt, multiSelect } = take(state, id) as Stored & { askedAt: string; multiSelect: boolean };
  const snapshot = { askedAt, asker, ...(header !== undefined && { header }), multiSelect, options: options.map((option) => option.label), question };
  const outcome = { key, id, kind: 'answer', revision, by, at, acceptedAt: at, recipient: 'main', taken: false, acrossStop: false, images: [], picks, text: '', question: snapshot };
  return { ...closedAnswered(id, picks, key, at)(state), pending: [...(state.pending as unknown[]), outcome] };
};

/**
 * A pending outcome delivered by the tool (the question sheet's C5: its envelope landed in the main conversation): out
 * of `pending`, its question's `closed` entry stamped `deliveredAt`, as the pinned set's `delivered-mixed` shows.
 */
export const delivered = (key: string, at: string) => (state: StoredState): StoredState => {
  const pending = state.pending as { key: string; id: string }[];
  const { id } = pending.find((outcome) => outcome.key === key)!;
  return { ...state, pending: pending.filter((outcome) => outcome.key !== key), closed: { ...state.closed, [id]: { ...(state.closed[id] as Record<string, unknown>), deliveredAt: at } } };
};

/** An open question dismissed by the person and delivered: into `closed` as `dismissed`. */
export const closedDismissed = (id: string, key: string, at: string) => (state: StoredState): StoredState => closing(state, id, { how: 'dismissed', at, key });
