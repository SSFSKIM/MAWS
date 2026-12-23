// The Task Board's pin (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, M1): the published set,
// copied whole from doperpowers' merge commit, is the set its provenance names and no byte of it has moved; every
// example and every door step of it reads under MAWS's model; and the check a line passes before the door is handed it
// refuses every line the pin says the door refuses, and takes every line a surface may send. The Task Board's B6 (M2,
// docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25) moved the pin to the set's version 6: a
// reader's `set`, a task's `updatedAt` and `reopens`, an outcome's `form`, and the door's `reopen`, whose verdicts the
// model reads apart from every other act's (BoardReopenVerdictSchema). The Task Board's B7 (M2,
// docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32) moved it to the set's version 7: a task's, a
// comment's and an outcome's `files`, a comment's `wordless`, a line's files, the door's `file-missing` (read apart, as a
// reopen's verdict is) and `sminos task stage`'s answer. The Task Board's B8 (M2,
// docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41) moved it to the set's version 8: a task's and an outcome's
// `deferred`, a waiting row's, and the door's `defer` and `undefer`, whose verdicts the model reads apart
// (BoardDeferVerdictSchema), a `defer`'s `until` held to a day the calendar has. B8's M5 (§46) moved it to the set's
// version 9: a closing's `by` and `dismissed`, an outcome's and a waiting row's `by`, a task's `closings`, and the door's
// `dismiss`, whose verdicts the model reads apart (BoardDismissVerdictSchema). The Task Board's B10 (M2,
// docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T11) and B9 (M2,
// docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51) moved it to the set's version 11: B10's version 10
// (an outcome's `delivery` on every reader, a sent notice's `event`, which MAWS reads none of) and B9's 11 (a task's and
// an agent's comment's `links`, the records of the linked copies, read as the pin's readers read them, and the table of
// the writer's reading, `examples/links.json`, which R/task-board/links-table.test.tsx holds MAWS's own reading to).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lineText, readLine, readTellLine } from './lines';
import { actedAt, BoardActLineSchema, BoardClosingEntrySchema, BoardDeferVerdictSchema, BoardDismissVerdictSchema, BoardFileMissingSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardStagedSchema, BoardTaskSchema, BoardTellLineSchema, BoardUndeferStaleSchema, BoardVerdictSchema, BoardWaitingSchema, deferralShown, isDeferred, readNamesDeferral, readTakesLinks, SET_DEFERS, SET_DISMISS, SET_FILES, SET_LINKS, SET_PRESSED, SET_REOPENS, setNamesDeferral, setTakesDefer, setTakesDismiss, setTakesFiles, setTakesLinks, setTakesReopen } from './model';

const PIN = join(__dirname, '../../../test/fixtures/task-board');
const SET = join(PIN, 'set');

function filesOf(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(SET, path), 'utf8'));

// The set's README: the SHA-256 of the lines `<sha256>  <path>\n` of every file but MANIFEST.json, sorted by path.
function digestOf(root: string): string {
  const lines = filesOf(root)
    .filter((path) => path !== 'MANIFEST.json')
    .map((path) => `${sha256(readFileSync(join(root, path)))}  ${path}\n`);
  return sha256(lines.join(''));
}

interface Case {
  name: string;
  argv: string[];
  stdin: string | null;
  stdout: string;
}
const cases: Case[] = readdirSync(join(SET, 'fixtures'))
  .sort()
  .map((name) => readJson(`fixtures/${name}/case.json`) as Case);
const doorSteps = cases.filter((step) => step.argv.join(' ') === 'task act');
// A door line as a surface writes it: the pin's, less the `press` the machine that hands it on adds, last (H8's T7)
const PRESS = /,"press":\{"at":"[^"]*"\}(?=\}$)/;
const surfaceText = (text: string): string => text.replace(PRESS, '');
const unpressed = <T extends object>(line: T): T => Object.fromEntries(Object.entries(line).filter(([name]) => name !== 'press')) as T;
const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '');
// A verdict under the schema its act is read by: a reopen's apart from every other act's, a defer's and an undefer's
// apart (B8), an undefer's `stale` apart from those (H8), a dismiss's apart (B8's M5), and a `file-missing` apart too
const verdictSchemaOf = (verdict: unknown) => {
  const { act } = verdict as { act?: unknown };
  if (act === 'undefer' && (verdict as { verdict?: unknown }).verdict === 'stale') return BoardUndeferStaleSchema;
  if (act === 'reopen') return BoardReopenVerdictSchema;
  if (act === 'defer' || act === 'undefer') return BoardDeferVerdictSchema;
  if (act === 'dismiss') return BoardDismissVerdictSchema;
  return (verdict as { reason?: unknown }).reason === 'file-missing' ? BoardFileMissingSchema : BoardVerdictSchema;
};

describe('the pin of the Task Board’s set', () => {
  const manifest = readJson('MANIFEST.json') as { version: number; digest: string; files: Record<string, string> };
  const digest = digestOf(SET);
  const provenance = readFileSync(join(PIN, 'PROVENANCE.md'), 'utf8');

  it('recomputes to the manifest’s digest', () => {
    expect(digest).toBe(manifest.digest);
  });

  it('is the copy its provenance names, of the set version it names', () => {
    expect({ provenance: provenance.match(/\b[0-9a-f]{64}\b/g) }).toEqual({ provenance: [digest] });
    // The provenance's row names the set's version in the cell before the digest's.
    const row = /\|\s*(\d+)\s*\|\s*`[0-9a-f]{64}`\s*\|/.exec(provenance);
    expect(Number(row?.[1])).toBe(manifest.version);
  });

  it('holds exactly the files its manifest lists, each with its listed hash', () => {
    const held = filesOf(SET).filter((path) => path !== 'MANIFEST.json');
    expect(held).toEqual(Object.keys(manifest.files).sort());
    for (const path of held) expect(sha256(readFileSync(join(SET, path))), path).toBe(manifest.files[path]);
  });
});

