// node --test scripts/rw-rollback.test.mjs. Synthetic profiles only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, test } from 'node:test';

const local = 'l'.repeat(22);
const far = 'r'.repeat(22);
const other = 's'.repeat(22);
const secret = 'SYNTHETIC-PRIVATE-TEXT';
let dir;
const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
const before = () => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => [f.name, readFileSync(join(f.parentPath, f.name), 'utf8')]);
const intents = (rows, rest = {}) => write('intents/intents.json', { version: 1, intents: rows, ...rest });
const op = { opId: 'o', opCreated: '2026-12-30T12:00:00.000Z', ledger: 'l' };
const row = {
  id: '11111111-1111-4111-8111-111111111111', kind: 'message', to: far + '/a', machine: secret, pressedAt: 1234, stands: 'out', conversation: null,
  named: null, draft: null, doubt: false, hidden: false, after: false, less: false, why: secret, messageUuid: null, queueId: null, request: null,
  appearance: null, lane: 'B', attempt: { ...op, name: 'session.send.waking', executor: 'engine-host' },
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rw12-offline-'));
  for (const folder of ['mawsd/endpoint', 'org', 'intents']) mkdirSync(join(dir, folder), { recursive: true });
  write('machine.json', { version: 1, ref: local, mintedAt: op.opCreated });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function check(status, ...args) {
  const files = before();
  const run = spawnSync('bash', [join(import.meta.dirname, 'rw-rollback.sh'), dir, ...args], { encoding: 'utf8' });
  assert.equal(run.status, status, run.stderr);
  assert.equal(run.stderr, '');
  assert.deepEqual(before(), files);
  for (const privateValue of [dir, secret, far, local, other, row.id]) assert.ok(!run.stdout.includes(privateValue));
  return JSON.parse(run.stdout);
}

test('local work and settled history need no network; running is never clear', () => {
  check(0);
  intents([{ ...row, stands: 'landed' }]);
  check(0);
  symlinkSync('not-present', join(dir, 'SingletonLock'));
  check(3);
  rmSync(join(dir, 'SingletonLock'));
  write('mawsd/mawsd.lock', {});
  check(3);
});

test('an exception covers only its exact remote, not an action, a second machine or this Mac', () => {
  intents([row]);
  assert.equal(check(2).out, 1);
  check(2, '--accept-offline', other);
  check(0, '--accept-offline', far);
  intents([row, { ...row, id: '22222222-2222-4222-8222-222222222222', to: other + '/b', stands: 'taken', hidden: true }]);
  check(2, '--accept-offline', far);
  check(0, '--accept-offline', far, '--accept-offline', other);
  intents([{ ...row, stands: 'unknown' }]);
  assert.equal(check(1, '--accept-offline', far).unknown, 1);
  intents([{ ...row, to: local + '/a', machine: null }]);
  check(1, '--accept-offline', far);
});

test('one intent under two keys counts once; review and a missing caption are not settled', () => {
  const wait = { until: 34, lane: 'B', mark: 'm', binding: 'b', point: null, back: false };
  intents([row], { waiting: [{ ...row, wait }] });
  assert.equal(check(2).out, 1);
  intents([], { waiting: [{ ...row, stands: 'asks', attempt: null, wait }] });
  check(1);
  intents([{ ...row, stands: 'not-sent', attempt: null, less: true, draft: secret }]);
  assert.equal(check(1).partial, 1);
});

test('an enrollment or unresolved new chat cannot disappear under a machine exception', () => {
  intents([], { starts: [{ tab: 't', machine: far, name: secret, message: row.id, pressedAt: 123, stands: 'unknown', session: null, why: null, op }] });
  check(1, '--accept-offline', far);
  intents([]);
  write('org/attempts.json', { version: 1, attempts: [{ id: 'i', name: secret, hub: secret, made: op.opCreated }] });
  check(1, '--accept-offline', far);
  write('org/attempts.json', { version: 1, attempts: [] });
  write('mawsd/endpoint/attempt.json', { version: 1, credentials: secret });
  check(1, '--accept-offline', far);
});

test('an old SSH job that never left is over; a handed-off one waits for the machine', () => {
  const job = { ref: far, under: secret, act: 'update', at: op.opCreated, last: op.opCreated, from: null, to: null, start: null, went: null };
  write('machine-upkeep.json', { version: 1, asked: [{ ...job, step: 'copying' }] });
  check(0);
  write('machine-upkeep.json', { version: 1, asked: [{ ...job, step: 'let-go' }] });
  check(2);
  check(0, '--accept-offline', far);
});

test('bad JSON, unknown shape, a link and a missing required file all fail closed without showing input', () => {
  writeFileSync(join(dir, 'intents/intents.json'), secret);
  check(3);
  intents([{ ...row, stands: secret }]);
  check(3);
  intents([], { [secret]: [] });
  check(3);
  intents([], { version: 2 });
  check(3);
  intents([]);
  symlinkSync('gone', join(dir, 'org/signing.json'));
  check(3);
  rmSync(join(dir, 'org/signing.json'));
  rmSync(join(dir, 'machine.json'));
  check(3);
});

test('a setup that ended is history, a restart or setup without an end needs the right machine', () => {
  const common = { ref: far, at: op.opCreated, under: secret, op };
  const things = [{ do: 'plugin-set', id: secret, end: null }];
  write('machine-setups.json', { version: 1, lists: [{ ...common, over: op.opCreated, lost: true, things }] });
  check(0);
  write('machine-setups.json', { version: 1, lists: [{ ...common, over: null, things }] });
  write('machine-presses.json', { version: 1, presses: [{ ...common, press: 'restart-chats', mark: null, taken: true }] });
  assert.deepEqual(check(2), { setup: 1, restart: 1 });
  check(0, '--accept-offline', far);
});

test('a missing or malformed required signing store and a torn enrollment are never accepted', () => {
  write('org/registration.json', {
    version: 1, hub: secret, org: secret, member: { id: secret, email: secret }, device: secret,
    pins: { roots: [secret], recoveryPub: secret }, anchor: { genesis: secret, version: 1, head: secret },
    registered: op.opCreated, signedOut: false, signing: true,
  });
  check(3);
  const signing = { version: 1, pending: null, deliveries: [], abandoned: [], lastAsked: null, lastNotified: null };
  write('org/signing.json', signing);
  check(0);
  write('org/signing.json', { ...signing, pending: secret });
  check(3);
  write('org/signing.json', signing);
  writeFileSync(join(dir, 'mawsd/endpoint/attempt.json'), secret);
  check(1);
});
