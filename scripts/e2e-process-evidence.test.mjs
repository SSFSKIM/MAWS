import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { URL } from 'node:url';
import { captureAllowed, processEvidence, writeTimingEvidence } from '../e2e/support/process-evidence.mjs';

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-process-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// Real current file envelopes, not engine-only fragments that the product's strict parser would reject.
const machineSettings = (binaryPath = null) => ({
  version: 1,
  engine: { binaryPath, subagentModel: null, memoryBudgetMiB: null, statefulMcpServers: [], memoryBudget: { enabled: true }, mcpServers: [], launchProfile: { plugins: { off: [] }, hooks: 'user' } },
  gateway: { defaultRoute: 'gateway', relayUnreachable: 'ask', offerDirect: true },
  permissions: { autoFallback: 'acceptEdits' }, mods: { toHuman: { enabled: true } },
  supervisor: { idleExitMinutes: 10 }, artifacts: { defaultDesignSystem: null, spaceDesignSystems: {} }, sessions: { archiveInactiveDays: null },
});
const clientSettings = () => ({
  version: 21, theme: 'light', keymap: {},
  notifications: { enabled: true, sound: false, kinds: { turnFinished: true, approvals: true, questions: true, planReviews: true, errors: true, heldPeerMessages: false, asyncInput: true, essential: true } },
  usage: { nearLimitPercent: 90 }, appearance: { monoFont: null, transcriptWidth: 768 }, voice: { locale: null },
  browser: { profile: null, searchUrl: 'https://www.google.com/search?q=%s', linkTarget: 'in-app', bookmarksBar: 'shown' },
  supervisor: { keepRunningDefault: true, shape: 'daemon' }, artifacts: { commentsView: 'expand' },
});
const legacySettings = (binaryPath = null) => {
  const client = clientSettings();
  const machine = machineSettings(binaryPath);
  return { ...client, ...machine, version: 20, supervisor: { ...client.supervisor, ...machine.supervisor }, artifacts: { ...client.artifacts, ...machine.artifacts } };
};
const settingsFor = (name, bin) => name === 'machine-settings.json' ? machineSettings(bin) : legacySettings(bin);

test('raw streams stay in private profile staging until finish authorizes publication', (t) => {
  const dir = scratch(t);
  const profile = join(dir, 'profile');
  const output = join(dir, 'output');
  const evidence = processEvidence(output, profile);
  const child = { stdout: new PassThrough(), stderr: new PassThrough() };
  evidence.capture(child);
  child.stdout.write('synthetic startup\n');
  child.stderr.write('synthetic warning\n');
  assert.deepEqual(readdirSync(output), [], 'a killed worker must leave no raw files for a public artifact upload');
  const stage = join(profile, readdirSync(profile)[0]);
  assert.ok(statSync(stage).isDirectory());
  assert.equal(statSync(stage).mode & 0o077, 0, 'staging is private to the current user');
  assert.equal(readdirSync(stage).length, 2);
  evidence.finish();
  assert.equal(existsSync(stage), false);
  assert.deepEqual(readdirSync(output).map((file) => readFileSync(join(output, file), 'utf8')).sort(), ['synthetic startup\n', 'synthetic warning\n']);
});