describe('the pin’s examples under the model', () => {
  it('reads the readers’ examples: list, show and waiting', () => {
    expect(BoardSnapshotSchema.safeParse(readJson('examples/list.json')).error).toBeUndefined();
    expect(BoardShownSchema.safeParse(readJson('examples/show.json')).error).toBeUndefined();
    expect(BoardWaitingSchema.safeParse(readJson('examples/waiting.json')).error).toBeUndefined();
  });

  it('keeps the project’s name the reader gives, on a task and on its target', () => {
    const list = BoardSnapshotSchema.parse(readJson('examples/list.json'));
    expect(list.tasks.map((task) => [task.id, task.project_name, task.target.project_name])).toEqual([
      ['t1', 'web-console', 'web-console'],
      ['t2', null, 'web-console'],
      ['t3', 'web-console', 'web-console'],
      ['t4', 'web-console', 'web-console'],
      ['t5', 'web-console', 'web-console'],
      ['t6', 'web-console', 'web-console'],
    ]);
  });

  it('is the set at version 12, whose readers say so: `set` on list, show and waiting, read as taking a reopen, files, a deferral, a dismissal, linked copies and a deferral’s name', () => {
    expect((readJson('MANIFEST.json') as { version: number }).version).toBe(SET_PRESSED);
    expect([SET_REOPENS < SET_FILES, SET_FILES < SET_DEFERS, SET_DEFERS < SET_DISMISS, SET_DISMISS < SET_LINKS, SET_LINKS < SET_PRESSED]).toEqual([true, true, true, true, true]);
    const sets = [BoardSnapshotSchema.parse(readJson('examples/list.json')).set, BoardShownSchema.parse(readJson('examples/show.json')).set, BoardWaitingSchema.parse(readJson('examples/waiting.json')).set];
    expect(sets).toEqual([12, 12, 12]);
    expect(sets.every(setTakesReopen)).toBe(true);
    expect(sets.every(setTakesFiles)).toBe(true);
    expect(sets.every(setTakesDefer)).toBe(true);
    expect(sets.every(setTakesDismiss)).toBe(true);
    expect(sets.every(setTakesLinks)).toBe(true);
    expect(sets.every(setNamesDeferral)).toBe(true);
  });

  it('reads the example store’s tasks and outcomes under the model’s fields, every value of `send` among them, and its kept verdicts', () => {
    // The store is what the readers print a task from, less the reader's own fields; MAWS reads no store itself.
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    const state = readJson('examples/state.json') as { tasks: Record<string, unknown>; applied: Record<string, { verdict: unknown }> };
    const sends = new Set<string | null>();
    for (const [id, stored] of Object.entries(state.tasks)) {
      const task = StoredTask.safeParse(stored);
      expect(task.error, id).toBeUndefined();
      for (const outcome of task.data?.outcomes ?? []) sends.add(outcome.send?.state ?? null);
    }
    expect([...sends].sort()).toEqual(['due', 'none', 'sent', null].sort());
    for (const [key, kept] of Object.entries(state.applied)) expect(verdictSchemaOf(kept.verdict).safeParse(kept.verdict).error, key).toBeUndefined();
  });

  it('reads every verdict of the examples, a reopen’s under its own schema, and nothing of a reopen’s verdict is dropped', () => {
    const verdicts = readJson('examples/verdicts.json') as { act: string }[];
    for (const verdict of verdicts) expect(verdictSchemaOf(verdict).safeParse(verdict).error, JSON.stringify(verdict)).toBeUndefined();
    const reopens = verdicts.filter((verdict) => verdict.act === 'reopen');
    expect(reopens.map((verdict) => BoardReopenVerdictSchema.parse(verdict))).toEqual(reopens);
    // every answer §23 gives a reopen, each in the examples
    expect(reopens.map((verdict) => ('reason' in verdict ? verdict.reason : (verdict as unknown as { verdict: string }).verdict)).sort()).toEqual(['applied', 'key-reused', 'open', 'stale', 'too-many-open', 'unknown']);
    // and none of them is a verdict of another act: the union every other verdict is read by is not changed (W12)
    for (const verdict of reopens) expect(BoardVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(false);
  });

  it('takes every line of the examples a surface may send, and not the `shown` or the `tell`, which are a deliverer’s', () => {
    const acts = new Set<string>();
    for (const pinned of readJson('examples/lines.json') as { act: string; press?: unknown }[]) {
      // the pressed time is the machine's to add (H8): a surface's line holds none, and is the pin's in all else
      const { press, ...line } = pinned;
      if (press !== undefined) expect(BoardActLineSchema.safeParse(pinned).success, JSON.stringify(pinned)).toBe(false);
      const text = JSON.stringify(line);
      const deliverers = line.act === 'shown' || line.act === 'tell';
      acts.add(line.act);
      expect(BoardActLineSchema.safeParse(line).success, text).toBe(!deliverers);
      if (deliverers) expect(readLine(text), text).toBeNull();
      // The example is written with its members sorted; the line a surface sends is §3's order.
      else expect(readLine(lineText(BoardActLineSchema.parse(line))), text).toEqual(line);
    }
    expect([...acts].sort()).toEqual(['comment', 'decline', 'defer', 'dismiss', 'done', 'reopen', 'seen', 'shown', 'tell', 'undefer']);
  });

  it('keeps the fields of the set’s later versions where MAWS reads them: `retold`, a due sending’s `seq`, a waiting row’s `shown`, a `tell`’s verdicts', () => {
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect(shown.task.outcomes.map((outcome) => outcome.retold)).toEqual([null, null]);
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.every((row) => row.shown !== undefined && row.retold !== undefined)).toBe(true);
    expect(waiting.waiting.flatMap((row) => (row.send?.state === 'due' ? [row.send.seq] : []))).toEqual([20]);
    const tells = (readJson('examples/verdicts.json') as { act: string }[]).filter((verdict) => verdict.act === 'tell');
    expect(tells.map((verdict) => BoardVerdictSchema.parse(verdict))).toEqual(tells); // nothing of a `tell`'s verdict is dropped
    expect(tells.map((verdict) => ('reason' in verdict ? verdict.reason : 'applied')).sort()).toEqual(['applied', 'applied', 'not-addressable', 'not-running', 'not-target']);
  });

  it('keeps the fields of the set’s version 6 where MAWS reads them: a reader’s `set`, a task’s `updatedAt` and `reopens`, an outcome’s `form`', () => {
    const list = BoardSnapshotSchema.parse(readJson('examples/list.json'));
    expect(list.tasks.map((task) => [task.id, task.updatedAt, task.reopens?.length])).toEqual([
      ['t1', '2026-11-27T16:10:00.000Z', 0],
      ['t2', '2026-11-27T16:05:00.000Z', 0],
      ['t3', '2026-11-27T16:10:00.000Z', 1],
      ['t4', '2026-11-27T16:20:00.000Z', 0],
      ['t5', '2026-11-27T16:25:00.000Z', 0],
      ['t6', '2026-11-27T16:35:00.000Z', 0],
    ]);
    const reopens = (readJson('examples/list.json') as { tasks: { reopens: unknown[] }[] }).tasks[2]!.reopens;
    expect(list.tasks[2]!.reopens).toEqual(reopens); // the reopen and the closing it undid, a withdrawal's reason with it
    expect(list.tasks[2]!.reopens?.[0]?.was).toMatchObject({ how: 'withdrawn', text: 'not needed after all' });
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect([shown.set, shown.task.outcomes.map((outcome) => outcome.form)]).toEqual([12, [3, 3]]);
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.every((row) => row.form !== undefined)).toBe(true);
  });

  it('refuses every line of examples/rejected.json as the text it is: a fraction, an exponent, a lone surrogate, a reopen’s among them', () => {
    const rejected = readJson('examples/rejected.json') as { line: string; why: string }[];
    expect(rejected.filter(({ line }) => line.includes('"act":"reopen"')).length).toBeGreaterThan(0);
    for (const { line, why } of rejected) expect(readLine(line), why).toBeNull();
  });

  it('refuses every line of examples/invalid.json, a line the schema itself refuses: a reopen with a wake or files, a line with files of no form', () => {
    const invalid = readJson('examples/invalid.json') as { line: string; why: string }[];
    expect(invalid.map(({ why }) => why).sort()).toEqual([
      'a comment with no words and no files',
      'a decline with no words and a file',
      'a defer with files',
      'a defer with no until',
      'a dismiss with a wake',
      'a dismiss with files',
      'a dismiss with no revision',
      'a done whose file entry has more than an id and a name',
      "a done whose file's id is not 64 lower-case hex",
      "a done whose file's name has a slash",
      'a done with files empty',
      'a done with nine files',
      'a reopen with a wake',
      'a reopen with files',
      'a reopen with no revision',
      'a seen with files',
      'an undefer with a revision',
      'a done whose press is a bare time',
      'a done whose press is null',
      'a done whose press has no at',
      'a done whose press has more than at',
      'a done pressed at a time with no milliseconds',
      'a shown with a press',
      'a tell with a press',
      'a done that names a deferral',
      'a dismiss that names a deferral',
      "a defer whose deferral is no outcome's key",
      'an undefer whose deferral is an object',
    ].sort());
    for (const { line, why } of invalid) {
      expect(readLine(line), why).toBeNull();
      expect(BoardActLineSchema.safeParse(JSON.parse(line)).success, why).toBe(false);
    }
  });
});

