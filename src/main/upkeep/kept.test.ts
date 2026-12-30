// The record of an update, a start or a restart over SSH, on a real disk, through a quit of this app at every step.
import { readFileSync, rmSync, mkdtempSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_LASTS_MS } from '@shared/daemon/confirmed';
import type { MachineRef } from '@shared/machine/ref';
import type { Bound } from '../keep/binding';
import { createKeptUpkeep, SERVICE_LASTS_MS, UPKEEP_FILE, UPDATE_MARGIN_MS, type Asked, type Heard, type KeptUpkeep } from './kept';

const M = 'MiniMachineRef00000000' as MachineRef;
const T0 = Date.parse('2026-12-30T10:00:00.000Z');
const [FROM, TO, OTHER] = ['1', '2', '3'].map((c) => c.repeat(40)) as [string, string, string];
const UPDATE: Asked = { act: 'update', from: { version: '0.25.0', commit: FROM.slice(0, 12) }, to: { version: '0.26.0', commit: TO }, start: null };
const RESTART: Asked = { act: 'restart', from: null, to: null, start: 'start-1' };
const LASTS = UPDATE_LASTS_MS + UPDATE_MARGIN_MS;

let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  dir = mkdtempSync(join(tmpdir(), 'maws-kept-'));
});
afterEach(() => {
  for (const app of apps.splice(0)) app.kept.stop();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
const apps: App[] = [];
class App {
  heard: Heard | null = null;
  bound: Bound = { is: 'bound', binding: 'me.keys' };
  changes = 0;
  readonly kept: KeptUpkeep;
  constructor() {
    this.kept = createKeptUpkeep({ file: join(dir, UPKEEP_FILE), heard: () => this.heard, bound: () => this.bound, changed: () => void (this.changes += 1), now: Date.now, log: () => {} });
    apps.push(this);
  }
  says(heard: Heard | null): void {
    this.heard = heard;
    this.kept.look();
  }
  get stands() {
    return this.kept.of(M)?.stands;
  }
}
/** The app is ended and opened again. */
const again = (app: App): App => {
  app.kept.stop();
  return new App();
};
const file = () => readFileSync(join(dir, UPKEEP_FILE), 'utf8');
const up = (commit: string | null, over: Partial<Heard> = {}): Heard => ({ since: Date.now(), commit, version: '9', older: false, start: null, ...over });

describe('what is written', () => {
  it('is this Mac’s alone, before anything goes, and says nothing of a name, a session or a folder', () => {
    const app = new App();
    app.kept.begin(M, 'me.keys', UPDATE);
    expect(statSync(join(dir, UPKEEP_FILE)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(file())).toEqual({ version: 1, asked: [{ ref: M, under: 'me.keys', act: 'update', at: '2026-12-30T10:00:00.000Z', from: UPDATE.from, to: UPDATE.to, start: null, step: 'asked', last: '2026-12-30T10:00:00.000Z', went: null }] });
    expect(app.kept.of(M)).toEqual({ act: 'update', at: '2026-12-30T10:00:00.000Z', to: UPDATE.to, stands: 'going', build: null, quiet: null, until: null });
  });
  it('begins nothing where it can’t be written, nor lets go of anything', () => {
    const app = new App();
    mkdirSync(join(dir, UPKEEP_FILE)); // no file can be put there
    expect(() => app.kept.begin(M, 'me.keys', UPDATE)).toThrow();
    expect(app.kept.of(M)).toBeUndefined();
    rmSync(join(dir, UPKEEP_FILE), { recursive: true });
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    rmSync(join(dir, UPKEEP_FILE));
    mkdirSync(join(dir, UPKEEP_FILE));
    expect(() => record.step('let-go')).toThrow();
  });
  it('a file that doesn’t read is no reason to fail', () => {
    writeFileSync(join(dir, UPKEEP_FILE), '{"version":1,"asked":[{"ref":"x"},7]}');
    expect(new App().kept.of(M)).toBeUndefined();
  });
});

describe('a refusal', () => {
  it('leaves nothing, where there was nothing', () => {
    const app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).drop();
    expect(app.kept.of(M)).toBeUndefined();
    expect(JSON.parse(file()).asked).toEqual([]);
  });
  it('before anything went leaves what was open about the one before it', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app = again(app);
    expect(app.stands).toBe('unknown');
    vi.advanceTimersByTime(60_000);
    app.kept.begin(M, 'me.keys', UPDATE).drop();
    expect(app.kept.of(M)).toMatchObject({ stands: 'unknown', at: '2026-12-30T10:00:00.000Z' });
  });
});

describe('a press after one that nobody told the end of', () => {
  const unsettled = () => {
    const app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    const next = again(app);
    expect(next.stands).toBe('unknown');
    vi.advanceTimersByTime(60_000);
    return next;
  };
  it.each(['asked', 'checked', 'copying'] as const)('a quit at its “%s” tells of the one before', (step) => {
    const app = unsettled();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    if (step !== 'asked') record.step(step);
    const next = again(app);
    expect(next.kept.of(M)).toMatchObject({ stands: 'unknown', at: '2026-12-30T10:00:00.000Z' });
    next.says(up(TO));
    expect(next.stands).toBe('done');
  });
  it('takes its place once its own last piece went', () => {
    const app = unsettled();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    expect(JSON.parse(file()).asked).toHaveLength(1);
    expect(again(app).kept.of(M)).toMatchObject({ stands: 'unknown', at: '2026-12-30T10:01:00.000Z' });
  });
  it('and keeps it where that couldn’t be written', () => {
    const app = unsettled();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    const was = file();
    rmSync(join(dir, UPKEEP_FILE));
    mkdirSync(join(dir, UPKEEP_FILE));
    expect(() => record.step('let-go')).toThrow();
    rmSync(join(dir, UPKEEP_FILE), { recursive: true });
    record.drop();
    expect(JSON.parse(file()).asked).toEqual([JSON.parse(was).asked[0]]);
    expect(app.kept.of(M)).toMatchObject({ stands: 'unknown', at: '2026-12-30T10:00:00.000Z' });
  });
  it('one of which nothing began is over with the next press', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE);
    app = again(app);
    expect(app.stands).toBe('closed');
    vi.advanceTimersByTime(60_000);
    app.kept.begin(M, 'me.keys', UPDATE).step('checked');
    expect(again(app).kept.of(M)).toMatchObject({ stands: 'closed', at: '2026-12-30T10:01:00.000Z' });
  });
});