// Ticket 784: the pty host's log, in the mawsd directory's `pty-host/`, published beside mawsd's under the same rules
// (a launch passes its profile's mawsd directory, so a failed scene keeps what the daemon and the pty host logged)
test('publishes the pty host’s log generations beside mawsd’s, redacted, and refuses only an inherited one', (t) => {
  const dir = scratch(t);
  const profile = join(dir, 'profile');
  const daemon = join(profile, 'mawsd');
  mkdirSync(join(profile, 'supervisor'), { recursive: true });
  mkdirSync(join(daemon, 'pty-host'), { recursive: true });
  const evidence = processEvidence(join(dir, 'output'), profile, () => true, { ...process.env, MAWS_TEST_SECRET_TOKEN: 'ptyhostlogsecret' }, { daemon });
  writeFileSync(join(daemon, 'mawsd.log'), 'pty-host.sock: client connected\n');
  writeFileSync(join(daemon, 'pty-host', 'host.log'), '[host] shell environment capture failed\n');
  writeFileSync(join(daemon, 'pty-host', 'host.log.1'), 'pty host starting with ptyhostlogsecret\n');
  writeFileSync(join(daemon, 'pty-host', 'host.token'), 'not evidence');
  evidence.finish();
  rmSync(profile, { recursive: true });
  const files = readdirSync(join(dir, 'output')).sort();
  assert.deepEqual(files.map((name) => name.replace(/^engine-host-[0-9a-f-]{36}/, '<id>')).sort(), ['<id>.mawsd.log', '<id>.pty-host.log', '<id>.pty-host.previous.log']);
  const read = (suffix) => readFileSync(join(dir, 'output', files.find((name) => name.endsWith(suffix))), 'utf8');
  assert.equal(read('.pty-host.log'), '[host] shell environment capture failed\n');
  assert.equal(read('.pty-host.previous.log'), 'pty host starting with [REDACTED]\n', 'redacted');

  const reused = join(dir, 'reused');
  mkdirSync(join(reused, 'mawsd', 'pty-host'), { recursive: true });
  writeFileSync(join(reused, 'mawsd', 'pty-host', 'host.log'), 'an earlier run\n');
  const again = processEvidence(join(dir, 'again'), reused, () => true, process.env, { daemon: join(reused, 'mawsd'), host: false });
  writeFileSync(join(reused, 'mawsd', 'mawsd.log'), 'this run\n');
  again.finish();
  assert.deepEqual(readdirSync(join(dir, 'again')).map((name) => name.replace(/^engine-host-[0-9a-f-]{36}/, '<id>')).sort(), ['<id>.mawsd.log', '<id>.pty-host-excluded.log']);
});

test('a reused profile never publishes either inherited host generation, even after rotation, while new main streams remain eligible', (t) => {
  const dir = scratch(t);
  for (const previous of ['host.log', 'host.log.1']) {
    const userData = join(dir, previous);
    const supervisor = join(userData, 'supervisor');
    const output = join(dir, `${previous}-output`);
    mkdirSync(supervisor, { recursive: true });
    writeFileSync(join(supervisor, previous), 'private transcript from an earlier excluded credentialed launch\n');
    const evidence = processEvidence(output, userData);
    const child = { stdout: new PassThrough() };
    evidence.capture(child);
    child.stdout.write('current replay startup\n');
    if (previous === 'host.log') renameSync(join(supervisor, 'host.log'), join(supervisor, 'host.log.1'));
    writeFileSync(join(supervisor, 'host.log'), 'current host generation mixed with prior profile state\n');
    evidence.finish();
    const files = readdirSync(output);
    assert.equal(files.length, 2);
    const main = files.find((file) => file.endsWith('.stdout.log'));
    assert.equal(readFileSync(join(output, main), 'utf8'), 'current replay startup\n');
    const marker = files.find((file) => file.endsWith('.host-excluded.log'));
    assert.ok(marker, 'host provenance exclusion must be explicit and compatible with measured uploads');
    assert.equal(readFileSync(join(output, marker), 'utf8'), 'Host log evidence excluded: profile already contained host logs.\n');
  }
});