// B7's §32: the set's version 7 as MAWS reads it
describe('the pin’s files under the model', () => {
  it('keeps every file of the readers’ examples: a task’s, an agent’s comment’s, a human’s comment’s (its outcome’s), and each outcome’s', () => {
    const shown = readJson('examples/show.json') as { task: { files: unknown[]; comments: { files: unknown[]; wordless?: boolean }[]; outcomes: { files: unknown[] }[] } };
    const read = BoardShownSchema.parse(shown);
    expect(read.task.files).toEqual(shown.task.files);
    expect(read.task.comments.map((comment) => [comment.files, comment.wordless])).toEqual(shown.task.comments.map((comment) => [comment.files, comment.wordless]));
    expect(read.task.outcomes.map((outcome) => outcome.files)).toEqual(shown.task.outcomes.map((outcome) => outcome.files));
    expect(read.task.comments.map((comment) => [comment.by === 'human', comment.text, comment.wordless ?? false])).toEqual([
      [false, 'the page after step 2, and [the log](run.log)', false], // the set's version 11: a link to a file in its words
      [true, '(1 file)', true], // the store's text for a comment of a file and no words, which a reader of before B7 still reads
    ]);
    const list = BoardSnapshotSchema.parse(readJson('examples/list.json'));
    expect(list.tasks.map((task) => [task.files, task.comments.flatMap((c) => c.files ?? []), task.outcomes.flatMap((o) => o.files ?? [])])).toEqual(list.tasks.map(() => [[], [], []]));
  });

  it('reads the example store’s files, its outcome’s `form` 3 among them', () => {
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    const state = readJson('examples/state.json') as { tasks: Record<string, { files?: unknown[] }> };
    const tasks = Object.values(state.tasks).map((stored) => StoredTask.parse(stored));
    expect(tasks.some((task) => (task.files?.length ?? 0) > 0)).toBe(true);
    expect(tasks.some((task) => task.comments.some((comment) => (comment.files?.length ?? 0) > 0))).toBe(true);
    expect(tasks.flatMap((task) => task.outcomes.filter((outcome) => (outcome.files?.length ?? 0) > 0).map((outcome) => outcome.form))).toEqual([3]);
  });

  it('reads the `file-missing` verdict under its own schema and no other, and the example lines with files as a surface writes them', () => {
    const verdicts = readJson('examples/verdicts.json') as { act: string; reason?: string }[];
    const missing = verdicts.filter((verdict) => verdict.reason === 'file-missing');
    expect(missing.map((verdict) => BoardFileMissingSchema.parse(verdict))).toEqual(missing);
    expect(missing.length).toBe(1);
    for (const verdict of missing) expect(BoardVerdictSchema.safeParse(verdict).success, 'the verdicts’ union is not changed (Y21)').toBe(false);
    const withFiles = (readJson('examples/lines.json') as { act: string; files?: unknown[]; press?: unknown }[]).filter((line) => line.files !== undefined).map(unpressed);
    expect(withFiles.map((line) => line.act).sort()).toEqual(['comment', 'comment', 'comment', 'decline', 'done', 'done']);
    for (const line of withFiles) {
      const read = BoardActLineSchema.parse(line);
      expect(readLine(lineText(read)), JSON.stringify(line)).toEqual(read);
      expect(lineText(read).endsWith(`,"files":${JSON.stringify(line.files)}}`), 'files after wake, last').toBe(true);
    }
    expect(withFiles.some((line) => (line as { text?: string }).text === ''), 'a comment of a file and no words').toBe(true);
  });

  it('reads `sminos task stage`’s answer', () => {
    expect(BoardStagedSchema.parse(readJson('examples/stage.json'))).toEqual(readJson('examples/stage.json'));
    expect(BoardStagedSchema.parse(JSON.parse(cases.find((step) => step.name === 'stage')!.stdout))).toMatchObject({ v: 1, set: 12, file: { kind: 'image/png' } });
  });

  it('holds door steps for each act with files, the same line twice, a `file-missing` and a `tell` of a third-form outcome', () => {
    expect(doorSteps.map((step) => step.name)).toEqual(expect.arrayContaining(['done-with-a-staged-file', 'comment-by-the-human-with-a-file', 'comment-by-the-human-wordless', 'file-missing', 'same-line-twice-with-files', 'tell-form-3']));
    const missing = doorSteps.find((step) => step.name === 'file-missing')!;
    expect(linesOf(missing.stdout).map((text) => BoardFileMissingSchema.parse(JSON.parse(text)).reason)).toEqual(['file-missing']);
  });
});

