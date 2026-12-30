// RW12, run by rw-transition.sh. Bundle each reader with its own schemas (including @shared)
// so an old writer cannot accidentally pass by using a new parser. All state is synthetic.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import crypto from 'node:crypto';
import process from 'node:process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const scratch = mkdtempSync(join(tmpdir(), 'rw12-readers-'));
const ref = 'r'.repeat(22);
const mark = { version: 3, hash: 'hash', certified: {} };
const log = (line) => console.log('reader:', line);

async function readers(root, name) {
  const outfile = join(scratch, name + '.cjs');
  await build({
    stdin: {
      contents: `
        export { Index } from './src/services/index/index';
        export { summary } from './test/support/index-fixture';
        export { PERSON_FACTS_VERSION } from './src/shared/triage/facts';
        export { FileSessionStateStore } from './src/engine-host/store/file-session-state-store';
        export { intentStore } from './src/main/intents/store';
        export { OpLedger } from './src/shared/host/op-ledger';
        export { openRemoteQuestions } from './src/main/attention/remote-questions';
        export { openLinks } from './src/main/ssh-add/links';
        export { TabStore } from './src/main/browser/tabs';
        export { SessionMachines } from './src/main/browser/machines';
        export { DEFAULT_PARTITION } from './src/shared/browser/tab';
        export { readTabsFile, TabsFileWriter } from './src/main/browser/persist';
        export { createKeptStore } from './src/main/keep/sealed-store';
      `, resolveDir: root,
    },
    alias: { '@shared': join(root, 'src/shared'), 'org-protocol': join(root, 'apps/org-protocol/src/index.ts') },
    nodePaths: [join(import.meta.dirname, '../node_modules')],
    bundle: true, platform: 'node', format: 'cjs', outfile,
  });
  return createRequire(import.meta.url)(outfile);
}

function drafts(old, current) {
  const db = join(scratch, 'index.sqlite');
  const before = new old.Index(db);
  const facts = (v) => ({ v, promptAt: null, presentAt: null, addressed: null, error: null, unsure: null, script: false });
  const first = old.summary({ directory: scratch, person: facts(old.PERSON_FACTS_VERSION) });
  const id = before.sessions.upsertFromSummary(first).record.appId;
  const draft = { doc: { type: 'doc', content: [{ type: 'text', text: 'Unsent' }] }, attachments: [], updatedAt: new Date().toISOString() };
  const member = 'b'.repeat(32);
  before.drafts.set(id, draft);
  before.drafts.set(id, draft, member);
  assert.equal(before.sessions.bindings()[0].facts, true);
  before.close();

  const next = new current.Index(db);
  assert.equal(next.sessions.bindings()[0].facts, old.PERSON_FACTS_VERSION === current.PERSON_FACTS_VERSION);
  assert.equal(next.sessions.upsertFromSummary({ ...first, person: facts(current.PERSON_FACTS_VERSION) }).record.appId, id);
  const second = current.summary({ directory: scratch, sessionId: crypto.randomUUID(), person: facts(current.PERSON_FACTS_VERSION) });
  const other = next.sessions.upsertFromSummary(second).record.appId;
  assert.equal(next.sessions.onlySession(other), second.sessionId);
  assert.deepEqual(next.drafts.get(id), draft);
  assert.deepEqual(next.drafts.get(id, member), draft);
  next.drafts.set(id, null, member, draft.updatedAt);
  next.drafts.set(other, draft);
  next.close();

  const back = new old.Index(db);
  assert.deepEqual(back.drafts.get(id), draft);
  assert.deepEqual(back.drafts.get(other), draft);
  assert.equal(back.drafts.get(id, member), null);
  assert.throws(() => back.drafts.set(id, draft, member, draft.updatedAt), /no longer the one kept/);
  assert.equal(back.sessions.get(other).person.v, current.PERSON_FACTS_VERSION);
  back.sessions.upsertFromSummary({ ...second, person: facts(old.PERSON_FACTS_VERSION) });
  back.sessions.setPinned(other, true);
  back.close();

  const again = new current.Index(db);
  assert.equal(again.sessions.get(other).pinned, true);
  assert.equal(again.sessions.onlySession(other), second.sessionId);
  again.close();
  console.log('RW12: owner and member drafts, stale clear, new and old chats, facts', old.PERSON_FACTS_VERSION, current.PERSON_FACTS_VERSION);
}

