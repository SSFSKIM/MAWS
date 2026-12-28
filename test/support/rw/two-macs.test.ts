// RW8's two-Mac check without either Mac: which attempts it makes, what it calls a difference, and the host half's
// one-attempt connection. The attempts themselves need two Macs (the proposal page says what no test here shows).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex, PassThrough } from 'node:stream';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { NativeRoute } from './route';
import { attemptFile, MOST, noticed, owed, pairCells, readAttempts, rehearsed, report, reportText, round, runFile, type PairAttempt } from './two-macs';
import { interfacesPreload, Refused, serveSlot } from './two-macs-host';
import { endOf } from './two-macs-run';

const send = 'A/send:macos/direct/quick', drop = 'B/short-drop:macos/relay/quick', cold = 'A/cold-long:macos/relay/quick';
function made(key: string, ordinal: number, elapsed: Record<string, number>, more: Partial<PairAttempt> & { outcome?: string; rtt?: number; violations?: string[] } = {}): PairAttempt {
  const { outcome = 'ok', rtt = 10, violations = [], ...rest } = more;
  return { key, ordinal, started: true, quiet: true, route: null, load: { valid: true }, hostLoad: [21], phases: {},
    attempt: { outcome, elapsed, host: { snapshot: 5 }, rtt, violations } as PairAttempt['attempt'], ...rest };
}
const good = (ordinal: number) => made(send, ordinal, { feedback: 60, receipt: 80, displayed: 90 });

test('two rounds take each of the twenty cells once, in the simulated runs\' order, and the keys only when asked', () => {
  const first = round(0, false);
  expect(first).toHaveLength(20);
  expect(new Set(first.map((w) => w.key))).toEqual(new Set(pairCells(false).map((c) => c.key)));
  expect(new Set(first.map((w) => w.key.split('/')[1]!.split(':')[0]))).toEqual(new Set(['cold-long', 'switch', 'send', 'stop', 'short-drop']));
  expect(round(1, true).slice(20).map((w) => w.key)).toEqual(['A/terminal:macos/direct/quick', 'A/terminal:macos/relay/quick',
    'A/terminal-bulk:macos/direct/quick', 'A/terminal-bulk:macos/relay/quick']);
  expect(first.map((w) => w.key).filter(rehearsed).sort()).toEqual(['A', 'B'].flatMap((producer) =>
    ['send', 'short-drop'].flatMap((act) => ['direct', 'relay'].map((way) => `${producer}/${act}:macos/${way}/quick`))));
});

test('an attempt is judged by the owner\'s targets on its own round trip, past what the driver adds', () => {
  expect(noticed(made(cold, 0, { cold: 505 }, { rtt: 10 }))).toEqual([]); // 310 and the driver's 200
  expect(noticed(made(cold, 0, { cold: 511 }, { rtt: 10 }))).toEqual(['cold 511 ms, target 310']);
  expect(noticed(made(cold, 0, { cold: 511 }, { rtt: 60 }))).toEqual([]);
  expect(noticed(made(send, 0, { feedback: 90, receipt: 90, displayed: 9_000 }, { violations: ['text-loss'] }))).toEqual([]);
  expect(noticed(made(send, 0, { feedback: 90, receipt: 90, displayed: 95 }, { violations: ['duplicate'] }))).toEqual(['duplicate']);
  expect(noticed(made(drop, 0, { controllable: 60_000 }, { outcome: 'failed', route: 'link down' }))).toEqual(['failed (link down)']);
  const over = (ms: number) => made('A/short-drop:macos/direct/quick', 0, { controllable: 60_000 }, { outcome: 'failed', route: 'carrier switched', phases: { measurementMs: ms } });
  expect(noticed(over(422))).toEqual([]); // back over the relay, which the person does not see
  expect(noticed(over(1300))).toEqual(['controllable 1300 ms, target 1000']);
  expect(noticed({ ...over(422), error: 'the page went' })).toEqual(['failed (carrier switched)']);
  expect(noticed({ ...made(drop, 0, {}), attempt: null, error: 'page closed' })).toEqual(['acted, and no outcome was seen: page closed']);
});

