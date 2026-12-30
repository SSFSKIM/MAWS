// The machine's reading of what became of a session's messages, and its following (RW10 G7): the listing of the engine
// session the machine keeps under the id asked about, read as another program's file; a change told once, of a session
// someone follows and no other; and nothing watched while nobody does.
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import { watchListing } from '../services/sheet/held';
import { createSessionFates, FATES_MAX_BYTES } from './session-fates';

const S = '0c0f3f0e-1111-4111-8111-000000000001';
const T = '0c0f3f0e-1111-4111-8111-000000000002';
const message = (step: string, n = 11) => ({ id: `m:${n}`, project: 'atlas', ref: `0c0f3f0e:${n}`, at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'planner', step }] });

let home: string;
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'session-fates-'))));
afterEach(() => rmSync(home, { recursive: true, force: true }));

const path = (session: string) => join(home, 'fates', `${session}.json`);
/** As sminos writes one: whole, by a rename. */
function write(session: string, steps: string[], text = JSON.stringify({ v: 1, session, messages: steps.map((step, i) => message(step, 11 + i)) })) {
  mkdirSync(join(home, 'fates'), { recursive: true });
  writeFileSync(`${path(session)}.tmp`, text);
  renameSync(`${path(session)}.tmp`, path(session));
}

function fates(engines: Record<string, string | null> = { 'app-1': S, 'app-2': T }, found: string | null = home) {
  const told: string[] = [];
  const watching = { now: 0 };
  const it = createSessionFates({
    home: () => Promise.resolve(found),
    engineOf: async (id) => engines[id] ?? null,
    emit: (id) => void told.push(id),
    log: () => {},
    watch(dir, onChange) {
      const watcher = watchListing(dir, onChange);
      watching.now += 1;
      return { close: () => ((watching.now -= 1), watcher.close()) };
    },
  });
  return { ...it, told, watching, engines };
}
const steps = async (f: ReturnType<typeof fates>, id = 'app-1') => (await f.read(id)).messages.map((m) => m.to[0].step);
const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, what: string) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`no ${what}`);
    await settle(10);
  }
}

describe('what became of a session’s messages, read', () => {
  it('is the listing of the engine session the machine keeps under the id', async () => {
    write(S, ['left', 'entered']);
    write(T, ['held']);
    const f = fates();
    expect(await f.read('app-1')).toEqual({ session: S, messages: [message('left'), message('entered', 12)] });
    expect(await steps(f, 'app-2')).toEqual(['held']);
  });

  it('is none where there is no listing, no engine session yet, no such session or no sminos', async () => {
    const f = fates({ 'app-1': S, 'app-new': null });
    expect(await f.read('app-1')).toEqual({ session: S, messages: [] });
    expect(await f.read('app-new')).toEqual({ session: null, messages: [] });
    expect(await f.read('nobody')).toEqual({ session: null, messages: [] });
    write(S, ['left']);
    expect(await fates(undefined, null).read('app-1')).toEqual({ session: S, messages: [] });
  });

  it('takes no file but this user’s own regular one within its bound, under an engine session’s name', async () => {
    write(T, ['left'], JSON.stringify({ v: 1, session: S, messages: [message('left')] }));
    symlinkSync(path(T), path(S));
    expect(await steps(fates())).toEqual([]);
    rmSync(path(S));
    write(S, [], `${JSON.stringify({ v: 1, session: S, messages: [message('left')] })}${' '.repeat(FATES_MAX_BYTES)}`);
    expect(await steps(fates())).toEqual([]);
    writeFileSync(join(home, 'outside.json'), JSON.stringify({ v: 1, session: '../outside', messages: [message('left')] }));
    expect(await steps(fates({ 'app-1': '../outside' }))).toEqual([]);
  });
});

describe('what became of a session’s messages, followed', () => {
  it('is told once at each change of the session’s own listing, and of no other’s', async () => {
    write(S, ['left']);
    const f = fates();
    await f.follow('app-1', endableClientRef('page'), true);
    await settle();
    expect(f.told).toEqual([]);
    write(S, ['entered']);
    await until(() => f.told.length === 1, 'word of the change');
    write(T, ['held']);
    write(S, ['entered']); // written again as it was
    await settle();
    expect(f.told).toEqual(['app-1']);
    write(S, ['left']);
    await until(() => f.told.length === 2, 'word of the step taken back');
    expect(await steps(f)).toEqual(['left']);
  });

  it('is told of the first listing the machine ever has', async () => {
    const f = fates();
    await f.follow('app-1', endableClientRef('page'), true);
    write(S, ['kept']);
    await until(() => f.told.length > 0, 'word of the listing');
    expect(await steps(f)).toEqual(['kept']);
  });

  it('watches while someone follows, and nothing once the last let go or ended', async () => {
    const f = fates();
    const [one, two] = [endableClientRef('one'), endableClientRef('two')];
    expect(f.watching.now).toBe(0);
    await f.read('app-1');
    expect(f.watching.now).toBe(0);
    await f.follow('app-1', one, true);
    await f.follow('app-1', one, true); // said again, it holds once
    await f.follow('app-2', two, true);
    expect(f.watching.now).toBe(1);
    await f.follow('app-1', one, false);
    await f.follow('app-1', one, false);
    expect(f.watching.now).toBe(1);
    two.end();
    expect(f.watching.now).toBe(0);
    write(S, ['left']);
    write(T, ['left']);
    await settle();
    expect(f.told).toEqual([]);
    // and a client that ended before it was heard holds nothing
    await f.follow('app-1', one, true);
    one.end();
    await f.follow('app-1', one, true);
    expect(f.watching.now).toBe(0);
  });

  it('goes on with the engine session a session’s record names next', async () => {
    write(S, ['left']);
    write(T, ['answered']);
    const f = fates({ 'app-1': S });
    await f.follow('app-1', endableClientRef('page'), true);
    await settle();
    f.engines['app-1'] = T;
    f.moved('app-1', T);
    await until(() => f.told.length === 1, 'word of the other listing');
    expect(await steps(f)).toEqual(['answered']);
    f.moved('app-1', T);
    write(S, ['entered']);
    await settle();
    expect(f.told).toEqual(['app-1']);
  });

  it('ends with the daemon', async () => {
    const f = fates();
    await f.follow('app-1', endableClientRef('page'), true);
    f.stop();
    expect(f.watching.now).toBe(0);
    await f.follow('app-2', endableClientRef('page'), true);
    expect(f.watching.now).toBe(0);
  });
});