test('oversized streams retain bounded startup and shutdown bytes with exact dropped counts, without changing other listeners', (t) => {
  const dir = scratch(t);
  const output = join(dir, 'output');
  const profile = join(dir, 'profile');
  const evidence = processEvidence(output, profile);
  const child = { stdout: new PassThrough(), stderr: new PassThrough() };
  evidence.capture(child);
  const stage = join(profile, readdirSync(profile)[0]);
  const markers = [];
  for (const name of ['stdout', 'stderr']) {
    const payload = Buffer.from(`[engine-host] ${name} startup\n${'x'.repeat(2 * 1024 * 1024)}\n[engine-host] discarded middle\n${'y'.repeat(2 * 1024 * 1024)}\n[engine-host] ${name} shutdown\n`);
    const seen = createHash('sha256');
    child[name].on('data', (chunk) => seen.update(chunk));
    if (name === 'stdout') child[name].write(payload); // one chunk larger than the whole capture budget
    else for (let offset = 0; offset < payload.length; offset += 33727) child[name].write(payload.subarray(offset, offset + 33727));
    assert.equal(seen.copy().digest('hex'), createHash('sha256').update(payload).digest('hex'));
    assert.deepEqual(readdirSync(output), []);
    const filename = readdirSync(stage).find((file) => file.endsWith(`.${name}.log`));
    const staged = join(stage, filename);
    assert.ok(statSync(staged).size <= 1024 * 1024, `${name} must be bounded before finish, too`);
    assert.ok(readFileSync(staged, 'utf8').startsWith(`[engine-host] ${name} startup\n`));
    markers.push({ name, file: join(output, filename), payload });
  }
  evidence.finish();
  evidence.finish();
  let expectedUtility = '';
  for (const { name, file, payload } of markers) {
    const bytes = readFileSync(file);
    assert.ok(bytes.length <= 1024 * 1024, `${name} must stay bounded after finish`);
    const marker = /\n\[process-evidence: dropped (\d+) bytes\]\n/.exec(bytes.toString('utf8'));
    assert.ok(marker, 'truncation must be explicit');
    const head = bytes.subarray(0, marker.index);
    const tail = bytes.subarray(marker.index + Buffer.byteLength(marker[0]));
    assert.ok(head.length > 0 && tail.length > 0);
    assert.ok(head.equals(payload.subarray(0, head.length)), 'startup bytes must be unchanged');
    assert.ok(tail.equals(payload.subarray(-tail.length)), 'shutdown bytes must be unchanged');
    assert.equal(Number(marker[1]), payload.length - head.length - tail.length);
    expectedUtility += `[engine-host] ${name} startup\n${marker[0].trim()}\n[engine-host] ${name} shutdown\n`;
    child[name].write('late bytes after finish\n');
    assert.ok(readFileSync(file).equals(bytes));
    assert.equal(child[name].listenerCount('data'), 1);
  }
  const utility = readdirSync(output).find((file) => file.endsWith('.utility.log'));
  assert.equal(readFileSync(join(output, utility), 'utf8'), expectedUtility);
});

test('a transient real-engine switch restored before finish cannot publish stream, utility or host credentials', (t) => {
  const dir = scratch(t);
  const userData = join(dir, 'profile');
  const output = join(dir, 'output');
  mkdirSync(join(userData, 'supervisor'), { recursive: true });
  const env = { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: '/scratch/replay-engine', CUSTOM_SECRET: ['opaque', 'launch', 'secret', '123'].join('-') };
  const options = { file: 'ordinary.spec.ts', userData, env, syntheticEngineBin: env.MAWS_E2E_ENGINE_BIN };
  const evidence = processEvidence(output, userData, () => captureAllowed(options), env);
  const settings = join(userData, 'machine-settings.json');
  writeFileSync(settings, JSON.stringify(machineSettings('/installed/claude')));
  const credentials = 'Bearer transientBearer.abc sk-ant-credential123 alice@company.com opaque-launch-secret-123';
  const safe = 'Bearer [REDACTED] sk-ant-[REDACTED] owner@redacted.invalid [REDACTED]';
  const child = { stdout: new PassThrough(), stderr: new PassThrough() };
  evidence.capture(child);
  child.stdout.write(`[engine-host] startup ${credentials}\n`);
  child.stdout.write('x'.repeat(2 * 1024 * 1024));
  child.stdout.write(`\n[engine-host] shutdown ${credentials}\n`);
  child.stderr.write(`stderr ${credentials}\n`);
  writeFileSync(join(userData, 'supervisor', 'host.log'), `host startup ${credentials}\n${'h'.repeat(2 * 1024 * 1024)}\nhost shutdown ${credentials}\n`);
  writeFileSync(join(userData, 'supervisor', 'host.log.1'), `previous ${credentials}\n`);
  writeFileSync(settings, JSON.stringify(machineSettings()));
  assert.equal(captureAllowed(options), true, 'initial/final provenance cannot observe the transient engine');
  assert.deepEqual(readdirSync(output), []);
  evidence.finish();
  const files = readdirSync(output);
  assert.equal(files.length, 5);
  for (const file of files) {
    const text = readFileSync(join(output, file), 'utf8');
    for (const credential of ['transientBearer.abc', 'credential123', 'alice@company.com', env.CUSTOM_SECRET]) assert.ok(!text.includes(credential), `${file} must not expose a credential`);
    assert.ok(statSync(join(output, file)).size < 1024 * 1024);
    assert.ok(text.includes(safe));
    if (file.endsWith('.stdout.log')) {
      assert.ok(text.startsWith(`[engine-host] startup ${safe}\n`));
      assert.ok(text.endsWith(`[engine-host] shutdown ${safe}\n`));
      assert.match(text, /\[process-evidence: dropped \d+ bytes\]/);
    }
  }
});

