// The Task Board's pin (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, M1): the published set,
// copied whole from doperpowers' merge commit, is the set its provenance names and no byte of it has moved; every
// example and every door step of it reads under MAWS's model; and the check a line passes before the door is handed it
// refuses every line the pin says the door refuses, and takes every line a surface may send. The Task Board's B6 (M2,
// docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25) moved the pin to the set's version 6: a
// reader's `set`, a task's `updatedAt` and `reopens`, an outcome's `form`, and the door's `reopen`, whose verdicts the
// model reads apart from every other act's (BoardReopenVerdictSchema).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lineText, readLine, readTellLine } from './lines';
import { BoardActLineSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardTaskSchema, BoardTellLineSchema, BoardVerdictSchema, BoardWaitingSchema, SET_REOPENS, setTakesReopen } from './model';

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
const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '');
// A verdict under the schema its act is read by: a reopen's apart from every other act's
const verdictSchemaOf = (verdict: unknown) => ((verdict as { act?: unknown }).act === 'reopen' ? BoardReopenVerdictSchema : BoardVerdictSchema);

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
    ]);
  });

  it('is the set at version 6, whose readers say so: `set` on list, show and waiting, read as taking a reopen', () => {
    expect((readJson('MANIFEST.json') as { version: number }).version).toBe(SET_REOPENS);
    const sets = [BoardSnapshotSchema.parse(readJson('examples/list.json')).set, BoardShownSchema.parse(readJson('examples/show.json')).set, BoardWaitingSchema.parse(readJson('examples/waiting.json')).set];
    expect(sets).toEqual([6, 6, 6]);
    expect(sets.every(setTakesReopen)).toBe(true);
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
    for (const line of readJson('examples/lines.json') as { act: string }[]) {
      const text = JSON.stringify(line);
      const deliverers = line.act === 'shown' || line.act === 'tell';
      acts.add(line.act);
      expect(BoardActLineSchema.safeParse(line).success, text).toBe(!deliverers);
      if (deliverers) expect(readLine(text), text).toBeNull();
      // The example is written with its members sorted; the line a surface sends is §3's order.
      else expect(readLine(lineText(BoardActLineSchema.parse(line))), text).toEqual(line);
    }
    expect([...acts].sort()).toEqual(['comment', 'decline', 'done', 'reopen', 'seen', 'shown', 'tell']);
  });

  it('keeps the fields of the set’s later versions where MAWS reads them: `retold`, a due sending’s `seq`, a waiting row’s `shown`, a `tell`’s verdicts', () => {
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect(shown.task.outcomes.map((outcome) => outcome.retold)).toEqual([null]);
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
    ]);
    const reopens = (readJson('examples/list.json') as { tasks: { reopens: unknown[] }[] }).tasks[2]!.reopens;
    expect(list.tasks[2]!.reopens).toEqual(reopens); // the reopen and the closing it undid, a withdrawal's reason with it
    expect(list.tasks[2]!.reopens?.[0]?.was).toMatchObject({ how: 'withdrawn', text: 'not needed after all' });
    const shown = BoardShownSchema.parse(readJson('examples/show.json'));
    expect([shown.set, shown.task.outcomes.map((outcome) => outcome.form)]).toEqual([6, [2]]);
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.every((row) => row.form !== undefined)).toBe(true);
  });

  it('refuses every line of examples/rejected.json as the text it is: a fraction, an exponent, a lone surrogate, a reopen’s among them', () => {
    const rejected = readJson('examples/rejected.json') as { line: string; why: string }[];
    expect(rejected.filter(({ line }) => line.includes('"act":"reopen"')).length).toBeGreaterThan(0);
    for (const { line, why } of rejected) expect(readLine(line), why).toBeNull();
  });

  it('refuses every line of examples/invalid.json, a line the schema itself refuses: a reopen with a wake, one with no revision', () => {
    const invalid = readJson('examples/invalid.json') as { line: string; why: string }[];
    expect(invalid.map(({ why }) => why).sort()).toEqual(['a reopen with a wake', 'a reopen with no revision']);
    for (const { line, why } of invalid) {
      expect(readLine(line), why).toBeNull();
      expect(BoardActLineSchema.safeParse(JSON.parse(line)).success, why).toBe(false);
    }
  });
});

describe('the pin’s door steps under the model', () => {
  it('holds door steps to read, a deliverer’s `shown` and `tell` and an explicit `wake` among them', () => {
    expect(doorSteps.map((step) => step.name)).toEqual(expect.arrayContaining(['shown-by-a-deliverer', 'tell-sends-now', 'tell-not-running', 'decline-needed-wake', 'done-blocking-no-wake']));
    expect(doorSteps.length).toBeGreaterThanOrEqual(20);
  });

  it.each(doorSteps)('$name: its lines and its verdicts read, and a line a surface may send is its own text again', (step) => {
    for (const text of linesOf(step.stdin ?? '')) {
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
    expect(reopens.map((step) => step.name)).toEqual(['reopen-a-declined', 'reopen-a-done', 'reopen-a-withdrawn', 'reopen-open', 'reopen-same-line-twice', 'reopen-stale', 'reopen-unknown']);
    expect(reopens.flatMap((step) => linesOf(step.stdout).map((text) => (JSON.parse(text) as { verdict: string }).verdict)).sort()).toEqual(['applied', 'applied', 'applied', 'applied', 'open', 'stale', 'unknown']);
  });

  // B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): the waker's line is the pin's `tell`
  const tellSteps = doorSteps.filter((step) => (step.stdin ?? '').includes('"act":"tell"'));
  it('holds a `tell` step for each of the door’s answers to one', () => {
    expect(tellSteps.map((step) => step.name)).toEqual(['tell-after-none', 'tell-after-shown', 'tell-again', 'tell-form-2', 'tell-new-key-after-not-running', 'tell-not-addressable', 'tell-not-running', 'tell-not-the-target', 'tell-passes-over-no-wake', 'tell-sends-now']);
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