async function queue(old, current) {
  const id = 'app-a';
  const before = new old.FileSessionStateStore(scratch);
  const at = new Date().toISOString();
  const queue = {
    paused: true,
    entries: [{ queueId: 'q', appSessionId: id, state: 'queued', content: 'Queued', createdAt: at, messageUuid: null, submittedAt: null, uncertain: false, steer: false }],
    steers: [{ messageUuid: 'm', content: 'Steer', createdAt: at }],
  };
  const grants = { allow: ['Read'] };
  const spec = {
    appSessionId: id, cwd: scratch, additionalDirectories: [], model: 'sonnet', effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
    resume: null, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
  };
  await before.saveQueue(id, queue);
  await before.saveGrants(id, grants);
  await before.saveLaunchSpec(id, spec);
  await before.saveKeep(id, true);
  await before.saveSheetHold(id, ['held']);
  for (const build of [current, old, current]) {
    const store = new build.FileSessionStateStore(scratch);
    assert.deepEqual(await store.loadQueue(id), { ...queue, corrupt: null });
    assert.deepEqual(await store.loadGrants(id), grants);
    assert.equal(await store.loadKeep(id), true);
    assert.deepEqual(await store.loadSheetHold(id), ['held']);
    assert.deepEqual(await store.loadLaunchSpec(id), spec);
    await store.saveLaunchSpec(id, build === current ? { ...spec, enter: ['cmd'] } : spec);
  }
  console.log('RW12: queue, steer, grants, launch, Keep and held questions');
}

async function intentions(old, current) {
  const path = join(scratch, 'intents.json');
  const now = Date.now();
  const opCreated = new Date(now).toISOString();
  const sent = {
    id: crypto.randomUUID(), kind: 'message', to: ref + '/a', machine: ref, pressedAt: now, stands: 'out', conversation: 'c', named: 'n',
    draft: null, doubt: false, hidden: false, after: false, less: false, why: null, messageUuid: null, queueId: null, request: null, appearance: null, lane: 'B',
    attempt: { opId: crypto.randomUUID(), opCreated, executor: 'engine-host', ledger: 'engine', name: 'session.send' },
  };
  const wait = { ...sent, id: crypto.randomUUID(), stands: 'waits', attempt: null, wait: { until: now + 86_400_000, lane: 'B', mark: 's', binding: 'b', point: { name: 'p', mark: 'm' }, back: false } };
  const before = old.intentStore(path, log);
  await before.load();
  await before.save(() => [sent, wait], true);
  const next = current.intentStore(path, log);
  assert.deepEqual(await next.load(), [sent, wait]);
  next.mark = mark;
  const ledger = current.OpLedger.open(scratch, 'ops.jsonl');
  const op = { opId: crypto.randomUUID(), opCreated, ledger: ledger.name };
  const start = { tab: 'tab', machine: ref, name: 'name', message: sent.id, pressedAt: now, stands: 'going', session: null, why: null, op };
  const claim = { member: 'm', device: 'd', fingerprint: 'f', target: 't', name: 'session.spawn', context: { startFolder: 'fo' } };
  assert.equal(ledger.begin(op.opId, opCreated, claim, () => null).kind, 'claimed');
  assert.ok(ledger.finish(op.opId, { id: 'once' }));
  ledger.query('missing', opCreated, true);
  const caption = { ...sent, id: crypto.randomUUID(), lane: 'A', attempt: { ...sent.attempt, name: 'laneA.media', caption: true } };
  const notSent = { ...sent, id: crypto.randomUUID(), stands: 'not-sent', draft: 'base', less: true, attempt: null };
  await next.save(() => [sent, wait, caption, notSent], true);
  await next.saveStarts(() => [start]);
  const prior = old.intentStore(path, log);
  const kept = await prior.load();
  assert.deepEqual(kept.filter((one) => one.id === sent.id || one.id === wait.id), [sent, wait]);
  assert.deepEqual(await current.intentStore(path, log).starts(), [start]);
  await prior.save(() => kept, true);
  const after = current.intentStore(path, log);
  const records = await after.load();
  assert.deepEqual(records.filter((one) => one.id === sent.id || one.id === wait.id), [sent, wait]);
  // Report the known downgrade costs separately: never turn a missing old receipt into a claim that it is safe to retry.
  console.log('RW12: after older writer, starts left', (await after.starts()).length, 'of 1, media records', records.length - 2, 'of 2, mark', Boolean(after.mark));
  for (const build of [old, current]) {
    const read = build.OpLedger.open(scratch, 'ops.jsonl');
    assert.equal(read.name, op.ledger);
    assert.deepEqual(read.begin(op.opId, opCreated, claim, () => null), { kind: 'answered', answer: { state: 'done', result: { id: 'once' } } });
    assert.equal(read.begin('missing', opCreated, claim, () => null).answer.reason, 'tombstoned');
  }
}