test('a third attempt is made only where the first two leave a question, and never more than four', () => {
  const of = (...attempts: PairAttempt[]) => owed(attempts, false).find((w) => w.key === attempts[0]!.key);
  const slow = (ordinal: number) => made(send, ordinal, { feedback: 600, receipt: 610, displayed: 620 });
  const busy = (ordinal: number): PairAttempt => ({ ...good(ordinal), load: { valid: false } });
  expect(of(good(0))).toEqual({ key: send, ordinal: 1 });
  expect(of(good(0), good(1))).toBeUndefined();
  expect(of(good(0), slow(1))).toEqual({ key: send, ordinal: 2 });
  expect(of(good(0), slow(1), good(2))).toBeUndefined();
  expect(of(good(0), busy(1))).toEqual({ key: send, ordinal: 2 });
  expect(of(...Array.from({ length: MOST }, (_, i) => busy(i)))).toBeUndefined();
  // a failure on a busy Mac is still a failure
  expect(of(good(0), { ...made(send, 1, {}, { outcome: 'failed' }), load: { valid: false } })).toEqual({ key: send, ordinal: 2 });
});

test('the report says which cells differ, from the targets and from the simulated runs', () => {
  const verdict = (attempts: PairAttempt[], simulated?: number) => report(attempts, false, simulated === undefined ? undefined : {
    header: { maws: 'x' }, cells: [{ key: cold, rtt: { p50: 45 }, metrics: { cold: { p50: simulated } } }],
  }).cells.find((c) => c.key === attempts[0]!.key)!.verdict;
  const opens = (...ms: number[]) => ms.map((cold_, i) => made(cold, i, { cold: cold_ }));
  expect(verdict(opens(400, 420))).toBe('nothing to notice');
  expect(verdict(opens(400, 420), 380)).toBe('nothing to notice');
  expect(verdict(opens(400, 420), 300)).toBe('differs'); // both within the target, and 110 ms slower than simulated
  expect(verdict(opens(400))).toBe('not enough read');
  expect(verdict(opens(400, 900, 410))).toBe('nothing to notice'); // once in three, this network's jitter
  expect(verdict(opens(400, 900, 910))).toBe('differs');
  expect(verdict([...opens(400, 420), made(cold, 2, { cold: 60_000 }, { outcome: 'timeout' })])).toBe('differs');
  const text = reportText(report(opens(400, 900, 910), false));
  expect(text).toContain('1 of 20 cells differ, 19 could not be read, 3 attempts.');
  expect(text).toContain('| A/cold-long:macos/relay/quick | differs | 3 of 3 | 10 | cold 400 900 910 | cold 900 ms, target 310; cold 910 ms, target 310; host took 5 5 5; host load 21 21 21 |');
});

test('attempts are read back from their directory, and a dead one ends the run as the harness\'s fault', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rw-pair-'));
  try {
    writeFileSync(attemptFile(dir, send, 0), JSON.stringify(good(0)));
    writeFileSync(attemptFile(dir, send, 1), JSON.stringify({ ...good(1), attempt: null, started: false }));
    expect(readAttempts(dir, false).map((a) => a.ordinal)).toEqual([0, 1]);
  } finally { rmSync(dir, { recursive: true }); }
  expect(endOf(null)).toMatchObject({ fault: true, refused: true });
  expect(endOf({ ...good(0), attempt: null, started: false, load: null })).toMatchObject({ fault: true, refused: false, load: false });
  expect(endOf({ ...good(0), attempt: null, started: false, quiet: false })).toMatchObject({ fault: false, load: true });
  expect(endOf({ ...good(0), load: { valid: false } })).toMatchObject({ fault: false, load: true });
  expect(endOf(good(0))).toMatchObject({ end: 'as it should', fault: false, load: false });
});

test('the run file takes a tailnet address and a socket path macOS can hold, and nothing wider', () => {
  const ok = { collection: 'a'.repeat(32), hubPort: 47_950, address: '100.64.0.9', port: 47_960, socket: '/x/host.sock' };
  expect(runFile.safeParse(ok).success).toBe(true);
  for (const wrong of [{ address: '0.0.0.0' }, { address: '192.168.0.4' }, { socket: '/' + 'x'.repeat(110) }, { hubPort: 80 }])
    expect(runFile.safeParse({ ...ok, ...wrong }).success).toBe(false);
});