describe('the pin’s door steps under the model', () => {
  it('holds door steps to read, a deliverer’s `shown` and `tell` and an explicit `wake` among them', () => {
    expect(doorSteps.map((step) => step.name)).toEqual(expect.arrayContaining(['shown-by-a-deliverer', 'tell-sends-now', 'tell-not-running', 'decline-needed-wake', 'done-blocking-no-wake']));
    expect(doorSteps.length).toBeGreaterThanOrEqual(20);
  });

  it.each(doorSteps)('$name: its lines and its verdicts read, and a line a surface may send is its own text again', (step) => {
    for (const pinned of linesOf(step.stdin ?? '')) {
      const text = surfaceText(pinned);
      if (text !== pinned) expect(readLine(pinned), 'a surface gives no pressed time').toBeNull();
      const line = readLine(text);
      if (text.includes('"act":"shown"') || text.includes('"act":"tell"')) expect(line).toBeNull(); // a deliverer's line
      else {
        expect(line, text).not.toBeNull();
        expect(lineText(line!)).toBe(text); // the pin's line is §3's compact form: a surface writes it byte for byte
      }
    }
    for (const text of linesOf(step.stdout)) {
      const verdict: unknown = JSON.parse(text);
      expect(verdictSchemaOf(verdict).safeParse(verdict).error, text).toBeUndefined();
    }
  });

  it('holds a door step for each answer to a reopen the door keeps a fixture of', () => {
    const reopens = doorSteps.filter((step) => (step.stdin ?? '').includes('"act":"reopen"'));
    expect(reopens.map((step) => step.name)).toEqual(['press-reopen', 'reopen-a-declined', 'reopen-a-dismissed', 'reopen-a-done', 'reopen-a-withdrawn', 'reopen-open', 'reopen-same-line-twice', 'reopen-stale', 'reopen-unknown']);
    expect(reopens.flatMap((step) => linesOf(step.stdout).map((text) => (JSON.parse(text) as { verdict: string }).verdict)).sort()).toEqual(['applied', 'applied', 'applied', 'applied', 'applied', 'applied', 'open', 'stale', 'unknown']);
  });

  // B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): the waker's line is the pin's `tell`
  const tellSteps = doorSteps.filter((step) => (step.stdin ?? '').includes('"act":"tell"'));
  it('holds a `tell` step for each of the door’s answers to one', () => {
    expect(tellSteps.map((step) => step.name)).toEqual(['tell-after-none', 'tell-after-shown', 'tell-again', 'tell-form-2', 'tell-form-3', 'tell-form-4', 'tell-form-5', 'tell-new-key-after-not-running', 'tell-not-addressable', 'tell-not-running', 'tell-not-the-target', 'tell-passes-over-a-reopen', 'tell-passes-over-no-wake', 'tell-sends-now']);
  });

  it.each(tellSteps)('$name: its `tell` line reads as the waker’s, and the waker writes it byte for byte', (step) => {
    for (const text of linesOf(step.stdin ?? '')) {
      const line = readTellLine(text);
      expect(line, text).not.toBeNull();
      expect(lineText(line!)).toBe(text);
    }
  });

  it('reads the examples’ `tell` line as the waker’s, and no other line as one', () => {
    for (const line of readJson('examples/lines.json') as { act: string }[]) {
      expect(BoardTellLineSchema.safeParse(line).success, JSON.stringify(line)).toBe(line.act === 'tell');
      if (line.act === 'tell') expect(readTellLine(lineText(BoardTellLineSchema.parse(line))), JSON.stringify(line)).toEqual(line);
    }
  });
});

