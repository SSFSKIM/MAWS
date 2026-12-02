// The cards registration's file (the question sheet's C6.4, docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md
// R6, R7, §S1, §S4): the sink the endpoint hands each judgment to, over a scratch sminos home. What it writes is held to the
// pin's own `schema/surface.v2.schema.json` (test/support/surface-schema.ts), as the pin's example is, and refused by the
// version-1 schema, so a version-1 reader passes it over. When the endpoint judges is the endpoint's suites'
// (test/endpoint/sheet-reach*.test.ts); the daemon's wiring, with the page on and off, sheet-reach-daemon.test.ts'.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { surfaceSchemaErrors } from '../../test/support/surface-schema';
import { REMOTE_REGISTRATION_MAX, SHEET_REACH_COUNT_SETTLE_MS, remoteRegistrationName, sheetReachSink } from './sheet-reach';
import { markerName, registrationName } from './sheet-page/registration';

const PIN = resolve(__dirname, '../../test/fixtures/sheet/set');
const V2 = 'surface.v2.schema.json';
const CARDS = 'https://desk.example/cards/mref-0000000000000001';
const P1 = '5eed0000-0000-4000-8000-0000000000a1';
const P2 = '5eed0000-0000-4000-8000-0000000000a2';
const NAME = 'mawsd-cards';
const AT = Date.parse('2026-12-01T10:00:00.000Z');

let scratch: string;
let home: string;
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-sheet-reach-'));
  home = join(scratch, 'sminos');
  mkdirSync(home);
});
afterEach(() => {
  for (const dir of [join(home, 'sheet'), join(home, 'sheet', 'surfaces')]) if (existsSync(dir) && !lstatSync(dir).isSymbolicLink()) chmodSync(dir, 0o700);
  rmSync(scratch, { recursive: true, force: true });
});

const surfaces = () => join(home, 'sheet', 'surfaces');
const fileOf = (name = NAME) => join(surfaces(), `${name}.json`);
const read = (name = NAME) => JSON.parse(readFileSync(fileOf(name), 'utf8')) as Record<string, unknown>;
const mode = (path: string) => lstatSync(path).mode & 0o777;
const tick = () => new Promise<void>((done) => setTimeout(done, 0));

/** The settle timer's seam: one armed timer at most is live; `elapse()` fires it as its delay passing would. */
function settleTimers() {
  let live: { fire: () => void; ms: number; unrefd: boolean } | null = null;
  const armed: number[] = [];
  return {
    seam: {
      set: (fire: () => void, ms: number) => {
        const timer = { fire, ms, unrefd: false, unref() { timer.unrefd = true; } };
        live = timer;
        armed.push(ms);
        return timer;
      },
      clear: (handle: unknown) => {
        if (live === handle) live = null;
      },
    },
    armed,
    live: () => live,
    elapse: () => {
      const timer = live;
      live = null;
      timer?.fire();
    },
  };
}

/** A sink over the scratch home (or `found`), its clock `clock.at`, its log lines kept, its home's resolutions counted. */
function sink(options: { found?: () => Promise<string | null>; name?: string; pid?: number } = {}) {
  const clock = { at: AT };
  const lines: string[] = [];
  const timers = settleTimers();
  let asked = 0;
  const made = sheetReachSink({
    home: () => {
      asked += 1;
      return options.found?.() ?? Promise.resolve(home);
    },
    name: options.name ?? NAME,
    pid: options.pid ?? process.pid,
    now: () => clock.at,
    log: (line) => void lines.push(line),
    timers: timers.seam,
  });
  return { sink: made, clock, lines, timers, asked: () => asked };
}