test('credentialed groups and local live/owner launches never enable raw process evidence', () => {
  const workflow = readFileSync(new URL('../.github/workflows/gate.yml', import.meta.url), 'utf8');
  const env = Object.fromEntries(['LIVE_E2E', 'LIVE_GUARD_E2E', 'MAC_SECRET_E2E'].map((key) => [key, new RegExp(`^  ${key}: (.+)$`, 'm').exec(workflow)[1]]));
  const replay = { syntheticEngineBin: '/scratch/replay-engine', env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: '/scratch/replay-engine' } };
  for (const group of Object.values(env).join(' ').split(/\s+/)) assert.equal(captureAllowed({ ...replay, file: 'ordinary.spec.ts', env: { ...replay.env, ...env, MAWS_E2E_GROUP: group } }), false, group);
  for (const file of ['tools-live.spec.ts', 'document-provisional-live.spec.ts', 'c12-prerun.spec.ts', 'connectors-oauth.spec.ts', 'discover.spec.ts']) assert.equal(captureAllowed({ ...replay, file }), false, file);
  assert.equal(captureAllowed({ ...replay, file: 'ordinary.spec.ts', realEngine: true }), false);
  assert.equal(captureAllowed({ ...replay, file: 'ordinary.spec.ts', ownerConfigHome: true }), false);
  assert.equal(captureAllowed({ ...replay, file: 'ordinary.spec.ts', env: { ...replay.env, MAWS_LIVE_DOCUMENT: '1' } }), false);
  assert.equal(captureAllowed({ ...replay, file: 'machines.spec.ts', env: { ...replay.env, ...env, MAWS_E2E_GROUP: 'machines' } }), true);
  for (const file of ['daemon-idle.spec.ts', 'delivery.spec.ts', 'deliverables.spec.ts']) assert.equal(captureAllowed({ ...replay, file }), true, file);
});

test('only the chosen test-owned synthetic engine enables evidence, not an unknown override', () => {
  const file = 'ordinary.spec.ts';
  for (const bin of ['/scratch/replay-engine', '/scratch/wrapper', '/usr/local/bin/claude', '']) {
    assert.equal(captureAllowed({ file, env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: bin } }), false, bin);
  }
  assert.equal(captureAllowed({ file, env: {} }), false);
  const syntheticEngineBin = '/scratch/replay-engine';
  assert.equal(captureAllowed({ file, env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: syntheticEngineBin }, syntheticEngineBin }), true);
  assert.equal(captureAllowed({ file, env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: '/some/other-engine' }, syntheticEngineBin }), false);
  const bin = '/scratch/latency-engine'; // writeLatencyEngine's wrapper, not a forwarding wrapper around a real engine
  assert.equal(captureAllowed({ file: 'local-latency.spec.ts', env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: bin, MAWS_E2E_GROUP: 'local-latency-daemon', MAWS_LOCAL_LATENCY_PERF: '1' }, syntheticEngineBin: bin }), true);
});

test('configured engines take precedence over the replay environment, with bounded fail-closed settings reads', (t) => {
  const userData = scratch(t);
  const options = { file: 'ordinary.spec.ts', userData, syntheticEngineBin: '/scratch/replay-engine', env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: '/scratch/replay-engine' } };
  assert.equal(captureAllowed(options), true, 'a fresh default replay launch is safe');
  for (const name of ['settings.json', 'machine-settings.json']) {
    const file = join(userData, name);
    writeFileSync(file, JSON.stringify(settingsFor(name, '/installed/claude')));
    assert.equal(captureAllowed(options), false, `${name} overrides the replay binary`);
    const wrapper = '/scratch/test-owned-wrapper';
    writeFileSync(file, JSON.stringify(settingsFor(name, wrapper)));
    assert.equal(captureAllowed(options), false, 'a scratch path alone does not establish ownership');
    assert.equal(captureAllowed({ ...options, syntheticEngineBin: wrapper }), false, 'the fallback must also name the owned engine in case the product rejects settings');
    assert.equal(captureAllowed({ ...options, syntheticEngineBin: wrapper, env: { ...options.env, MAWS_E2E_ENGINE_BIN: wrapper } }), true);
    for (const text of ['{', 'null', '{"engine":null}', '{"engine":{"binaryPath":42}}', JSON.stringify({ engine: { binaryPath: null }, padding: 'x'.repeat(1024 * 1024) })]) {
      writeFileSync(file, text);
      assert.equal(captureAllowed(options), false, `${name} cannot be safely read`);
    }
    rmSync(file);
    mkdirSync(file); // an unreadable settings file without relying on root-vs-user chmod behavior
    assert.equal(captureAllowed(options), false);
    rmSync(file, { recursive: true });
  }
  writeFileSync(join(userData, 'settings.json'), JSON.stringify(legacySettings('/legacy/claude')));
  writeFileSync(join(userData, 'machine-settings.json'), JSON.stringify(machineSettings()));
  assert.equal(captureAllowed(options), true, 'the machine file is authoritative after the settings split');
  assert.equal(captureAllowed({ ...options, env: { ...options.env, MAWS_E2E: '0' } }), false, 'without e2e mode the environment no longer pins engine selection');
});