// B8's §41: the set's version 8 as MAWS reads it
describe('the pin’s deferrals under the model', () => {
  const deferSteps = doorSteps.filter((step) => /"act":"(un)?defer"/.test(step.stdin ?? ''));

  it('keeps a task’s and an outcome’s `deferred` from the readers’ examples, and a waiting row’s: the record where one stands, null elsewhere', () => {
    const list = readJson('examples/list.json') as { tasks: { id: string; deferred: unknown; outcomes: { deferred: unknown }[] }[] };
    const read = BoardSnapshotSchema.parse(list);
    expect(read.tasks.map((task) => [task.id, task.deferred, task.outcomes.map((outcome) => outcome.deferred)])).toEqual(list.tasks.map((task) => [task.id, task.deferred, task.outcomes.map((outcome) => outcome.deferred)]));
    expect(read.tasks.filter(isDeferred).map((task) => [task.id, task.deferred?.until, task.outcomes[0]?.form, task.outcomes[0]?.kind])).toEqual([['t4', '2099-12-10', 4, 'comment']]);
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect([shown.task.deferred, shown.task.outcomes.map((outcome) => outcome.deferred)]).toEqual([null, [null, null]]);
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.filter((row) => row.deferred !== null).map((row) => [row.key, row.deferred, row.form, row.kind])).toEqual([['t13.1', { until: '2099-12-10' }, 4, 'comment']]);
    expect(waiting.waiting.every((row) => row.deferred !== undefined)).toBe(true);
  });

  it('reads the example store’s deferred task, its outcome of form 4 and its kept verdict', () => {
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    const state = readJson('examples/state.json') as { tasks: Record<string, unknown>; applied: Record<string, { verdict: { act: string } }> };
    const stored = StoredTask.parse(state.tasks.t13);
    expect([stored.deferred, stored.outcomes.map((outcome) => [outcome.kind, outcome.form, outcome.deferred])]).toEqual([
      { seq: 33, at: '2026-11-27T16:15:00.000Z', until: '2099-12-10', text: 'after the release', outcome: 't13.1', press: { at: '2026-11-27T16:07:30.250Z' } },
      [['comment', 4, { until: '2099-12-10' }]],
    ]);
    const kept = Object.values(state.applied).filter((entry) => entry.verdict.act === 'defer');
    expect(kept.map((entry) => BoardDeferVerdictSchema.parse(entry.verdict))).toEqual(kept.map((entry) => entry.verdict));
  });

  it('reads every defer’s and undefer’s verdict of the examples under their own schema and no other, nothing of one dropped', () => {
    const verdicts = (readJson('examples/verdicts.json') as { act: string; verdict: string; reason?: string }[]).filter((verdict) => verdict.act === 'defer' || verdict.act === 'undefer');
    expect(verdicts.map((verdict) => (verdictSchemaOf(verdict) as typeof BoardDeferVerdictSchema).parse(verdict))).toEqual(verdicts);
    // an undefer's `stale` (the set's version 12) is under a schema of its own: the union before it is not changed
    const stale = verdicts.filter((verdict) => verdict.act === 'undefer' && verdict.verdict === 'stale');
    expect([stale.length, stale.some((verdict) => BoardDeferVerdictSchema.safeParse(verdict).success)]).toEqual([1, false]);
    for (const verdict of verdicts) if (!stale.includes(verdict)) expect(BoardUndeferStaleSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(false);
    // every answer §38 gives the two acts, each in the examples
    expect(verdicts.map((verdict) => `${verdict.act} ${verdict.reason ?? verdict.verdict}`).sort()).toEqual(
      ['defer applied', 'defer applied', 'defer closed', 'defer key-reused', 'defer stale', 'defer unknown', 'defer until-past', 'undefer applied', 'undefer closed', 'undefer key-reused', 'undefer open', 'undefer stale', 'undefer unknown'].sort(),
    );
    for (const verdict of verdicts) {
      expect(BoardVerdictSchema.safeParse(verdict).success, `the verdicts’ union is not changed (L15): ${JSON.stringify(verdict)}`).toBe(false);
      expect(BoardReopenVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(false);
    }
  });

  it('takes the examples’ defer and undefer lines as a surface writes them, and refuses the pin’s defers it holds as rejected', () => {
    const lines = (readJson('examples/lines.json') as { act: string; deferral?: unknown; press?: unknown }[]).filter((line) => line.act === 'defer' || line.act === 'undefer').map(unpressed);
    expect(lines.map((line) => `${line.act} ${line.deferral === undefined ? 'naming nothing' : String(line.deferral)}`).sort()).toEqual(['defer naming nothing', 'defer naming nothing', 'defer naming nothing', 'defer null', 'defer t2.1', 'undefer naming nothing', 'undefer null', 'undefer t2.1']);
    for (const line of lines) {
      const read = BoardActLineSchema.parse(line);
      expect(readLine(lineText(read)), JSON.stringify(line)).toEqual(read);
    }
    const rejected = (readJson('examples/rejected.json') as { line: string; why: string }[]).filter(({ line }) => line.includes('"act":"defer"'));
    expect(rejected.map(({ why }) => why).sort()).toEqual(['a defer whose revision is written with a fraction (version 8)', 'a defer whose until is a day the calendar does not have (version 8)']);
    for (const { line, why } of rejected) expect(readLine(line), why).toBeNull();
  });

  it('holds door steps for each answer to a defer and an undefer the door keeps a fixture of, and a done that ends a deferral', () => {
    expect(deferSteps.map((step) => step.name)).toEqual([
      'defer-again',
      'defer-blocking-wake-null',
      'defer-closed',
      'defer-day-come-named',
      'defer-day-come-none-shown',
      'defer-no-date',
      'defer-over-another-deferral',
      'defer-over-none-shown',
      'defer-over-the-one-named',
      'defer-same-line-twice',
      'defer-stale',
      'defer-stale-before-until-past',
      'defer-to-a-day',
      'defer-unknown',
      'defer-until-past',
      'defer-wake-maws',
      'press-defer',
      'press-defer-until-past',
      'press-undefer',
      'undefer',
      'undefer-another-deferral',
      'undefer-closed',
      'undefer-day-come',
      'undefer-day-come-named',
      'undefer-deferral-gone',
      'undefer-named-key-reused',
      'undefer-named-twice',
      'undefer-never-deferred',
      'undefer-none-shown',
    ]);
    expect(doorSteps.map((step) => step.name)).toEqual(expect.arrayContaining(['done-on-a-deferred', 'tell-form-4']));
    for (const step of deferSteps) for (const text of linesOf(step.stdout)) expect(verdictSchemaOf(JSON.parse(text)).safeParse(JSON.parse(text)).error, `${step.name}: ${text}`).toBeUndefined();
  });

  it('reads the reader step over three deferrals: the one that stands kept, the one whose day has come and the one an older door left null', () => {
    const step = cases.find((candidate) => candidate.name === 'list-deferrals')!;
    const read = BoardSnapshotSchema.parse(JSON.parse(step.stdout));
    expect([read.set, read.tasks.map((task) => [task.id, task.deferred?.until ?? null, isDeferred(task)])]).toEqual([
      12,
      [
        ['t1', null, false],
        ['t2', '2099-12-10', true],
        ['t3', null, false],
      ],
    ]);
    expect(read.tasks.flatMap((task) => task.outcomes.map((outcome) => outcome.deferred))).toEqual([{ until: '2026-11-20' }, { until: '2099-12-10' }, { until: '2099-12-10' }, null]);
  });
});

// B8's §46: the set's version 9 as MAWS reads it
describe('the pin’s closings under the model', () => {
  const A1 = '5eed0000-0000-4000-8000-0000000000a1';
  const A2 = '5eed0000-0000-4000-8000-0000000000a2';
  const dismissSteps = doorSteps.filter((step) => (step.stdin ?? '').includes('"act":"dismiss"'));

  it('keeps who closed a task from the readers’ examples: a closing’s `by`, an outcome’s and a waiting row’s, every task’s `closings`', () => {
    const list = readJson('examples/list.json') as { tasks: { id: string; closed: unknown; closings: unknown[]; outcomes: { by: unknown }[] }[] };
    const read = BoardSnapshotSchema.parse(list);
    expect(read.tasks.map((task) => [task.id, task.closed, task.closings, task.outcomes.map((outcome) => outcome.by)])).toEqual(list.tasks.map((task) => [task.id, task.closed, task.closings, task.outcomes.map((outcome) => outcome.by)]));
    const t5 = read.tasks.find((task) => task.id === 't5')!;
    expect([t5.state, t5.closed?.by?.session, t5.closed?.by?.alias, t5.outcomes.map((outcome) => [outcome.kind, outcome.form, outcome.by?.session])]).toEqual(['done', A2, 'relay-fix', [['done', 5, A2]]]);
    expect(read.tasks.filter((task) => task.id !== 't5').every((task) => task.closings?.length === 0 && task.outcomes.every((outcome) => outcome.by === null))).toBe(true);
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect([shown.task.closed, shown.task.closings, shown.task.outcomes.map((outcome) => outcome.by)]).toEqual([{ how: 'done', seq: 4, at: '2026-11-27T16:15:00.000Z', text: 'rotated' }, [], [null, null]]);
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.filter((row) => row.by !== null).map((row) => [row.key, row.kind, row.form, row.by?.session])).toEqual([
      ['t14.1', 'done', 5, A2],
      ['t15.1', 'comment', 6, A2],
    ]);
    expect(waiting.waiting.every((row) => row.by !== undefined)).toBe(true);
  });

  it('reads the example store’s three closings: another session’s done, a session’s own done a reopen undid, and a dismissal', () => {
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    const state = readJson('examples/state.json') as { tasks: Record<string, unknown>; applied: Record<string, { verdict: { act: string } }> };
    const [t14, t15, t16] = ['t14', 't15', 't16'].map((id) => StoredTask.parse(state.tasks[id]));
    expect([t14!.closed?.by?.session, t14!.closings, t14!.outcomes.map((outcome) => [outcome.kind, outcome.form, outcome.by?.session, outcome.text])]).toEqual([A2, undefined, [['done', 5, A2, 'ran the migration']]]);
    expect([t15!.state, t15!.closed, t15!.closings?.map((entry) => ['by' in entry ? entry.by.session : 'dismissed', entry.text])]).toEqual(['open', null, [[A1, 'merged it myself']]]);
    expect([t15!.outcomes.map((outcome) => [outcome.kind, outcome.form, outcome.text, outcome.wake, outcome.by?.session]), t15!.comments.map((comment) => comment.outcome)]).toEqual([[['comment', 6, '', false, A2]], ['t15.1']]);
    expect([t16!.closed, t16!.closings, t16!.outcomes]).toEqual([{ how: 'done', seq: 38, at: '2026-11-27T16:20:00.000Z', text: 'already merged', dismissed: true, press: { at: '2026-11-27T16:07:30.250Z' } }, [{ how: 'done', seq: 38, at: '2026-11-27T16:20:00.000Z', text: 'already merged', dismissed: true, press: { at: '2026-11-27T16:07:30.250Z' } }], []]);
    const kept = Object.values(state.applied).filter((entry) => entry.verdict.act === 'dismiss');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.map((entry) => BoardDismissVerdictSchema.parse(entry.verdict))).toEqual(kept.map((entry) => entry.verdict));
  });

  it('reads every dismiss’s verdict of the examples under its own schema and no other, nothing of one dropped', () => {
    const verdicts = (readJson('examples/verdicts.json') as { act: string; verdict: string; reason?: string }[]).filter((verdict) => verdict.act === 'dismiss');
    expect(verdicts.map((verdict) => BoardDismissVerdictSchema.parse(verdict))).toEqual(verdicts);
    // every answer §43 gives a dismiss, each in the examples
    expect(verdicts.map((verdict) => verdict.reason ?? verdict.verdict).sort()).toEqual(['applied', 'closed', 'key-reused', 'stale', 'unknown']);
    for (const verdict of verdicts) {
      for (const other of [BoardVerdictSchema, BoardReopenVerdictSchema, BoardDeferVerdictSchema]) expect(other.safeParse(verdict).success, `the other unions are not changed (L36): ${JSON.stringify(verdict)}`).toBe(false);
    }
  });

  it('takes the examples’ dismiss lines as a surface writes them, and refuses the pin’s dismiss it holds as rejected', () => {
    const lines = (readJson('examples/lines.json') as { act: string; press?: unknown }[]).filter((line) => line.act === 'dismiss').map(unpressed);
    expect(lines.length).toBe(3);
    for (const line of lines) {
      const read = BoardActLineSchema.parse(line);
      expect(readLine(lineText(read)), JSON.stringify(line)).toEqual(read);
    }
    const rejected = (readJson('examples/rejected.json') as { line: string; why: string }[]).filter(({ line }) => line.includes('"act":"dismiss"'));
    expect(rejected.map(({ why }) => why)).toEqual(['a dismiss whose revision is written with a fraction (version 9)']);
    for (const { line, why } of rejected) expect(readLine(line), why).toBeNull();
  });

  it('holds door steps for each answer to a dismiss the door keeps a fixture of, a deferred task’s among them', () => {
    expect(dismissSteps.map((step) => step.name)).toEqual(['dismiss', 'dismiss-closed', 'dismiss-deferred', 'dismiss-key-reused', 'dismiss-no-note', 'dismiss-same-line-twice', 'dismiss-stale', 'dismiss-unknown', 'press-dismiss']);
    for (const step of dismissSteps) for (const text of linesOf(step.stdout)) expect(BoardDismissVerdictSchema.safeParse(JSON.parse(text)).error, `${step.name}: ${text}`).toBeUndefined();
  });

  it('reads the reader steps over the three closings: each entry of `closings` as the pin’s reader gives it, a dismissal with no `by`', () => {
    const list = BoardSnapshotSchema.parse(JSON.parse(cases.find((candidate) => candidate.name === 'list-closings')!.stdout));
    expect([list.set, list.tasks.map((task) => [task.id, task.closed?.dismissed ?? false, task.closed?.by?.session ?? null, task.closings?.map((entry) => ('by' in entry ? entry.by.session : 'dismissed'))])]).toEqual([
      12,
      [
        ['t1', false, A2, []],
        ['t2', true, null, [A1, 'dismissed']],
        ['t3', true, null, ['dismissed']],
      ],
    ]);
    const shown = BoardShownSchema.parse(JSON.parse(cases.find((candidate) => candidate.name === 'show-closings')!.stdout));
    expect(shown.task.closings).toEqual(list.tasks.find((task) => task.id === 't2')!.closings);
    for (const entry of shown.task.closings ?? []) expect(BoardClosingEntrySchema.parse(entry)).toEqual(entry);
  });
});

