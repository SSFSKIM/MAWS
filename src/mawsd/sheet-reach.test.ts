// The cards registration's file (the question sheet's C6.4, docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md
// R6, R7, §S1, §S4): the sink the endpoint hands each judgment to, over a scratch sminos home. What it writes is held to the
// pin's own `schema/surface.v2.schema.json` (test/support/surface-schema.ts), as the pin's example is, and refused by the
// version-1 schema, so a version-1 reader passes it over. When the endpoint judges is the endpoint's suites'
// (test/endpoint/sheet-reach*.test.ts); the daemon's wiring, sheet-reach-daemon.test.ts'.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { surfaceSchemaErrors } from '../../test/support/surface-schema';
import { sheetReachSink } from './sheet-reach';
import { markerName } from './sheet-page/registration';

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
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const surfaces = () => join(home, 'sheet', 'surfaces');
const fileOf = () => join(surfaces(), `${NAME}.json`);
const read = () => JSON.parse(readFileSync(fileOf(), 'utf8')) as Record<string, unknown>;
const mode = (path: string) => lstatSync(path).mode & 0o777;
const tick = () => new Promise<void>((done) => setTimeout(done, 0));

/** A sink over the scratch home (or `found`), its clock `clock.at`, its home's resolutions counted. */
function sink(options: { found?: () => Promise<string | null> } = {}) {
  const clock = { at: AT };
  let asked = 0;
  const made = sheetReachSink({
    home: () => {
      asked += 1;
      return options.found?.() ?? Promise.resolve(home);
    },
    name: NAME,
    pid: process.pid,
    now: () => clock.at,
    log: () => {},
  });
  return { sink: made, clock, asked: () => asked };
}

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
});

describe('the sink (§S4)', () => {
  it('writes each value with a fresh heartbeat', async () => {
    const { sink: made, clock } = sink();
    made.set({ url: CARDS, projects: [] });
    await tick();
    expect(read()).toMatchObject({ heartbeatAt: '2026-12-01T10:00:00.000Z', projects: [] });
    clock.at += 10_000;
    made.set({ url: CARDS, projects: [] });
    expect(read()).toMatchObject({ heartbeatAt: '2026-12-01T10:00:10.000Z' });
    made.set({ url: CARDS, projects: [P1] });
    expect(read()).toMatchObject({ projects: [P1] });
  });

  it('removes its file at null, and never asks for the home while it has written nothing', async () => {
    const { sink: made, asked } = sink();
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
});
