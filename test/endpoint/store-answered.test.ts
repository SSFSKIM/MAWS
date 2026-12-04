// The hosted store's record of answers (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3; acceptance 9):
// `store-answered.json` as the endpoint's state keeps it, and the record (store/answered.ts) over it. A key's first answer
// is the only one; a part the hub confirmed is kept a week more and one it names gone is forgotten; a verdict waits for
// its press's receipt to be confirmed; the file belongs to one enrollment; one out of shape is moved aside, never written
// over, and nothing of it is held.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { STORE_PRESS_MAX_AGE_MS, type PressAnswer } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { EndpointState } from '../../src/endpoint/state/store';
import { AnswerBook, type AnsweredEntry } from '../../src/endpoint/store/answered';
import { answeredIn } from '../../src/endpoint/store/engine';
import { enrolledState, ENROLLED, scratch } from './store-rig';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const DAY_MS = 86_400_000;
const T0 = Date.parse('2026-12-03T09:00:00.000Z');
const KEEP = 7 * DAY_MS;

async function world() {
  const dir = join(scratch(cleanups, 'maws-store-answered-'), 'endpoint');
  await enrolledState(dir, ENROLLED);
  const lines: string[] = [];
  const clock = { now: T0 };
  const open = () => EndpointState.open(dir, { log: (line) => void lines.push(line), now: () => clock.now });
  const state = { current: open() };
  const book = () => {
    const io = answeredIn(() => state.current);
    const b = new AnswerBook({ read: io.read, write: io.write, now: () => clock.now, keepMs: KEEP, log: (line) => void lines.push(line) });
    b.load();
    return b;
  };
  return { dir, lines, clock, state, open, book, path: join(dir, 'store-answered.json') };
}

const receipt = (key: string, at = T0): PressAnswer => ({ v: 1, key, at: new Date(at).toISOString(), part: 'receipt', receipt: { verdict: 'applied', revision: 2 } });
const verdict = (key: string, line: string): PressAnswer => ({ v: 1, key, at: new Date(T0).toISOString(), part: 'verdict', line, verdict: { verdict: 'accepted' } });
const refusal = (key: string): PressAnswer => ({ v: 1, key, at: new Date(T0).toISOString(), part: 'refusal', refusal: 'malformed' });
const entry = (key: string, lines: Record<string, null> = {}): AnsweredEntry => ({ fingerprint: 'f'.repeat(64), kind: 'test', record: 't1', signed: new Date(T0).toISOString(), first: { answer: receipt(key), confirmed: null }, lines });
const shapeless = (key: string): AnsweredEntry => ({ shapeless: true, recorded: new Date(T0).toISOString(), first: { answer: refusal(key), confirmed: null } });