describe('the name (R7)', () => {
  it('is the page registration’s with `-cards`, a name the schema admits that no page registration has', () => {
    expect(remoteRegistrationName(true, '/Users/me/Library/Application Support/MAWS')).toBe('mawsd-cards');
    const scratchName = remoteRegistrationName(false, '/Users/me/Library/Application Support/MAWS-scratch');
    expect(scratchName).toBe(`${registrationName(false, '/Users/me/Library/Application Support/MAWS-scratch')}-cards`);
    expect(scratchName).toMatch(/^mawsd-[0-9a-f]{12}-cards$/);
    for (const name of ['mawsd-cards', scratchName]) {
      expect(name).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
      expect(name).not.toMatch(/^mawsd(-[0-9a-f]{12})?$/); // never a page registration's name
    }
  });
});

describe('the file (§S1)', () => {
  it('holds to the pin’s version-2 schema, as the pin’s own example does; the version-1 schema refuses both', async () => {
    const example = JSON.parse(readFileSync(join(PIN, 'examples/surface.v2.json'), 'utf8')) as unknown;
    expect(surfaceSchemaErrors(example, V2)).toEqual([]);
    expect(surfaceSchemaErrors(example)).not.toEqual([]); // K4: a version-1 reader takes no version-2 file
    expect(surfaceSchemaErrors(JSON.parse(readFileSync(join(PIN, 'examples/surface.json'), 'utf8')), V2)).not.toEqual([]);

    const { sink: made } = sink();
    made.set({ url: CARDS, projects: [P1, P2] });
    await tick();
    const written = read();
    expect(written).toEqual({ v: 2, name: NAME, pid: process.pid, url: CARDS, reach: 'remote', heartbeatAt: '2026-12-01T10:00:00.000Z', projects: [P1, P2] });
    expect(Object.keys(written)).toEqual(['v', 'name', 'pid', 'url', 'reach', 'heartbeatAt', 'projects']);
    expect(surfaceSchemaErrors(written, V2)).toEqual([]);
    expect(surfaceSchemaErrors(written)).not.toEqual([]);
    expect(readFileSync(fileOf(), 'utf8').endsWith('}\n')).toBe(true);
    expect([mode(join(home, 'sheet')), mode(surfaces()), mode(fileOf())]).toEqual([0o700, 0o700, 0o600]);
  });

  it('the test’s reader of the schema refuses what the pin’s version-2 schema refuses', () => {
    const good = { v: 2, name: NAME, pid: 1, url: CARDS, reach: 'remote', heartbeatAt: '2026-12-01T10:00:00.000Z', projects: [P1] };
    expect(surfaceSchemaErrors(good, V2)).toEqual([]);
    expect(surfaceSchemaErrors({ ...good, projects: [] }, V2)).toEqual([]);
    for (const bad of [
      { ...good, v: 1 },
      { ...good, reach: 'local' },
      { ...good, extra: 1 },
      { ...good, url: `${CARDS}?q=1` },
      { ...good, url: `${CARDS}#f` },
      { ...good, url: 'https://desk.example/a b' },
      { ...good, url: `https://desk.example/${'x'.repeat(2000)}` },
      { ...good, projects: 'p1' },
      { ...good, projects: ['a/b'] },
      { ...good, projects: Array.from({ length: 257 }, (_, i) => `p${i}`) },
    ]) {
      expect(surfaceSchemaErrors(bad, V2), JSON.stringify(bad).slice(0, 120)).not.toEqual([]);
    }
    expect(surfaceSchemaErrors(Object.fromEntries(Object.entries(good).filter(([key]) => key !== 'projects')), V2)).toEqual(['projects is missing']);
  });

  it('the test’s reader refuses a schema with a keyword it does not know, nested in `items` too, whatever the value holds', () => {
    const pinned = JSON.parse(readFileSync(join(PIN, 'schema', V2), 'utf8')) as { properties: { projects: { items: Record<string, unknown> } } };
    const nested = structuredClone(pinned);
    nested.properties.projects.items.format = 'uuid';
    const file = join(scratch, 'nested.schema.json');
    writeFileSync(file, JSON.stringify(nested));
    const empty = { v: 2, name: NAME, pid: 1, url: CARDS, reach: 'remote', heartbeatAt: '2026-12-01T10:00:00.000Z', projects: [] };
    expect(() => surfaceSchemaErrors(empty, file)).toThrow("the surface schema's projects[] uses format, which this reader does not know");
    expect(() => surfaceSchemaErrors(null, file)).toThrow(/uses format/);
    expect(surfaceSchemaErrors(empty, V2)).toEqual([]);
  });
});