function remembered(old, current) {
  const file = join(scratch, 'links');
  const questions = join(scratch, 'questions');
  const tabs = join(scratch, 'tabs');
  const link = { ref, host: { alias: 'studio' }, platform: 'darwin', arch: 'arm64', mawsd: null };
  old.openLinks({ file, log }).record(link);
  const first = old.openRemoteQuestions(questions);
  first.add(ref, 'a');
  first.commit();
  const next = current.openRemoteQuestions(questions);
  assert.ok(next.has(ref, 'a'));
  next.departures.tell(new Map(), mark);
  const prior = old.openRemoteQuestions(questions);
  assert.ok(prior.has(ref, 'a'));
  prior.add(ref, 'b');
  prior.commit();
  assert.deepEqual(current.openRemoteQuestions(questions).departures.mark(), mark);
  for (const build of [current, old]) {
    const links = build.openLinks({ file, log });
    assert.deepEqual(links.read(null), [link]);
    links.record(link);
  }
  const tab = { tabId: 'b_aaaaaaaaaaaa', appSessionId: 'App-A', partition: current.DEFAULT_PARTITION, url: 'http://127.0.0.1:9000/', title: 'Tab', favicon: null, zoom: 1, createdAt: 'c', lastShownAt: 'l', machine: ref };
  const data = { version: 1, tabs: [tab], selected: { 'App-A': tab.tabId }, mark };
  const save = (build, value) => {
    const writer = new build.TabsFileWriter(tabs, () => value);
    writer.markDirty();
    writer.flushSync();
  };
  save(current, data);
  const read = old.readTabsFile(tabs);
  assert.equal(read.broken, false);
  assert.equal(read.file.tabs[0].forward.machine, ref);
  // The browser rewrites its snapshot, not the parsed object: the difference matters for fields unknown to it.
  const keys = (file) => [...file.tabs.map((one) => one.appSessionId), ...Object.keys(file.selected)];
  const machines = new old.SessionMachines('l'.repeat(22), read.file.machines, keys(read.file));
  const snapshot = new old.TabStore({ restored: read.file }).snapshot();
  save(old, { ...snapshot, ...machines.kept(keys(snapshot)) });
  const after = { version: 1, selected: data.selected, tabs: [{ ...tab, url: 'http://localhost:9000/' }] };
  assert.deepEqual(current.readTabsFile(tabs), { broken: false, file: after });
  console.log('RW12: SSH link, remembered question and its mark; browser keeps machine, loses mark and rewrites 127.0.0.1 to localhost');
}

async function sealed(old, current) {
  // A private keychain stand-in; the product still seals and opens the payloads.
  const dir = mkdtempSync(join(scratch, 'sealed-'));
  const keychain = { usable: async () => true, seal: async (s) => Buffer.from(s), open: async (b) => ({ text: b.toString(), reseal: false }) };
  const deps = { dir, ensure: async () => true, keychain, stands: () => 'yes', now: Date.now, log };
  let count = 0;
  for (const build of [old, current, old, current]) {
    const store = build.createKeptStore(deps);
    for (const kind of ['message', 'copy', 'draft']) {
      const at = { kind, machine: ref, session: 'a', lane: 'B', id: '1' };
      if (count) assert.equal((await store.read(at)).value.toString(), 'synthetic ' + (count - 1));
      assert.ok(await store.put(at, { mark: 'm', binding: 'b' }, Buffer.from('synthetic ' + count)));
    }
    count++;
  }
  console.log('RW12: sealed values (stand-in Keychain)');
}

try {
  const old = await readers(resolve(process.argv[2]), 'prior');
  const current = await readers(join(import.meta.dirname, '..'), 'current');
  drafts(old, current);
  await queue(old, current);
  await intentions(old, current);
  remembered(old, current);
  await sealed(old, current);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