describe('the record of answers', () => {
  it('takes a key’s first answer once and never another, and keeps it across a restart', async () => {
    const w = await world();
    const b = w.book();
    expect(b.first('press-key-0001', entry('press-key-0001'), 0)).toBe(true);
    expect(b.first('press-key-0001', shapeless('press-key-0001'), 0)).toBe(false);
    expect(b.first('press-key-0002', shapeless('press-key-0002'), 0)).toBe(true);
    w.state.current = w.open();
    const again = w.book();
    expect(again.get('press-key-0001')).toEqual(entry('press-key-0001'));
    expect(again.get('press-key-0002')).toEqual(shapeless('press-key-0002'));
  });

  it('sends a verdict only once its press’s receipt was confirmed, and a part again until it is', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001', { 'line-key-0001': null }), 0);
    b.verdict('press-key-0001', 'line-key-0001', verdict('press-key-0001', 'line-key-0001'), b.generation);
    expect(b.unsent()).toEqual([receipt('press-key-0001')]);
    // named in neither list: nothing disposed of, sent again
    expect(b.disposed(b.unsent(), [], [], b.sends(b.unsent()))).toBe(true);
    expect(b.unsent()).toEqual([receipt('press-key-0001')]);
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], b.sends([receipt('press-key-0001')]));
    expect(b.unsent()).toEqual([verdict('press-key-0001', 'line-key-0001')]);
    b.disposed([verdict('press-key-0001', 'line-key-0001')], [{ key: 'press-key-0001', part: 'verdict', line: 'line-key-0001' }], [], b.sends([verdict('press-key-0001', 'line-key-0001')]));
    expect(b.unsent()).toEqual([]);
  });

  it('forgets a part the hub names gone, and a verdict whose receipt is gone is never sent', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001', { 'line-key-0001': null }), 0);
    b.disposed([receipt('press-key-0001')], [], [{ key: 'press-key-0001', part: 'receipt' }], b.sends([receipt('press-key-0001')]));
    expect(b.get('press-key-0001')).toBeUndefined();
    b.verdict('press-key-0001', 'line-key-0001', verdict('press-key-0001', 'line-key-0001'), b.generation);
    expect(b.unsent()).toEqual([]);
    expect(b.owed()).toEqual([]);
  });

  it('forgets nothing on an answer that names a part the call did not send', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001'), 0);
    expect(b.disposed([receipt('press-key-0001')], [{ key: 'press-key-elsewhere', part: 'receipt' }], [{ key: 'press-key-0001', part: 'receipt' }], b.sends([receipt('press-key-0001')]))).toBe(false);
    expect(b.get('press-key-0001')).toEqual(entry('press-key-0001'));
  });

  it('sends every part again, its verdicts after the receipt, when the press is handed again', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001', { 'line-key-0001': null }), 0);
    b.verdict('press-key-0001', 'line-key-0001', verdict('press-key-0001', 'line-key-0001'), b.generation);
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], b.sends([receipt('press-key-0001')]));
    b.disposed([verdict('press-key-0001', 'line-key-0001')], [{ key: 'press-key-0001', part: 'verdict', line: 'line-key-0001' }], [], b.sends([verdict('press-key-0001', 'line-key-0001')]));
    b.again('press-key-0001');
    expect(b.unsent()).toEqual([receipt('press-key-0001')]);
  });

  it('keeps nothing begun under an enrollment before the one held: no first answer, no verdict', async () => {
    const w = await world();
    const b = w.book();
    const before = b.generation;
    b.first('press-key-0001', entry('press-key-0001', { 'line-key-0001': null }), before);
    b.drop();
    b.load();
    expect(b.first('press-key-0002', entry('press-key-0002'), before)).toBe(false);
    expect(b.get('press-key-0002')).toBeUndefined();
    expect(b.first('press-key-0002', entry('press-key-0002'), b.generation)).toBe(true);
  });

  it('takes no reply to a send made before the press was handed again, and sends only parts still owed', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001', { 'line-key-0001': null }), b.generation);
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], b.sends([receipt('press-key-0001')]));
    b.verdict('press-key-0001', 'line-key-0001', verdict('press-key-0001', 'line-key-0001'), b.generation);
    // the verdict goes; before its reply, the press is handed again and every part is queued anew
    const batch = b.unsent();
    const sends = b.sends(batch);
    expect(batch.every((part) => b.owes(part))).toBe(true);
    b.again('press-key-0001');
    // the verdict is not owed now: its receipt goes first again
    expect(batch.map((part) => b.owes(part))).toEqual([false]);
    // the old reply names the verdict gone: it is the reply to the send before, and changes nothing
    b.disposed(batch, [], [{ key: 'press-key-0001', part: 'verdict', line: 'line-key-0001' }], sends);
    expect(b.unsent()).toEqual([receipt('press-key-0001')]);
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], b.sends([receipt('press-key-0001')]));
    expect(b.unsent()).toEqual([verdict('press-key-0001', 'line-key-0001')]);
  });

  it('ends a press’s send round with its entry: a reply to a send made before the entry was forgotten moves nothing of a new one', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001'), b.generation);
    const sends = b.sends(b.unsent());
    // the hub names the receipt gone, and the entry is forgotten; the press comes back and is answered anew
    b.disposed([receipt('press-key-0001')], [], [{ key: 'press-key-0001', part: 'receipt' }], b.sends([receipt('press-key-0001')]));
    expect(b.get('press-key-0001')).toBeUndefined();
    b.first('press-key-0001', entry('press-key-0001'), b.generation);
    // a late reply to the first send, confirming it, is no reply to the entry made since
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], sends);
    expect(b.unsent()).toEqual([receipt('press-key-0001')]);
  });

  it('keeps a confirmed part a week more, and an entry no longer than its press’s age and a week, whatever the hub said', async () => {
    const w = await world();
    const b = w.book();
    b.first('press-key-0001', entry('press-key-0001'), 0);
    b.first('press-key-0002', entry('press-key-0002'), 0);
    b.disposed([receipt('press-key-0001')], [{ key: 'press-key-0001', part: 'receipt' }], [], b.sends([receipt('press-key-0001')]));
    w.clock.now = T0 + 6 * DAY_MS;
    b.prune();
    expect(b.get('press-key-0001')).toBeDefined();
    w.clock.now = T0 + 8 * DAY_MS;
    b.prune();
    expect(b.get('press-key-0001')).toBeUndefined();
    expect(b.get('press-key-0002')).toBeDefined(); // never confirmed: kept while its press may still be handed
    w.clock.now = T0 + STORE_PRESS_MAX_AGE_MS + KEEP + 1;
    b.prune();
    expect(b.get('press-key-0002')).toBeUndefined();
  });
});