describe('the sink (§S4)', () => {
  it('writes each value with a fresh heartbeat, and logs an outcome once, again when it changes; the count once it has settled', async () => {
    const { sink: made, clock, lines, timers } = sink();
    made.set({ url: CARDS, projects: [] });
    await tick();
    expect(read()).toMatchObject({ heartbeatAt: '2026-12-01T10:00:00.000Z', projects: [] });
    expect(lines).toEqual([`the cards registration: written as ${NAME}, at each judgment`]);
    clock.at += 10_000;
    made.set({ url: CARDS, projects: [] });
    expect(read()).toMatchObject({ heartbeatAt: '2026-12-01T10:00:10.000Z' });
    made.set({ url: CARDS, projects: [P1] });
    expect(read()).toMatchObject({ projects: [P1] });
    expect(lines).toHaveLength(1); // a changed count says nothing at once
    expect(timers.live()).toMatchObject({ ms: SHEET_REACH_COUNT_SETTLE_MS, unrefd: true });
    timers.elapse();
    expect(lines).toEqual([`the cards registration: written as ${NAME}, at each judgment`, 'the cards registration: naming 1 project(s)']);
    made.set({ url: CARDS, projects: [P1] }); // a beat at the same count: nothing to settle
    expect(timers.live()).toBeNull();
    made.set({ url: CARDS, projects: [P1, P2] });
    timers.elapse();
    expect(lines.at(-1)).toBe('the cards registration: naming 2 project(s)');
    expect(lines).toHaveLength(3);
  });

  it('logs a start’s burst of 70 growing lists as two lines: the write at once, the count once it has settled', async () => {
    const { sink: made, lines, timers } = sink();
    const ids = Array.from({ length: 70 }, (_, i) => `5eed0000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    made.set({ url: CARDS, projects: [] });
    await tick();
    for (let n = 1; n <= 70; n += 1) made.set({ url: CARDS, projects: ids.slice(0, n) });
    expect(lines).toEqual([`the cards registration: written as ${NAME}, at each judgment`]);
    expect(read().projects).toEqual(ids);
    expect(timers.armed.length).toBe(71); // re-armed at each change: only the last one is live
    timers.elapse();
    expect(lines).toEqual([`the cards registration: written as ${NAME}, at each judgment`, 'the cards registration: naming 70 project(s)']);
    timers.elapse(); // nothing armed: nothing more
    expect(lines).toHaveLength(2);
  });

  it('logs no count after the outcome has left written, and the next write reports its count afresh', async () => {
    const { sink: made, lines, timers } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    made.set({ url: CARDS, projects: [P1, P2] });
    expect(timers.live()).not.toBeNull();
    made.set(null); // removed before the count settled
    expect(timers.live()).toBeNull();
    timers.elapse();
    expect(lines).toEqual([`the cards registration: written as ${NAME}, at each judgment`, `the cards registration: removed (${NAME})`]);

    made.set({ url: CARDS, projects: [P1] }); // written again: logged at once, the count after it settles
    timers.elapse();
    made.set(null);
    made.set({ url: CARDS, projects: [P1] }); // the same count as the last logged: reported again, the run being new
    timers.elapse();
    expect(lines.slice(2)).toEqual([
      `the cards registration: written as ${NAME}, at each judgment`,
      'the cards registration: naming 1 project(s)',
      `the cards registration: removed (${NAME})`,
      `the cards registration: written as ${NAME}, at each judgment`,
      'the cards registration: naming 1 project(s)',
    ]);
  });

  it('removes its file at null, and never asks for the home while it has written nothing', async () => {
    const { sink: made, lines, asked } = sink();
    made.set(null);
    made.set(null);
    await tick();
    expect(asked()).toBe(0);
    expect(existsSync(join(home, 'sheet'))).toBe(false);
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    expect(existsSync(fileOf())).toBe(true);
    made.set(null);
    expect(existsSync(fileOf())).toBe(false);
    expect(asked()).toBe(1);
    expect(lines.at(-1)).toBe(`the cards registration: removed (${NAME})`);
  });

  it('takes the last call, also against a home still being found', async () => {
    let found!: (home: string) => void;
    const late = new Promise<string>((done) => (found = done));
    const { sink: made } = sink({ found: () => late });
    made.set({ url: CARDS, projects: [P1] });
    made.set(null);
    found(home);
    await tick();
    expect(existsSync(join(home, 'sheet'))).toBe(false);

    let again!: (home: string) => void;
    const second = sink({ found: () => new Promise<string>((done) => (again = done)) });
    second.sink.set(null);
    second.sink.set({ url: CARDS, projects: [P2] });
    second.sink.set({ url: CARDS, projects: [P1] });
    again(home);
    await tick();
    expect(read()).toMatchObject({ projects: [P1] });
  });

  it('writes nothing and makes nothing where the home does not exist, or none was found', async () => {
    rmSync(home, { recursive: true });
    const { sink: made, lines } = sink();
    made.set({ url: CARDS, projects: [] });
    await tick();
    expect(existsSync(home)).toBe(false);
    expect(lines).toEqual(['the cards registration: the sminos home does not exist, so nothing is written; looked for at each judgment']);
    made.set(null);
    expect(existsSync(home)).toBe(false);

    const none = sink({ found: async () => null });
    none.sink.set({ url: CARDS, projects: [] });
    await tick();
    expect(none.lines).toEqual(['the cards registration: no sminos home to write in']);
  });

  it('writes nothing through a sheet/ or surfaces/ that is a link', async () => {
    const elsewhere = join(scratch, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(home, 'sheet'));
    const { sink: made, lines } = sink();
    made.set({ url: CARDS, projects: [] });
    await tick();
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(lines).toEqual(['the cards registration: refused: the home’s sheet/ or sheet/surfaces/ is a link or not a directory']);
  });

  it('leaves as it stands a file at its name that names another pid, a link, and a file past its bound', async () => {
    const { sink: made } = sink();
    made.set({ url: CARDS, projects: [] });
    await tick();
    const other = { ...read(), pid: process.pid + 1 };
    writeFileSync(fileOf(), JSON.stringify(other));
    made.set(null);
    expect(JSON.parse(readFileSync(fileOf(), 'utf8'))).toEqual(other);

    made.set({ url: CARDS, projects: [] });
    const target = join(scratch, 'target.json');
    writeFileSync(target, JSON.stringify(read()));
    rmSync(fileOf());
    symlinkSync(target, fileOf());
    made.set(null);
    expect(lstatSync(fileOf()).isSymbolicLink()).toBe(true);
    expect(existsSync(target)).toBe(true);

    rmSync(fileOf());
    made.set({ url: CARDS, projects: [] });
    const padded = JSON.stringify({ ...read(), pad: 'x'.repeat(REMOTE_REGISTRATION_MAX) });
    writeFileSync(fileOf(), padded);
    made.set(null);
    expect(readFileSync(fileOf(), 'utf8')).toBe(padded);
  });

  it('where the removal cannot be made, leaves a file whose heartbeat no longer moves, and removes it once it can', async () => {
    const { sink: made, clock, lines } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    const last = readFileSync(fileOf(), 'utf8');
    chmodSync(surfaces(), 0o500); // the home's permissions changed: no entry can be removed
    clock.at += 10_000;
    made.set(null);
    clock.at += 10_000;
    made.set(null);
    chmodSync(surfaces(), 0o700);
    expect(readFileSync(fileOf(), 'utf8')).toBe(last);
    expect(lines.filter((line) => line.includes('not removed'))).toEqual(['the cards registration: not removed (EACCES); tried again at the next judgment']);
    made.set(null);
    expect(existsSync(fileOf())).toBe(false);
  });

  it('withdraws the file from the moment a yield begins, whatever the spine’s state, and writes it again once the yield has lifted and the state is not yielded', async () => {
    const { sink: made } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    made.spineState('releasing'); // a writer still settling
    made.yielding(true);
    expect(existsSync(fileOf())).toBe(false);
    made.set({ url: CARDS, projects: [P1] }); // the endpoint's beat
    expect(existsSync(fileOf())).toBe(false);
    made.spineState('yielded');
    made.yielding(false); // lifted, the state not yet told
    expect(existsSync(fileOf())).toBe(false);
    made.spineState('cold');
    expect(read()).toMatchObject({ projects: [P1] });
    made.yielding(true);
    made.yielding(false); // a yield lifted before any state followed it
    expect(read()).toMatchObject({ projects: [P1] });
  });

  it('withdraws the file while the spine is yielded to an older app, and writes it again when the yield ends; a cold or a refused spine leaves it', async () => {
    const { sink: made, clock } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    for (const state of ['cold', 'loading', 'loaded', 'refused', 'releasing'] as const) {
      made.spineState(state);
      expect(existsSync(fileOf()), state).toBe(true);
    }
    made.spineState('yielded');
    expect(existsSync(fileOf())).toBe(false);
    clock.at += 10_000;
    made.set({ url: CARDS, projects: [P1, P2] }); // the endpoint's beat while yielded
    expect(existsSync(fileOf())).toBe(false);
    clock.at += 10_000;
    made.spineState('cold'); // the older app is gone
    expect(read()).toMatchObject({ projects: [P1, P2], heartbeatAt: '2026-12-01T10:00:20.000Z' });
    made.spineState('yielded');
    made.set(null);
    made.spineState('cold');
    expect(existsSync(fileOf())).toBe(false); // the endpoint's null stands after the yield
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4, N27, §T1): the
// endpoint judges a sheet on its record's keeper, so the cards registration says it reads keepers, with `<name>.keepers`
// beside it holding its pid, as the page registration does (sheet-page/registration.test.ts).
describe('the marker that says the cards registration reads keepers (the question sheet’s C8, M4)', () => {
  const markerOf = () => join(surfaces(), markerName(NAME));

  it('holds the pid and a newline, at 0600, is on disk before the registration, and is removed with it', async () => {
    mkdirSync(fileOf(), { recursive: true }); // a directory at the registration's name: its write fails
    const { sink: made } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    expect(readFileSync(markerOf(), 'utf8')).toBe(`${process.pid}\n`);
    rmSync(fileOf(), { recursive: true });
    made.set({ url: CARDS, projects: [P1] });
    expect(read()).toMatchObject({ pid: process.pid });
    expect(readFileSync(markerOf(), 'utf8')).toBe(`${process.pid}\n`);
    expect(mode(markerOf())).toBe(0o600);
    made.set(null);
    expect(existsSync(fileOf())).toBe(false);
    expect(existsSync(markerOf())).toBe(false);
  });

  it('is not rewritten at each beat, and is left at the removal where it holds another process’s pid', async () => {
    const { sink: made, clock } = sink();
    made.set({ url: CARDS, projects: [P1] });
    await tick();
    const before = lstatSync(markerOf()).ino;
    clock.at += 10_000;
    made.set({ url: CARDS, projects: [P1] });
    expect(lstatSync(markerOf()).ino).toBe(before);
    writeFileSync(markerOf(), `${process.pid + 1}\n`); // another process took the name
    made.set(null);
    expect(existsSync(fileOf())).toBe(false);
    expect(readFileSync(markerOf(), 'utf8')).toBe(`${process.pid + 1}\n`);
  });
});