// B9's §51: the set's version 11 as MAWS reads it
describe('the pin’s linked copies under the model', () => {
  type Holder = { links?: unknown; comments: { links?: unknown }[] };
  const linksOf = (task: Holder) => [task.links, task.comments.map((comment) => comment.links)];

  it('keeps every record of the readers’ examples and of the reader step: a task’s and an agent’s comment’s, a human’s comment `[]`', () => {
    const shown = readJson('examples/show.json') as { task: Holder };
    const read = BoardShownSchema.parse(shown);
    expect(linksOf(read.task)).toEqual(linksOf(shown.task));
    expect(read.task.links?.map((link) => [link.path, link.kind])).toEqual([['notes.md', 'text/plain']]);
    expect(read.task.comments.map((comment) => [comment.by === 'human', comment.links?.map((link) => link.path)])).toEqual([
      [false, ['run.log']],
      [true, []],
    ]);
    const list = readJson('examples/list.json') as { tasks: Holder[] };
    expect(BoardSnapshotSchema.parse(list).tasks.map(linksOf)).toEqual(list.tasks.map(linksOf));
    const step = cases.find((candidate) => candidate.name === 'show-links')!;
    const printed = JSON.parse(step.stdout) as { task: Holder };
    const fromStep = BoardShownSchema.parse(printed);
    expect([fromStep.set, ...linksOf(fromStep.task)]).toEqual([12, ...linksOf(printed.task)]);
    expect(readTakesLinks(fromStep.set, true)).toBe(true);
  });

  it('reads the example store’s records, a task’s and an agent’s comment’s, the two new kinds among them', () => {
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    const state = readJson('examples/state.json') as { tasks: Record<string, unknown> };
    const tasks = Object.values(state.tasks).map((stored) => StoredTask.parse(stored));
    const kinds = tasks.flatMap((task) => [...(task.links ?? []), ...task.comments.flatMap((comment) => comment.links ?? [])].map((link) => link.kind));
    expect(kinds.sort()).toEqual(['application/octet-stream', 'text/plain']);
  });

  it('reads every task of the fixtures’ stores that carries a record, each record kept', () => {
    const StoredTask = BoardTaskSchema.omit({ target: true, updated: true, project_name: true });
    let records = 0;
    for (const name of readdirSync(join(SET, 'fixtures')).sort()) {
      for (const side of ['before', 'after']) {
        let state: { tasks: Record<string, Holder> };
        try {
          state = readJson(`fixtures/${name}/${side}/tasks/state.json`) as { tasks: Record<string, Holder> };
        } catch {
          continue; // a side with no store
        }
        for (const [id, stored] of Object.entries(state.tasks)) {
          if (stored.links === undefined && stored.comments.every((comment) => comment.links === undefined)) continue;
          const read = StoredTask.parse(stored);
          expect(linksOf(read), `${name} ${side} ${id}`).toEqual(linksOf(stored));
          records += (read.links?.length ?? 0) + read.comments.reduce((sum, comment) => sum + (comment.links?.length ?? 0), 0);
        }
      }
    }
    expect(records).toBeGreaterThan(5);
  });

  it('holds the table of the writer’s reading, one case for each rule, each a text and the links it holds', () => {
    const table = readJson('examples/links.json') as { text: string; links: { path: string; written: string; image: boolean }[]; why: string }[];
    expect(table.length).toBeGreaterThan(50);
    for (const entry of table) {
      expect(typeof entry.text, entry.why).toBe('string');
      for (const link of entry.links) expect([typeof link.path, typeof link.written, typeof link.image, link.written.startsWith(link.path)], entry.why).toEqual(['string', 'string', 'boolean', true]);
    }
    expect(table.some((entry) => entry.links.length === 0)).toBe(true);
  });
});