test('a real route adds no delay and no limit, dials the tailnet alone, and still checks its carrier', async () => {
  const route = new NativeRoute('macos/direct/quick', undefined, true);
  for (const target of ['http://192.168.0.4:80', 'http://example.com:80']) await expect(route.pipe('direct', target)).rejects.toThrow('loopback target');
  await expect(route.pipe('relay', 'http://100.64.0.9:80')).rejects.toThrow('loopback target'); // the hub is never on the network
  await expect(new NativeRoute('macos/direct/quick').pipe('direct', 'http://100.64.0.9:80')).rejects.toThrow('loopback target');
  // a 7 ms round trip is refused where 40 ms were added, and taken where the network is real; traffic is asked for in both
  const answer = async () => ({ carrier: 'direct', rtt: 7 });
  await expect(route.calibrate('x:macos/direct/quick#0', answer)).rejects.toThrow('unverified carrier round trip');
  const counters = route as unknown as { sent: number; received: number }; // what its pipes would count
  const ping = async () => { counters.sent++; counters.received++; return answer(); };
  expect((await route.calibrate('x:macos/direct/quick#0', ping))()).toMatchObject({ rtt: [7, 7, 7, 7, 7] });
});

test('the host\'s daemon is shown one address, and binds it for a direct attempt alone', () => {
  for (const direct of [true, false]) {
    const os = { networkInterfaces: () => ({ en0: [{ address: '192.168.0.4' }], utun4: [{ address: 'fd7a:115c:a1e0::9' }] }) };
    const bound: unknown[] = [];
    const Server = class { listen(...args: unknown[]) { bound.push((args[0] as { host: string }).host); } };
    runInNewContext(interfacesPreload('100.64.0.9', direct), { require: (name: string) => name === 'node:os' ? os : { Server } });
    expect(Object.values(os.networkInterfaces()).flat().map((n) => n.address)).toEqual(['100.64.0.9']);
    new Server().listen({ host: '100.64.0.9', port: 1 });
    expect(bound).toEqual([direct ? '100.64.0.9' : '127.0.0.1']);
  }
});

function connection() {
  const input = new PassThrough(), output = new PassThrough();
  const socket = Duplex.from({ readable: input, writable: output }) as unknown as Socket;
  const replies: Record<string, unknown>[] = [];
  output.on('data', (chunk: Buffer) => { for (const line of chunk.toString().trim().split('\n')) replies.push(JSON.parse(line) as Record<string, unknown>); });
  const ask = (id: number, op: string, more: object = {}) => input.write(JSON.stringify({ id, op, input: more }) + '\n');
  return { input, socket, replies, ask };
}
const served = (steps: string[]) => async (_: unknown, add: (step: () => Promise<unknown>) => void) => {
  add(async () => { steps.push('daemon ended'); });
  add(async () => { steps.push('producer ended'); });
  return { boot: { pid: 7 } as never, dispatch: async (op: string) => { steps.push(op); if (op === 'request') throw new Refused('not yet'); return { value: op }; } };
};

test('a host connection is one attempt: booted first, asked in order, and ended before its last reply', async () => {
  const steps: string[] = [], said: string[] = [];
  const { socket, replies, ask } = connection();
  const done = serveSlot(socket, served(steps), (line) => said.push(line));
  ask(1, 'boot'); ask(2, 'request'); ask(3, 'load'); ask(4, 'close'); // the daemon's no to one command ends nothing
  await done;
  expect(steps).toEqual(['request', 'load', 'producer ended', 'daemon ended']);
  await expect.poll(() => replies).toEqual([{ value: { pid: 7 }, id: 1, ok: true }, { refused: 'not yet', id: 2, ok: true }, { value: 'load', id: 3, ok: true }, { id: 4, ok: true }]);
  expect(said).toEqual(['attempt ended']);
});

test('a host connection that goes, or asks out of turn, still ends what it started, and tells the other side nothing', async () => {
  for (const [end, line] of [
    [(c: ReturnType<typeof connection>) => { c.socket.destroy(); }, /connection went|AbortError/],
    [(c: ReturnType<typeof connection>) => { c.ask(9, 'load'); }, /attempt failed/],
    [(c: ReturnType<typeof connection>) => { c.ask(2, 'boot'); }, /attempt failed/],
  ] as const) {
    const steps: string[] = [], said: string[] = [], c = connection();
    const done = serveSlot(c.socket, served(steps), (text) => said.push(text));
    c.ask(1, 'boot');
    await expect.poll(() => c.replies.length).toBe(1);
    end(c);
    await done;
    expect(steps).toEqual(['producer ended', 'daemon ended']);
    expect(said.join()).toMatch(line);
    expect(c.replies).toHaveLength(1);
  }
});
