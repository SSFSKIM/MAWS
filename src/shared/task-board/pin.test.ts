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
import { BoardActLineSchema, BoardClosingEntrySchema, BoardDeferVerdictSchema, BoardDismissVerdictSchema, BoardFileMissingSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardTaskSchema, BoardUndeferStaleSchema, BoardVerdictSchema, BoardWaitingSchema } from './model';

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
  const manifest = readJson('MANIFEST.json') as { version: number };
  const digest = digestOf(SET);
  const provenance = readFileSync(join(PIN, 'PROVENANCE.md'), 'utf8');

  it('is the copy its provenance names, of the set version it names', () => {
    expect({ provenance: provenance.match(/\b[0-9a-f]{64}\b/g) }).toEqual({ provenance: [digest] });
    // The provenance's row names the set's version in the cell before the digest's.
    const row = /\|\s*(\d+)\s*\|\s*`[0-9a-f]{64}`\s*\|/.exec(provenance);
    expect(Number(row?.[1])).toBe(manifest.version);
  });
});

describe('the pin’s examples under the model', () => {
  it('reads every verdict of the examples, each under the schema its act is read by', () => {
    const verdicts = readJson('examples/verdicts.json') as { act: string }[];
    for (const verdict of verdicts) expect(verdictSchemaOf(verdict).safeParse(verdict).error, JSON.stringify(verdict)).toBeUndefined();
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

  it('refuses every line of examples/rejected.json as the text it is: a fraction, an exponent, a lone surrogate, a reopen’s among them', () => {
    const rejected = readJson('examples/rejected.json') as { line: string; why: string }[];
    expect(rejected.filter(({ line }) => line.includes('"act":"reopen"')).length).toBeGreaterThan(0);
    for (const { line, why } of rejected) expect(readLine(line), why).toBeNull();
  });

  it('refuses every line of examples/invalid.json, a line the schema itself refuses: a reopen with a wake or files, a line with files of no form', () => {
    const invalid = readJson('examples/invalid.json') as { line: string; why: string }[];
    expect(invalid.length).toBeGreaterThan(0);
    for (const { line, why } of invalid) {
      expect(readLine(line), why).toBeNull();
      expect(BoardActLineSchema.safeParse(JSON.parse(line)).success, why).toBe(false);
    }
  });
});

describe('the pin’s door steps under the model', () => {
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

  // B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): the waker's line is the pin's `tell`
  it('reads each `tell` line of the steps as the waker’s, which writes it byte for byte', () => {
    const tells = doorSteps.flatMap((step) => linesOf(step.stdin ?? '')).filter((text) => text.includes('"act":"tell"'));
    expect(tells.length).toBeGreaterThan(0);
    for (const text of tells) {
      const line = readTellLine(text);
      expect(line, text).not.toBeNull();
      expect(lineText(line!)).toBe(text);
    }
  });
});

// B8's §46: the set's version 9 as MAWS reads it
describe('the pin’s closings under the model', () => {
  const A1 = '5eed0000-0000-4000-8000-0000000000a1';
  const A2 = '5eed0000-0000-4000-8000-0000000000a2';

  it('keeps who closed a task from the readers’ examples: a closing’s `by`, an outcome’s and a waiting row’s', () => {
    const list = readJson('examples/list.json') as { tasks: { id: string; closed: unknown; closings: unknown[]; outcomes: { by: unknown }[] }[] };
    const read = BoardSnapshotSchema.parse(list);
    expect(read.tasks.map((task) => [task.id, task.closed, task.closings, task.outcomes.map((outcome) => outcome.by)])).toEqual(list.tasks.map((task) => [task.id, task.closed, task.closings, task.outcomes.map((outcome) => outcome.by)]));
    const waiting = BoardWaitingSchema.parse(readJson('examples/waiting.json'));
    expect(waiting.waiting.filter((row) => row.by !== null).map((row) => [row.key, row.by?.session])).toEqual([
      ['t14.1', A2],
      ['t15.1', A2],
    ]);
  });

  it('reads the reader steps over the three closings: each entry of `closings` as the pin’s reader gives it, a dismissal with no `by`', () => {
    const list = BoardSnapshotSchema.parse(JSON.parse(cases.find((candidate) => candidate.name === 'list-closings')!.stdout));
    expect(list.tasks.map((task) => [task.id, task.closed?.dismissed ?? false, task.closed?.by?.session ?? null, task.closings?.map((entry) => ('by' in entry ? entry.by.session : 'dismissed'))])).toEqual([
      ['t1', false, A2, []],
      ['t2', true, null, [A1, 'dismissed']],
      ['t3', true, null, ['dismissed']],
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
    expect(linksOf(BoardShownSchema.parse(shown).task)).toEqual(linksOf(shown.task));
    const list = readJson('examples/list.json') as { tasks: Holder[] };
    expect(BoardSnapshotSchema.parse(list).tasks.map(linksOf)).toEqual(list.tasks.map(linksOf));
    const step = cases.find((candidate) => candidate.name === 'show-links')!;
    const printed = JSON.parse(step.stdout) as { task: Holder };
    expect(linksOf(BoardShownSchema.parse(printed).task)).toEqual(linksOf(printed.task));
  });
});

// B10's §54: the set's version 10 as MAWS reads it, in the pin at 12
describe('the pin’s deliveries under the model', () => {
  it('keeps every outcome’s `delivery` from the readers’ examples: one of each state on t6, null on every other', () => {
    const list = readJson('examples/list.json') as { tasks: { id: string; outcomes: { key: string; delivery: unknown }[] }[] };
    const read = BoardSnapshotSchema.parse(list);
    expect(read.tasks.map((task) => task.outcomes.map((outcome) => outcome.delivery))).toEqual(list.tasks.map((task) => task.outcomes.map((outcome) => outcome.delivery)));
  });
});

// The hosted store's H8, T7 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): the set's version 12
describe('the pin’s pressed acts under the model', () => {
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

  it('reads a `press` that does not read as none, and never fails the task for it', () => {
    for (const press of [{ at: '2026-02-30T09:00:00.000Z' }, { at: 'nine' }, {}, 'nine', 7]) {
      const broken = pressedTask() as unknown as { outcomes: { press: unknown }[]; closings: { press: unknown }[]; reopens: { press: unknown; was: { press: unknown } }[]; deferred: { press: unknown } };
      for (const record of [broken.outcomes[0]!, broken.closings[0]!, broken.reopens[0]!, broken.reopens[0]!.was, broken.deferred]) record.press = press;
      const read = BoardTaskSchema.parse(broken) as unknown as Printed;
      expect([read.closings.length, pressesOf(read).every((given) => given === undefined)]).toEqual([1, true]);
    }
  });
});