// B10's §54: the set's version 10 as MAWS reads it, in the pin at 12
describe('the pin’s deliveries under the model', () => {
  const states = ['delivered', 'woken', 'owed', 'not-delivered', 'unknown'];

  it('keeps every outcome’s `delivery` from the readers’ examples: one of each state on t6, null on every other, and on show’s', () => {
    const list = readJson('examples/list.json') as { tasks: { id: string; outcomes: { key: string; delivery: unknown }[] }[] };
    const read = BoardSnapshotSchema.parse(list);
    expect(read.tasks.map((task) => task.outcomes.map((outcome) => outcome.delivery))).toEqual(list.tasks.map((task) => task.outcomes.map((outcome) => outcome.delivery)));
    const t6 = read.tasks.find((task) => task.id === 't6')!;
    expect(t6.outcomes.map((outcome) => outcome.delivery?.state)).toEqual(states);
    expect(read.tasks.filter((task) => task.id !== 't6').every((task) => task.outcomes.every((outcome) => outcome.delivery === null))).toBe(true);
    expect(BoardShownSchema.parse(readJson('examples/show.json')).task.outcomes.map((outcome) => outcome.delivery)).toEqual([null, null]);
    // a waiting row carries none (B10's T8), and the model reads none there
    const waiting = readJson('examples/waiting.json') as { waiting: Record<string, unknown>[] };
    expect(waiting.waiting.some((row) => 'delivery' in row)).toBe(false);
  });

  it('reads the reader step over one outcome of each row of the readers’ rule, each delivery as the pin’s reader gives it', () => {
    const step = cases.find((candidate) => candidate.name === 'show-delivery')!;
    const printed = JSON.parse(step.stdout) as { task: { outcomes: { key: string; delivery: unknown }[] } };
    const shown = BoardShownSchema.parse(printed);
    expect(shown.set).toBe(12);
    expect(shown.task.outcomes.map((outcome) => outcome.delivery)).toEqual(printed.task.outcomes.map((outcome) => outcome.delivery));
    // a receipt `sent`, `woken`, `recorded`; a sending pushed at once; owed with no event; settled with no receipt; owed;
    // a session this machine cannot judge; a `tell`'s
    expect(shown.task.outcomes.map((outcome) => outcome.delivery?.state ?? null)).toEqual(['delivered', 'woken', 'not-delivered', 'delivered', null, 'unknown', 'owed', null, null]);
  });
});