describe('store-answered.json', () => {
  it('out of shape, is moved aside under a stale- name, logged, and nothing of it is held; the next answer starts a new one', async () => {
    const w = await world();
    fs.writeFileSync(w.path, '{"v": 1, "presses": "not these"}', { mode: 0o600 });
    const b = w.book();
    expect(b.get('press-key-0001')).toBeUndefined();
    expect(fs.existsSync(w.path)).toBe(false);
    const aside = fs.readdirSync(w.dir).filter((name) => name.startsWith('stale-'));
    expect(aside.some((name) => fs.existsSync(join(w.dir, name, 'store-answered.json')))).toBe(true);
    expect(w.lines.filter((l) => l.includes('store-answered.json does not hold its shape'))).toHaveLength(1);
    expect(b.first('press-key-0001', entry('press-key-0001'), 0)).toBe(true);
    expect(JSON.parse(fs.readFileSync(w.path, 'utf8'))).toMatchObject({ presses: { 'press-key-0001': {} } });
  });

  it('with a part where it does not belong, is moved aside and nothing of it is held', async () => {
    for (const presses of [
      { 'press-key-0001': { shapeless: true, recorded: new Date(T0).toISOString(), first: { answer: receipt('press-key-0001'), confirmed: null } } }, // a receipt for a press out of shape
      { 'press-key-0001': { ...entry('press-key-0001'), first: { answer: verdict('press-key-0001', 'line-key-0001'), confirmed: null } } }, // a verdict as a first answer
      { 'press-key-0001': { ...entry('press-key-0001'), lines: { 'line-key-0001': { answer: verdict('press-key-0002', 'line-key-0001'), confirmed: null } } } }, // another press's verdict
      { 'press-key-0001': { ...entry('press-key-0001'), lines: { 'line-key-0001': { answer: verdict('press-key-0001', 'line-key-0002'), confirmed: null } } } }, // another line's verdict
      { 'press-key-0002': entry('press-key-0001') }, // an entry under another key than its answer's
    ]) {
      const w = await world();
      fs.writeFileSync(w.path, JSON.stringify({ v: 1, of: { ...ENROLLED }, presses }), { mode: 0o600 });
      const b = w.book();
      expect(Object.keys(presses).map((key) => b.get(key))).toEqual([undefined]);
      expect(fs.existsSync(w.path)).toBe(false);
    }
  });

  it('made under another authority, is nothing held', async () => {
    const w = await world();
    w.book().first('press-key-0001', entry('press-key-0001'), 0);
    const file = JSON.parse(fs.readFileSync(w.path, 'utf8')) as { of: { org: string } };
    file.of.org = 'org-before';
    fs.writeFileSync(w.path, JSON.stringify(file), { mode: 0o600 });
    w.state.current = w.open();
    expect(w.book().get('press-key-0001')).toBeUndefined();
  });

  it('is moved aside with the store’s files when another authority is claimed, and at an unenrolment', async () => {
    const w = await world();
    w.book().first('press-key-0001', entry('press-key-0001'), 0);
    w.state.current.claimRecords({ org: 'org-next', hub: ENROLLED.hub, recoveryPub: 'recovery-two' }, T0);
    expect(fs.existsSync(w.path)).toBe(false);
    const again = await world();
    again.book().first('press-key-0001', entry('press-key-0001'), 0);
    const { aside } = await again.state.current.unenroll(T0);
    expect(fs.existsSync(again.path)).toBe(false);
    expect(fs.existsSync(join(aside, 'store-answered.json'))).toBe(true);
  });
});
