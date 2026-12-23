// The writer's door (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §E, M2): `sminos sheet put` run
// with the inbox lines on standard input, each exit read as C2's I3 and the set's README give it. The stand-in door
// (test/support/fake-sminos-cli.mjs) is run through the same `execFile` path the real one takes; no test here reaches an
// installed sminos.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import { FAKE_SMINOS, seedRecord } from '../../../test/support/sheet-records';
import { DOOR_MOVED, DOOR_NOT_STARTED, FELL_BACK, putLines } from './door';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-door-'));
  scratch.push(dir);
  return dir;
};

const answer = (key: string, picks: string[], id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks, by: 'maws' });
const inboxOf = (home: string, session: string): Record<string, unknown>[] =>
  readFileSync(join(home, 'sheet', session, 'inbox.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);

// The stand-in named as the command, under a scratch home, with the knobs a test sets.
function door(knobs: Record<string, string> = {}) {
  const home = tempDir();
  return { home, cli: { path: FAKE_SMINOS, env: { PATH: process.env.PATH ?? '', SMINOS_HOME: home, ...knobs }, source: 'named' as const } };
}

describe('putLines', () => {
  it('appends the lines as compact JSON, one a line, and answers the first states the door printed', async () => {
    const { home, cli } = door();
    const session = seedRecord(home, 'two-surfaces');
    const lines = [answer('maws-0000000001', ['Yes']), { ...answer('maws-0000000002', ['No']), text: 'not yet' }];
    const result = await putLines(cli, session, lines, 10_000);
    expect(result).toEqual({ ok: true, results: [{ key: 'maws-0000000001', state: 'queued' }, { key: 'maws-0000000002', state: 'queued' }] });
    const appended = inboxOf(home, session);
    expect(appended.map((line) => Object.fromEntries(Object.entries(line).filter(([field]) => field !== 'at' && field !== 'batch')))).toEqual(lines);
    expect(new Set(appended.map((line) => line.batch)).size).toBe(1); // one call, one batch
  });

  it('takes exit 0 only when the object names the session asked for and holds one result for each line sent, by key', async () => {
    const lines = [answer('maws-0000000001', ['Yes']), answer('maws-0000000002', ['No'], 'q2')];
    const queued = (key: string) => ({ key, state: 'queued' });
    const cases: [string, (session: string) => unknown][] = [
      ['another session', () => ({ session: '5eed0000-0000-4000-8000-0000000000ff', results: [queued('maws-0000000001'), queued('maws-0000000002')] })],
      ['a result missing', (session) => ({ session, results: [queued('maws-0000000001')] })],
      ['a key not sent', (session) => ({ session, results: [queued('maws-0000000001'), queued('maws-0000000009')] })],
    ];
    for (const [label, printed] of cases) {
      const file = join(tempDir(), 'results.json');
      const { home, cli } = door({ FAKE_SMINOS_RESULTS: file });
      const session = seedRecord(home, 'two-surfaces');
      writeFileSync(file, JSON.stringify(printed(session)));
      expect(await putLines(cli, session, lines, 10_000), label).toMatchObject({ ok: false, why: 'failed' });
    }
    const file = join(tempDir(), 'results.json');
    const { home, cli } = door({ FAKE_SMINOS_RESULTS: file });
    const session = seedRecord(home, 'two-surfaces');
    writeFileSync(file, JSON.stringify({ session, results: [queued('maws-0000000002'), queued('maws-0000000001')] })); // by key, not by place
    expect(await putLines(cli, session, lines, 10_000)).toMatchObject({ ok: true });
  });

  it('reads exit 2 as refused with the first line of standard error, 3 as no sheet, 75 as busy, and 1 or any other as failed', async () => {
    const cases: [string, string][] = [['2', 'refused'], ['3', 'no-sheet'], ['75', 'busy'], ['1', 'failed'], ['9', 'failed']];
    for (const [code, why] of cases) {
      const { home, cli } = door({ FAKE_SMINOS_EXIT: code });
      const session = seedRecord(home, 'two-surfaces');
      const result = await putLines(cli, session, [answer('maws-0000000001', ['Yes'])], 10_000);
      expect(result, code).toMatchObject({ ok: false, why });
      expect(inboxOf(home, session), code).toEqual([]); // nothing appended
      if (why === 'refused') expect(result).toMatchObject({ message: `stand-in door: exit 2, as FAKE_SMINOS_EXIT asks` });
    }
  });

  it('answers failed at its bound when the command ignores SIGTERM, and kills it after a short grace', async () => {
    const { home, cli } = door();
    const session = seedRecord(home, 'two-surfaces');
    const pidFile = join(tempDir(), 'pid');
    const stubborn = join(tempDir(), 'sminos');
    writeFileSync(stubborn, `#!/bin/sh\ntrap '' TERM\necho $$ > "${pidFile}"\nexec sleep 30\n`); // the pid written once TERM is ignored
    chmodSync(stubborn, 0o755);
    const asked = Date.now();
    expect(await putLines({ ...cli, path: stubborn }, session, [answer('maws-0000000001', ['Yes'])], 1000)).toMatchObject({ ok: false, why: 'failed' });
    expect(Date.now() - asked).toBeLessThan(1400);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await vi.waitFor(() => expect(alive()).toBe(false), { timeout: 3000, interval: 50 });
    expect(inboxOf(home, session)).toEqual([]);
  });

  it('reads output that is not the door’s object as failed', async () => {
    for (const printed of ['not json', JSON.stringify({ session: 'x' })]) {
      const file = join(tempDir(), 'results.json');
      writeFileSync(file, printed);
      const { home, cli } = door({ FAKE_SMINOS_RESULTS: file });
      const session = seedRecord(home, 'two-surfaces');
      expect(await putLines(cli, session, [answer('maws-0000000001', ['Yes'])], 10_000), printed).toMatchObject({ ok: false, why: 'failed' });
    }
  });

  it('reads a command that cannot be started as failed, said as such, naming no path', async () => {
    const { home, cli } = door();
    const session = seedRecord(home, 'two-surfaces');
    const missing = await putLines({ ...cli, path: join(home, 'no-such-sminos') }, session, [answer('maws-0000000001', ['Yes'])], 10_000);
    expect(missing).toEqual({ ok: false, why: 'failed', message: DOOR_NOT_STARTED });
    const notExecutable = join(home, 'sminos');
    writeFileSync(notExecutable, '#!/bin/sh\nexit 0\n');
    chmodSync(notExecutable, 0o600);
    expect(await putLines({ ...cli, path: notExecutable }, session, [answer('maws-0000000001', ['Yes'])], 10_000)).toEqual({ ok: false, why: 'failed', message: DOOR_NOT_STARTED });
  });
});

// The question sheet's C8 (§T5, §T7, N28): the door's two refusing exits, each appending nothing.
describe('a moved conversation’s exits (C8)', () => {
  const EXAMPLES = join(__dirname, '../../../test/fixtures/sheet/set/examples/door');
  const example = (name: string) => ({ printed: readFileSync(join(EXAMPLES, `${name}.json`), 'utf8'), case: JSON.parse(readFileSync(join(EXAMPLES, `${name}.case.json`), 'utf8')) as { args: string[]; exit: number } });
  // A door that prints `stdout`, writes `stderr` and exits `code`, and keeps the arguments it was given. The script is
  // fixed text: what it prints and its exit are data files it is pointed at through its environment, never its source.
  const SCRIPTED = '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$DOOR_ARGS"\ncat >/dev/null\ncat "$DOOR_OUT"\ncat "$DOOR_ERR" >&2\nexit "$(cat "$DOOR_EXIT")"\n';
  function scripted(stdout: string, stderr: string, code: number) {
    const dir = tempDir();
    const cli = join(dir, 'sminos');
    const at = (name: string) => join(dir, name);
    writeFileSync(at('out'), stdout);
    writeFileSync(at('err'), stderr === '' ? '' : `${stderr}\n`);
    writeFileSync(at('exit'), String(code));
    writeFileSync(cli, SCRIPTED);
    chmodSync(cli, 0o755);
    const env = { PATH: process.env.PATH ?? '', DOOR_ARGS: at('args'), DOOR_OUT: at('out'), DOOR_ERR: at('err'), DOOR_EXIT: at('exit') };
    return { cli: { path: cli, env, source: 'named' as const }, args: () => readFileSync(at('args'), 'utf8').split('\n').filter(Boolean) };
  }
  const sessionOf = (args: string[]) => args[args.indexOf('--session') + 1]!;

  // The branch review: the successor is read from the door's structured output, never from its standard error, whose
  // text goes to nobody; a caller who may see it is told where the conversation went by `successor`
  it('reads exit 5, the record fell back, as refused, the successor taken from the published example’s object on its output', async () => {
    const { printed, case: c } = example('fell-back');
    expect(c.exit).toBe(5);
    const session = sessionOf(c.args);
    const successor = (JSON.parse(printed) as { fallback: { successor: string } }).fallback.successor;
    const door5 = scripted(printed, `sheet put: ${session}'s conversation moved on to ${successor}; it's "quoted" $(not run) \`nor this\``, 5);
    expect(await putLines(door5.cli, session, [answer('maws-0000000001', ['OAuth'])], 10_000)).toEqual({ ok: false, why: 'refused', message: FELL_BACK, successor });
    expect(door5.args()).toEqual(['sheet', 'put', '--session', session]); // a put judged by nobody names no keeper
    // a judged put that met the fallback was judged on the record's own keeper (the door checks a stale pair first): the
    // same result, which the endpoint tells only as the caller may see the successor
    expect(await putLines(scripted(printed, 'sheet put: moved', 5).cli, session, [answer('maws-0000000001', ['OAuth'])], 10_000, { keeper: session, keeperGen: 0 })).toEqual({ ok: false, why: 'refused', message: FELL_BACK, successor });
  });

  it('reads exit 6 for a judged put as moved with the record’s pair, from the published example, and passes the pair it was judged on', async () => {
    const { printed, case: c } = example('keeper-changed');
    expect(c.exit).toBe(6);
    const session = sessionOf(c.args);
    const judged = { keeper: c.args[c.args.indexOf('--keeper') + 1]!, keeperGen: Number(c.args[c.args.indexOf('--keeper-gen') + 1]) };
    const door6 = scripted(printed, 'sheet put: kept by another session now', 6);
    const printedPair = JSON.parse(printed) as { keeper: string; keeperGen: number };
    expect(await putLines(door6.cli, session, [answer('maws-0000000001', ['OAuth'])], 10_000, judged)).toEqual({ ok: false, why: 'busy', message: DOOR_MOVED, moved: { keeper: printedPair.keeper, keeperGen: printedPair.keeperGen } });
    expect(door6.args()).toEqual(['sheet', 'put', '--session', session, '--keeper', judged.keeper, '--keeper-gen', String(judged.keeperGen)]);
  });
});