describe('after a quit', () => {
  it.each(['asked', 'checked', 'copying'] as const)('at “%s”: MAWS closed before anything began there', (step) => {
    let app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    if (step !== 'asked') record.step(step);
    app = again(app);
    expect(app.kept.of(M)).toMatchObject({ stands: 'closed', quiet: null, until: null });
    app.says(up(FROM));
    expect(app.stands).toBe('closed'); // an older build says nothing new
    expect(again(app).stands).toBe('closed'); // until a person has seen it
    apps.at(-1)!.kept.dismiss(M);
    expect(apps.at(-1)!.stands).toBeUndefined();
  });
  it('once it went: the new build at the next channel settles it', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app = again(app);
    expect(app.kept.of(M)).toMatchObject({ stands: 'unknown', quiet: '2026-12-30T10:00:00.000Z', until: new Date(T0 + LASTS).toISOString() });
    app.says(up(TO.slice(0, 12)));
    expect(app.kept.of(M)).toMatchObject({ stands: 'done', build: { version: '9', commit: TO.slice(0, 12) }, quiet: null, until: null });
    expect(JSON.parse(file()).asked).toEqual([]);
  });
  it('an old build settles nothing before the ten minutes are over, and is an answer after them, by itself', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app = again(app);
    app.says(up(FROM));
    expect(app.stands).toBe('unknown');
    vi.advanceTimersByTime(LASTS - 1_000);
    expect(app.stands).toBe('unknown');
    const changes = app.changes;
    vi.advanceTimersByTime(2_000);
    expect(app.stands).toBe('undone');
    expect(app.changes).toBeGreaterThan(changes);
  });
  it('and none of it is known while the machine is silent, however long', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app = again(app);
    vi.advanceTimersByTime(LASTS * 5);
    expect(app.stands).toBe('unknown');
    app.says(up(OTHER.slice(0, 12)));
    expect(app.kept.of(M)).toMatchObject({ stands: 'other', build: { commit: OTHER.slice(0, 12) } });
  });
  it('one too old to name its build runs what it ran, after that time', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', { ...UPDATE, from: null }).step('let-go');
    app = again(app);
    app.says(up(null, { older: true }));
    expect(app.stands).toBe('unknown');
    vi.advanceTimersByTime(LASTS + 1_000);
    expect(app.stands).toBe('undone');
  });
  it.each<[string, Asked['from'], Partial<Heard>, object]>([
    ['one that names no build, though it could: that isn’t told as what it ran', UPDATE.from, { commit: null }, { stands: 'lost', build: null }],
    ['one of another version, too old to name its commit', UPDATE.from, { commit: null, version: '0.24.0', older: true }, { stands: 'other', build: { version: '0.24.0', commit: null } }],
    ['the same version, too old to name its commit', { version: '0.25.0', commit: null }, { commit: null, version: '0.25.0', older: true }, { stands: 'undone' }],
    ['another build than the one asked for, where what it ran wasn’t known', null, { commit: OTHER, version: '0.25.5' }, { stands: 'other', build: { version: '0.25.5', commit: OTHER } }],
  ])('after that time, %s', (_name, from, says, stands) => {
    let app = new App();
    app.kept.begin(M, 'me.keys', { ...UPDATE, from }).step('let-go');
    app = again(app);
    vi.advanceTimersByTime(LASTS + 1_000);
    app.says(up(FROM, says));
    expect(app.kept.of(M)).toMatchObject(stands);
  });
});