test('finish excludes only this launch when effective settings or environment stop naming a known synthetic engine', (t) => {
  const dir = scratch(t);
  const output = join(dir, 'output');
  const reasons = ['real', 'unknown', 'unreadable', 'oversized', 'env'];
  mkdirSync(output);
  const other = join(output, 'another-launch.log');
  writeFileSync(other, 'keep the other launch\n');
  for (const reason of reasons) {
    const userData = join(dir, reason);
    mkdirSync(join(userData, 'supervisor'), { recursive: true });
    writeFileSync(join(userData, 'supervisor', 'host.log'), 'must not publish host data\n');
    const options = { file: 'ordinary.spec.ts', userData, syntheticEngineBin: '/scratch/replay-engine', env: { MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: '/scratch/replay-engine' } };
    assert.equal(captureAllowed(options), true);
    const evidence = processEvidence(output, userData, () => captureAllowed(options));
    const child = { stdout: new PassThrough(), stderr: new PassThrough() };
    evidence.capture(child);
    child.stdout.write('[engine-host] must not publish utility data\n');
    child.stderr.write('must not publish stderr\n');
    const settings = join(userData, 'machine-settings.json');
    if (reason === 'unreadable') mkdirSync(settings);
    else if (reason === 'oversized') writeFileSync(settings, JSON.stringify({ padding: 'x'.repeat(1024 * 1024) }));
    else if (reason === 'env') options.env.MAWS_E2E_ENGINE_BIN = '/another/engine';
    else writeFileSync(settings, JSON.stringify(machineSettings(reason === 'real' ? '/installed/claude' : '/scratch/unknown-wrapper')));
    assert.ok(readdirSync(output).every((file) => file === 'another-launch.log' || file.endsWith('.excluded.log')), 'no raw files are public before the final check');
    evidence.finish();
    evidence.finish();
    assert.ok(readdirSync(userData).every((file) => !file.startsWith('.process-evidence-')), 'rejected private staging is removed');
    assert.equal(child.stderr.listenerCount('data'), 0);
    const files = readdirSync(output).filter((file) => file !== 'another-launch.log');
    assert.equal(files.length, reasons.indexOf(reason) + 1, 'only one exclusion marker per rejected launch remains');
    assert.ok(files.every((file) => file.endsWith('.excluded.log')));
    for (const file of files) assert.match(readFileSync(join(output, file), 'utf8'), /^Raw process evidence excluded: engine provenance could not be verified\.\n$/);
  }
  assert.equal(readFileSync(other, 'utf8'), 'keep the other launch\n');
});

test('timing evidence persists partial samples without copying tool arguments or results', (t) => {
  const dir = scratch(t);
  const file = join(dir, 'test-results', 'tool-time-heavy-live', 'timings.json');
  writeTimingEvidence(file, [{ name: 'artifact_read', ms: 15, startedAt: 'start', answeredAt: 'end', requestSeq: 1, responseSeq: 2, toolUseId: 'tool', args: { secret: 'do not publish' } }], [{ name: 'artifact_edit', requestSeq: 3, startedAt: 'later', secret: 'do not publish' }], [0.1, 0.2, 0.3]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    spans: [{ name: 'artifact_read', ms: 15, startedAt: 'start', answeredAt: 'end', requestSeq: 1, responseSeq: 2, toolUseId: 'tool' }],
    unanswered: [{ name: 'artifact_edit', requestSeq: 3, startedAt: 'later', toolUseId: null }],
    loadavg: [0.1, 0.2, 0.3],
  });
  assert.ok(existsSync(file));
});
