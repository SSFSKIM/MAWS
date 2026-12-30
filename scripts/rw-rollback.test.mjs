// node --test scripts/rw-rollback.test.mjs. Synthetic profiles only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { afterEach, beforeEach, test } from 'node:test';

const local = 'l'.repeat(22);
const far = 'r'.repeat(22);
const other = 's'.repeat(22);
const secret = 'SYNTHETIC-PRIVATE-TEXT';
let dir;
const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
const before = () => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => [f.name, readFileSync(join(f.parentPath, f.name), 'utf8')]);
const intents = (rows, rest = {}) => write('intents/intents.json', { version: 1, intents: rows, ...rest });
const op = { opId: 'o', opCreated: new Date().toISOString(), ledger: 'l' };
const row = {
  id: '11111111-1111-4111-8111-111111111111', kind: 'message', to: far + '/a', machine: secret, pressedAt: 1234, stands: 'out', conversation: null,
  named: null, draft: null, doubt: false, hidden: false, after: false, less: false, why: secret, messageUuid: null, queueId: null, request: null,
  appearance: null, lane: 'B', attempt: { ...op, name: 'session.send.waking', executor: 'engine-host' },
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rw12-offline-'));
  for (const folder of ['mawsd/endpoint', 'org', 'intents', 'home/.claude']) mkdirSync(join(dir, folder), { recursive: true });
  write('machine.json', { version: 1, ref: local, mintedAt: op.opCreated });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function check(status, ...args) {
  const files = before();
  const run = spawnSync('bash', [join(import.meta.dirname, 'rw-rollback.sh'), dir, ...args], { encoding: 'utf8', env: { ...process.env, HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: '' } });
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

test('no offline waiver for a visible submission the current app can settle without its machine', () => {
  for (const attempt of [
    { ...row.attempt, opCreated: new Date(Date.now() - 86_400_000).toISOString() },
    null, { plain: true, name: 'session.send' }, { ...row.attempt, executor: 'machine' },
  ]) {
    for (const stands of ['out', 'taken']) {
      intents([{ ...row, stands, attempt }]);
      check(1, '--accept-offline', far);
    }
  }
  intents([{ ...row, attempt: { ...row.attempt, opCreated: secret } }]);
  check(3, '--accept-offline', far);
});

test('a dismissed, unpinned unknown needs no receipt unless a draft or delivery remains', () => {
  const dismissed = { ...row, stands: 'unknown', hidden: true, machine: null, to: 'a' };
  intents([dismissed]);
  check(0);
  intents([dismissed], { starts: [{ tab: 't', machine: far, name: secret, message: row.id, pressedAt: 123, stands: 'started', session: 'a', why: null, op }] });
  assert.equal(check(1, '--accept-offline', far).unknown, 1);
  intents([{ ...dismissed, draft: secret }]);
  check(1);
  intents([{ ...dismissed, attempt: { ...row.attempt, key: { writer: secret, seq: 1 } } }]);
  check(1);
});

test('delegated provisioning and an unlisted legacy enrollment block unless removal is current', () => {
  const enrollment = {
    version: 1, state: 'hub-confirmed', name: secret, org: secret, ref: local, hub: secret, enrollment: 'e',
    credentials: { clientId: secret, clientSecret: secret }, at: op.opCreated,
  };
  const endpoint = (name, value) => write('mawsd/endpoint/' + name + '.json', value);
  endpoint('enrollment', { ...enrollment, state: 'org-listed' });
  check(0);
  endpoint('provisioning', { version: 1, private: secret });
  assert.equal(check(1).endpointEnrollment, 1);
  rmSync(join(dir, 'mawsd/endpoint/provisioning.json'));
  endpoint('enrollment', enrollment);
  assert.equal(check(1, '--accept-offline', far).endpointEnrollment, 1);
  const state = {
    org: secret, version: 1, prev: null, issued: op.opCreated, root: { keys: [], recoveryPub: 'B' + 'A'.repeat(86) },
    members: [], machines: [], machineNames: [], retired: [], revoked: [], delegations: [], projects: [],
  };
  const org = {
    version: 1, org: secret, pinned: { roots: [secret], recoveryPub: secret }, chain: [], hashes: [], acceptedTransitions: [],
    head: { state, sigs: [{ kid: 'A'.repeat(22), value: 'A'.repeat(86) }] }, certificates: { certs: [], retirements: [] }, highWater: 1,
  };
  const removed = { version: 1, enrollment: 'e', at: 1, told: true };
  endpoint('removed', removed);
  check(1);
  endpoint('org', org);
  check(0);
  state.machines.push({ ref: local, owners: 'org', name: 'desk', pub: state.root.recoveryPub });
  endpoint('org', org);
  check(1);
  endpoint('enrollment', { ...enrollment, state: secret });
  check(3);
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

test('every kind of setup change is read, and only one without an end waits', () => {
  const list = { ref: far, at: op.opCreated, under: secret, op };
  const kinds = [
    'plugin-add', 'plugin-update', 'plugin-on', 'plugin-off', 'plugin-set', 'plugin-remove', 'marketplace-add', 'marketplace-update', 'marketplace-remove',
    'connector-add', 'connector-put', 'connector-set', 'connector-remove', 'connector-signin', 'skill-put', 'skill-remove', 'text-put', 'text-remove',
    'setting-put', 'setting-remove', 'entry-add', 'entry-remove', 'run-put', 'run-remove', 'variable-put', 'variable-remove', 'maws-set', 'chat-put', 'chat-remove',
  ];
  const done = kinds.map((kind) => ({ do: kind, id: secret, end: { is: 'done' } }));
  const ended = [
    { do: 'plugin-add', id: secret, asks: true, end: { is: 'done', unset: true } },
    { do: 'skill-put', id: secret, without: [secret], end: { is: 'done', kept: 'trash' } },
    { do: 'text-put', id: secret, here: true, end: null },
    { do: 'run-put', id: secret, end: { is: 'changed', part: true, kept: 'folder' } },
  ];
  const lists = [{ ...list, over: op.opCreated, things: [...done, ...ended] }, { ...list, over: op.opCreated, refused: 'unavailable', things: done.map((thing) => ({ ...thing, end: null })) }];
  write('machine-setups.json', { version: 1, lists });
  check(0);
  for (const kind of kinds) {
    write('machine-setups.json', { version: 1, lists: [...lists, { ...list, over: null, things: [{ do: kind, id: secret, end: null }] }] });
    assert.deepEqual(check(2), { setup: 1 }, kind);
  }
  write('machine-setups.json', { version: 1, lists: [{ ...list, over: null, things: [{ do: secret, id: secret, end: null }] }] });
  check(3);
});

test('an interrupted change of this machine’s setup and files left on their way block, whatever is waived', () => {
  mkdirSync(join(dir, 'home/.claude/skills/.maws-' + row.id), { recursive: true });
  write('home/.claude/settings.json', { env: { KEY: secret } });
  check(0); // a folder of ours without its record was never moved into
  write('home/.claude/.maws-swap-' + row.id + '.json', { place: secret });
  assert.deepEqual(check(1, '--accept-offline', far), { interruptedSetup: 1 });
  rmSync(join(dir, 'home/.claude'), { recursive: true });
  check(0);
  mkdirSync(join(dir, 'mawsd/endpoint/customize-files'));
  check(0);
  writeFileSync(join(dir, 'mawsd/endpoint/customize-files/part'), secret);
  assert.deepEqual(check(1, '--accept-offline', far), { setupFiles: 1 });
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
  write('org/signing.json', { ...signing, [secret]: true });
  check(3);
  write('org/signing.json', { ...signing, pending: secret });
  check(3);
  write('org/signing.json', signing);
  writeFileSync(join(dir, 'mawsd/endpoint/attempt.json'), secret);
  check(1);
});