describe('the end of a run', () => {
  it('that said it is in, waits for the machine’s own word', () => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    record.step('let-go');
    app.says(up(FROM));
    vi.advanceTimersByTime(5_000);
    record.end('in');
    expect(app.kept.of(M)?.quiet).toBe('2026-12-30T10:00:00.000Z'); // the silence may have begun before its word came
    expect(app.stands).toBe('in'); // the channel of before may still stand for a moment
    app.says(null);
    vi.advanceTimersByTime(LASTS);
    expect(app.stands).toBe('in');
    app.says(up(TO));
    expect(app.stands).toBe('done');
  });
  it('that isn’t known yet is not put away with what is seen of it', () => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    record.step('let-go');
    record.end('unknown');
    app.kept.dismiss(M);
    expect([app.stands, JSON.parse(file()).asked]).toEqual(['unknown', [expect.objectContaining({ step: 'let-go' })]]);
    app.says(up(TO));
    expect(app.stands).toBe('done');
    app.kept.dismiss(M);
    expect(app.stands).toBeUndefined();
  });
  it('that nobody told: not known, until the machine says it', () => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    record.step('let-go');
    record.end('unknown');
    expect(app.stands).toBe('unknown');
    app.says(up(TO));
    expect(app.stands).toBe('done');
  });
  it('is shown as going while the run goes, though the machine names the build already', () => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    record.step('let-go');
    app.says(up(TO));
    expect(app.stands).toBe('going');
    record.end('in');
    expect(app.stands).toBe('done');
  });
});

describe('a start and a restart', () => {
  const pressed = (asked: Asked) => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', asked);
    record.step('let-go');
    record.end('in');
    return app;
  };
  it('are done with another start of its mawsd than the last one known, whatever its build', () => {
    const app = pressed(RESTART);
    app.says(up(FROM, { start: 'start-1' }));
    expect(app.stands).toBe('in');
    app.says(up(FROM, { start: 'start-2' }));
    expect(app.stands).toBe('done');
  });
  it('did nothing where the same one answers after their time', () => {
    const app = pressed(RESTART);
    app.says(up(FROM, { start: 'start-1' }));
    vi.advanceTimersByTime(SERVICE_LASTS_MS + 1_000);
    expect(app.stands).toBe('undone');
  });
  it('of one that never said its start: a stopped one that answers was started; of a silent one nobody can tell', () => {
    const started = pressed({ ...RESTART, act: 'start', start: null });
    started.says(up(null, { older: true, since: Date.now() + 1 }));
    expect(started.stands).toBe('done');
    const restarted = pressed({ ...RESTART, start: null });
    restarted.says(up(null, { older: true, since: Date.now() + 1 }));
    expect(restarted.stands).toBe('lost');
  });
  it('wait for its word where it can give one', () => {
    const app = pressed({ ...RESTART, start: null });
    app.says(up(FROM));
    expect(app.stands).toBe('in');
    app.says(up(FROM, { start: 'start-7' }));
    expect(app.stands).toBe('lost'); // it answers; whether for this, nobody knows
  });
});