// The hosted store's H8, T7 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): the set's version 12
describe('the pin’s pressed acts and named deferrals under the model', () => {
  type Pressable = { at: string; press?: { at: string } | null };
  type Printed = { closed: Pressable | null; closings: Pressable[]; comments: Pressable[]; outcomes: Pressable[]; reopens: (Pressable & { was: Pressable })[]; deferred: Pressable | null };
  const pressesOf = (task: Printed) => [task.closed, ...task.closings, ...task.comments, ...task.outcomes, ...task.reopens, ...task.reopens.map((reopen) => reopen.was), task.deferred].map((record) => record?.press);
  const pressedTask = () => (JSON.parse(cases.find((candidate) => candidate.name === 'show-press')!.stdout) as { task: Printed }).task;

  it('keeps `press` on every record the readers give one: null on an outcome and a comment with none, absent on the others', () => {
    const shown = BoardTaskSchema.parse(pressedTask()) as unknown as Printed;
    expect(pressesOf(shown)).toEqual(pressesOf(pressedTask()));
    expect([shown.closings[0], shown.reopens[0], shown.reopens[0]!.was, shown.outcomes[0], shown.deferred].every((record) => record!.press!.at < record!.at)).toBe(true);
    for (const task of (readJson('examples/list.json') as { tasks: Printed[] }).tasks) expect(pressesOf(BoardTaskSchema.parse(task) as unknown as Printed)).toEqual(pressesOf(task));
    const waiting = readJson('examples/waiting.json') as { waiting: Pressable[] };
    expect(BoardWaitingSchema.parse(waiting).waiting.map((row) => row.press)).toEqual(waiting.waiting.map((row) => row.press));
  });

  it('says when the owner acted: the pressed time where the record has one, else the time the board recorded it', () => {
    const at = '2026-11-27T16:30:00.000Z';
    expect([actedAt({ at }), actedAt({ at, press: null }), actedAt({ at, press: { at: '2026-11-27T09:00:00.000Z' } })]).toEqual([at, at, '2026-11-27T09:00:00.000Z']);
  });

  it('reads a `press` that does not read as none, and never fails the task for it', () => {
    for (const press of [{ at: '2026-02-30T09:00:00.000Z' }, { at: 'nine' }, {}, 'nine', 7]) {
      const broken = pressedTask() as unknown as { outcomes: { press: unknown }[]; closings: { press: unknown }[]; reopens: { press: unknown; was: { press: unknown } }[]; deferred: { press: unknown } };
      for (const record of [broken.outcomes[0]!, broken.closings[0]!, broken.reopens[0]!, broken.reopens[0]!.was, broken.deferred]) record.press = press;
      const read = BoardTaskSchema.parse(broken) as unknown as Printed;
      expect([read.closings.length, pressesOf(read).every((given) => given === undefined)]).toEqual([1, true]);
    }
  });

  it('names the deferral a card showed, and only where the reader’s set and the service both say so', () => {
    const list = BoardSnapshotSchema.parse(readJson('examples/list.json'));
    expect(list.tasks.map((task) => [task.id, deferralShown(task)]).filter(([, key]) => key !== null)).toEqual([['t4', list.tasks[3]!.deferred!.outcome]]);
    expect(deferralShown({ deferred: undefined })).toBeNull();
    const said: [number | undefined, boolean | undefined][] = [[12, true], [13, true], [11, true], [undefined, true], [12, undefined]];
    expect(said.map(([set, names]) => readNamesDeferral(set, names))).toEqual([true, true, false, false, false]);
  });
});