describe('whose it is', () => {
  const other = { is: 'bound', binding: 'you.keys' } as const;
  const mine = { is: 'bound', binding: 'me.keys' } as const;
  const under = (app: App, bound: Bound) => ((app.bound = bound), app.kept.look(), app.kept.of(M)?.stands);
  it('shows nothing of another person or other keys, nor while that can’t be told; what may still be going on there waits for its own', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app = again(app);
    for (const bound of [{ is: 'unread' }, { is: 'none' }, other, { is: 'bound', binding: 'me.other-keys' }] as const) expect(under(app, bound)).toBeUndefined();
    app.says(up(TO)); // heard by somebody else: it isn't theirs
    app = again(app);
    app.heard = up(TO);
    expect(app.stands).toBe('unknown');
    expect(under(app, mine)).toBe('done');
  });
  it('and what never began is put away with them', () => {
    let app = new App();
    app.kept.begin(M, 'me.keys', UPDATE);
    app = again(app);
    under(app, other);
    expect(JSON.parse(file()).asked).toEqual([]);
    expect(under(app, mine)).toBeUndefined();
  });
  it('one person’s press leaves the other’s as it is, and so does putting it away', () => {
    const app = new App();
    app.kept.begin(M, 'me.keys', UPDATE).step('let-go');
    app.bound = other;
    app.kept.look();
    app.kept.begin(M, 'you.keys', RESTART).step('let-go');
    expect(app.kept.of(M)).toMatchObject({ act: 'restart' });
    expect(JSON.parse(file()).asked).toHaveLength(2);
    const next = again(app);
    expect(under(next, other)).toBe('unknown');
    next.says(up(null, { since: Date.now() + 1, start: 'start-2' }));
    expect(next.stands).toBe('done');
    next.kept.dismiss(M);
    expect(next.stands).toBeUndefined();
    expect(under(next, mine)).toBe('unknown');
  });
});

// RW11 H3: ../machines/departures.ts tells it.
describe('a machine that was removed, or enrolled again', () => {
  const mark = { version: 4, hash: 'h', certified: {} };
  const removed = new Map([[M as string, { is: 'removed' as const, name: 'mini' }]]);
  const begun = (app: App, under: string, asked = UPDATE) => {
    const record = app.kept.begin(M, under, asked);
    record.step('let-go');
    record.end('unknown');
  };

  it('what was asked of it goes, here and on the disk, with the mark in the same write; what is asked of it since is left', () => {
    const app = new App();
    begun(app, 'me.keys');
    expect(app.kept.departures.mark()).toBeNull();
    app.bound = { is: 'unread' }; // nobody can say yet whose it would be
    void app.kept.departures.tell(removed, mark);
    expect(JSON.parse(file())).toEqual({ version: 1, departures: mark, asked: [] });
    app.bound = { is: 'bound', binding: 'me.keys' };
    expect(app.stands).toBeUndefined();

    app.bound = { is: 'bound', binding: 'me.keys-2' };
    begun(app, 'me.keys-2');
    begun(app, 'you.keys', RESTART);
    void app.kept.departures.tell(removed, { ...mark, version: 5 });
    expect(JSON.parse(file()).asked).toMatchObject([{ under: 'me.keys-2' }]);
    expect(app.stands).toBe('unknown');
    const next = again(app);
    expect(next.kept.departures.mark()).toEqual({ ...mark, version: 5 });
    next.bound = { is: 'bound', binding: 'me.keys-2' };
    expect(next.stands).toBe('unknown');
  });

  it('one of another machine is left, and later writes keep the mark', () => {
    const app = new App();
    begun(app, 'me.keys');
    void app.kept.departures.tell(new Map([['OtherMachineRef0000000', { is: 'removed' as const, name: 'studio' }]]), mark);
    expect(app.stands).toBe('unknown');
    app.says(up(TO));
    app.kept.dismiss(M);
    expect(JSON.parse(file())).toEqual({ version: 1, departures: mark, asked: [] });
  });

  it('one that is under way says nothing more once it ends', () => {
    const app = new App();
    const record = app.kept.begin(M, 'me.keys', UPDATE);
    record.step('let-go');
    app.bound = { is: 'none' };
    void app.kept.departures.tell(removed, mark);
    record.end('in');
    app.bound = { is: 'bound', binding: 'me.keys' };
    expect([app.stands, JSON.parse(file()).asked]).toEqual([undefined, []]);
  });

  it('is told again where the disk refuses it', () => {
    const app = new App();
    begun(app, 'me.keys');
    app.bound = { is: 'none' };
    rmSync(join(dir, UPKEEP_FILE));
    mkdirSync(join(dir, UPKEEP_FILE, 'in-the-way'), { recursive: true });
    expect(() => void app.kept.departures.tell(removed, mark)).toThrow();
    app.bound = { is: 'bound', binding: 'me.keys' };
    expect([app.kept.departures.mark(), app.stands]).toEqual([null, 'unknown']);
  });
});
