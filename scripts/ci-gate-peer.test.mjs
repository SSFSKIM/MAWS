// node --test scripts/ci-gate-peer.test.mjs (from anywhere; no install needed). ci-gate-peer.mjs, ci-gate.sh's peer for
// the PEER_E2E groups, run whole against a repository whose origin's master and branch hold wire manifests.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { planOf } from '../.github/scripts/gate-plan.mjs';
import { workflowEnv } from './ci-gate-alerts.mjs';

const script = fileURLToPath(new URL('./ci-gate-peer.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const MANIFEST = 'src/shared/ipc/wire-manifest.json';
const manifest = (major, minor) => `${JSON.stringify({ major, minor, capabilities: [], entries: {} })}\n`;

// A tree on origin/master's `master` content, then a branch commit of `branch` content on top of it (each path → content,
// null to delete it). Returns its git, the two commits and `peer`, a run of the script on the branch commit (or `sha`).
function repository(t, { master = {}, branch = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-gate-peer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const role of ['AUTHOR', 'COMMITTER']) Object.assign(env, { [`GIT_${role}_NAME`]: 'ci-gate-peer test', [`GIT_${role}_EMAIL`]: 'ci-gate-peer@test.invalid' });
  const tree = join(dir, 'tree');
  const git = (...args) => execFileSync('git', ['-C', tree, ...args], { encoding: 'utf8', env }).trim();
  const write = (files) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) git('rm', '--quiet', path);
      else {
        mkdirSync(dirname(join(tree, path)), { recursive: true });
        writeFileSync(join(tree, path), content);
      }
    }
    git('add', '-A');
  };
  execFileSync('git', ['init', '--quiet', '--bare', join(dir, 'origin.git')], { env });
  execFileSync('git', ['init', '--quiet', '-b', 'branch', tree], { env });
  git('remote', 'add', 'origin', join(dir, 'origin.git'));
  write({ README: 'master\n', '.github/workflows/gate.yml': 'env:\n  PEER_E2E: cross-build\n', ...master });
  git('commit', '--quiet', '-m', 'master');
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/master');
  write(branch);
  git('commit', '--quiet', '--allow-empty', '-m', 'branch');
  const [base, head] = [git('rev-parse', 'HEAD~1'), git('rev-parse', 'HEAD')];
  // `at`: another checkout of the origin to run in (a shallow or single-branch clone)
  const peerAt = (sha, args = [], at = tree) => {
    const run = spawnSync(process.execPath, [script, '--git-dir', at, '--sha', sha, ...args], { encoding: 'utf8', env });
    return { status: run.status, trailers: run.stdout.split('\n').filter(Boolean), notes: run.stderr.split('\n').filter(Boolean) };
  };
  const clone = (...args) => {
    const at = join(dir, `clone-${args.join('-').replace(/\W+/g, '')}`);
    execFileSync('git', ['clone', '--quiet', ...args, `file://${join(dir, 'origin.git')}`, at], { env });
    return at;
  };
  return { tree, env, git, write, base, head, peerAt, clone, peer: (...args) => peerAt(head, args) };
}

test("a branch a minor past master's wire names the merge base, both wires, and says they are a minor apart", (t) => {
  const { peer, base } = repository(t, { master: { [MANIFEST]: manifest(3, 0) }, branch: { [MANIFEST]: manifest(3, 1) } });
  assert.deepEqual(peer(), { status: 0, trailers: [`Peer: ${base}`, 'Peer-Wire: 3.0', 'Wire: 3.1'], notes: [`ci-gate: peer ${base.slice(0, 8)} (the merge base with origin/master), wire 3.0; this tree's 3.1, a minor apart`] });
});

test('a branch at the same minor, or a major on, still names its peer; only a minor apart says so', (t) => {
  const same = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { 'src/a.ts': 'a\n' } });
  assert.deepEqual(same.peer(), { status: 0, trailers: [`Peer: ${same.base}`, 'Peer-Wire: 3.2', 'Wire: 3.2'], notes: [`ci-gate: peer ${same.base.slice(0, 8)} (the merge base with origin/master), wire 3.2; this tree's 3.2`] });
  const major = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { [MANIFEST]: manifest(4, 0) } });
  assert.deepEqual(major.peer().trailers, [`Peer: ${major.base}`, 'Peer-Wire: 3.2', 'Wire: 4.0']);
  assert.doesNotMatch(major.peer().notes.join('\n'), /a minor apart/);
});

test('--peer names another commit; none names no peer; a ref that is no commit, or a peer with no manifest, is refused', (t) => {
  const { git, peer, base, head } = repository(t, { master: { [MANIFEST]: manifest(3, 0) }, branch: { [MANIFEST]: manifest(3, 1) } });
  git('tag', 'older', base);
  assert.deepEqual(peer('--peer', 'older').trailers, [`Peer: ${base}`, 'Peer-Wire: 3.0', 'Wire: 3.1']);
  assert.match(peer('--peer', 'older').notes[0], /^ci-gate: peer [0-9a-f]{8} \(--peer older\), wire 3\.0; this tree's 3\.1, a minor apart$/);
  assert.deepEqual(peer('--peer', 'none'), { status: 0, trailers: [], notes: [] });
  assert.deepEqual(peer('--peer', 'no-such-ref'), { status: 2, trailers: [], notes: ['ci-gate: --peer no-such-ref: no such commit'] });
  git('checkout', '--quiet', '--orphan', 'bare');
  git('rm', '--quiet', '-r', '--cached', '.');
  git('commit', '--quiet', '--allow-empty', '-m', 'no manifest');
  const bare = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', '-f', head);
  assert.deepEqual(peer('--peer', bare), { status: 2, trailers: [], notes: [`ci-gate: the peer ${bare.slice(0, 8)} (--peer ${bare}) has no ${MANIFEST}`] });
});

test("no peer for a tree with no manifest, master's own tree, or a master with no manifest yet", (t) => {
  assert.deepEqual(repository(t, { branch: { 'src/a.ts': 'a\n' } }).peer(), { status: 0, trailers: [], notes: [] });
  const own = repository(t, { master: { [MANIFEST]: manifest(3, 0) } });
  assert.deepEqual(own.peerAt(own.base), { status: 0, trailers: [], notes: ['ci-gate: the peer would be the tested commit itself (the merge base with origin/master), so no peer'] });
  const first = repository(t, { branch: { [MANIFEST]: manifest(3, 0) } });
  assert.deepEqual(first.peer(), { status: 0, trailers: [], notes: [`ci-gate: the peer ${first.base.slice(0, 8)} (the merge base with origin/master) has no ${MANIFEST}, so no peer`] });
  assert.deepEqual(repository(t, { branch: { 'src/a.ts': 'a\n' } }).peer('--peer', 'HEAD~1').status, 2, 'an asked-for peer of a tree with no manifest');
});

// A checkout that cannot find the merge base would drop the check a bump needs without a word: it is refused, naming
// --peer, while master's own tree (its own merge base) stays quiet.
test('a shallow checkout, a single-branch one and a tree with no merge base are refused, naming --peer; --peer none still works there', (t) => {
  const { git, head, peerAt, clone } = repository(t, { master: { [MANIFEST]: manifest(3, 0) }, branch: { [MANIFEST]: manifest(3, 1) } });
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/branch');
  const advice = 'so this tree\'s peer cannot be found: pass --peer <ref> (the build to check it against) or --peer none';
  const shallow = clone('--depth=1', '--branch', 'branch');
  assert.deepEqual(peerAt(head, [], shallow), { status: 2, trailers: [], notes: ["ci-gate: this checkout is shallow, so the peer's first-parent master state cannot be established; fetch complete history or pass --peer none"] });
  assert.equal(peerAt(head, ['--peer', 'none'], shallow).status, 0);
  assert.equal(peerAt(head, ['--peer', 'HEAD'], shallow).status, 2, 'an explicit unmerged peer is not a master state, even when it equals the tested sha');
  const single = clone('--single-branch', '--branch', 'branch');
  assert.deepEqual(peerAt(head, [], single), { status: 2, trailers: [], notes: [`ci-gate: ${head.slice(0, 8)} has no merge base with origin/master (none fetched, or a single-branch checkout), ${advice}`] });
  git('checkout', '--quiet', '--orphan', 'unrelated');
  git('commit', '--quiet', '-m', 'unrelated');
  const unrelated = git('rev-parse', 'HEAD');
  assert.equal(peerAt(unrelated).status, 2);
  assert.match(peerAt(unrelated).notes.at(-1), /has no merge base with origin\/master .*pass --peer <ref>/);
});


// A child branches from the draft, while its parent branch advances and later merges into master. The merge-base
// with the child is the draft, but the first master state containing it is the merge, not the draft or today's tip.
function middleOfMergedBranch(t, { missingDraft = false } = {}) {
  const repo = repository(t, { master: { [MANIFEST]: manifest(3, 0) }, branch: { [MANIFEST]: missingDraft ? null : manifest(3, 1) } });
  const { git, write, base, head: draft } = repo;
  git('branch', 'child', draft);
  write({ [MANIFEST]: manifest(3, 2) });
  git('commit', '--quiet', '-m', 'settled parent branch wire');
  const parent = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', '-b', 'master-line', base);
  write({ 'master-only.txt': 'advance master independently\n' });
  git('commit', '--quiet', '-m', 'master advanced');
  git('merge', '--quiet', '--no-ff', 'branch', '-m', 'land the parent branch');
  const landed = git('rev-parse', 'HEAD');
  write({ 'after-landing.txt': 'a later master state\n' });
  git('commit', '--quiet', '-m', 'later master');
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/master');
  git('checkout', '--quiet', 'child');
  write({ [MANIFEST]: manifest(3, 3) });
  git('commit', '--quiet', '-m', 'child branch wire');
  return { ...repo, draft, parent, landed, tested: git('rev-parse', 'HEAD') };
}

test('a default peer from a merged branch middle maps to the first master state containing it', (t) => {
  const { git, peerAt, draft, landed, tested } = middleOfMergedBranch(t);
  assert.equal(git('merge-base', 'origin/master', tested), draft);
  const result = peerAt(tested);
  assert.equal(result.status, 0, result.notes.join('\n'));
  assert.deepEqual(result.trailers, [`Peer: ${landed}`, 'Peer-Wire: 3.2', 'Wire: 3.3']);
  assert.ok(result.notes.includes(`ci-gate: peer ${draft.slice(0, 8)} is not a master state; using ${landed.slice(0, 8)}, the first master commit that contains it`));
});

test('explicit peers use the same mapping, while a first-parent master peer keeps its identity', (t) => {
  const { git, peerAt, base, draft, parent, landed, tested } = middleOfMergedBranch(t);
  git('tag', 'draft-peer', draft);
  for (const ref of ['draft-peer', draft, parent]) {
    const result = peerAt(tested, ['--peer', ref]);
    assert.equal(result.status, 0, result.notes.join('\n'));
    assert.deepEqual(result.trailers, [`Peer: ${landed}`, 'Peer-Wire: 3.2', 'Wire: 3.3']);
    assert.match(result.notes.join('\n'), /is not a master state; using/);
  }
  for (const [ref, minor] of [[base, 0], [landed, 2]]) {
    const result = peerAt(tested, ['--peer', ref]);
    assert.deepEqual(result.trailers, [`Peer: ${ref}`, `Peer-Wire: 3.${minor}`, 'Wire: 3.3']);
    assert.doesNotMatch(result.notes.join('\n'), /is not a master state/);
  }
  assert.deepEqual(peerAt(landed, ['--peer', landed]).trailers, [], 'a tested master state still has no peer against itself');
});

test('an explicit valid-manifest peer outside master ancestry is refused, even if it is the tested commit', (t) => {
  const { git, peerAt, base, tested } = middleOfMergedBranch(t);
  for (const ref of [tested, 'child']) {
    const result = peerAt(tested, ['--peer', ref]);
    assert.equal(result.status, 2);
    assert.deepEqual(result.trailers, []);
    assert.match(result.notes.join('\n'), /--peer .*not an ancestor of origin\/master/);
  }
  // A different unmerged branch is refused too; equality with sha is not what decides ancestry.
  git('checkout', '--quiet', '-b', 'unmerged', base);
  git('commit', '--quiet', '--allow-empty', '-m', 'not landed');
  assert.equal(peerAt(tested, ['--peer', 'unmerged']).status, 2);
});

test('explicit draft with no manifest is refused even when its containing master state has one', (t) => {
  const { peerAt, draft, tested } = middleOfMergedBranch(t, { missingDraft: true });
  const result = peerAt(tested, ['--peer', draft]);
  assert.equal(result.status, 2);
  assert.deepEqual(result.trailers, []);
  assert.match(result.notes.join('\n'), /has no src\/shared\/ipc\/wire-manifest.json/);
});

test('a shallow merge cannot silently remap a reachable first-parent peer to the tested tip', (t) => {
  const { git, write, base, peerAt, clone } = repository(t, { master: { [MANIFEST]: manifest(3, 0) } });
  // base is a genuine master state. The side branch reaches it in one hop, while master's first-parent
  // path has three intervening commits: depth 3 retains base through the merge's second parent only.
  git('checkout', '--quiet', '-b', 'master-line', base);
  write({ [MANIFEST]: manifest(3, 1) });
  for (let i = 1; i <= 3; i++) git('commit', '--quiet', '--allow-empty', '-m', `master advance ${i}`);
  git('merge', '--quiet', '--no-ff', 'branch', '-m', 'merge the short side path');
  const tip = git('rev-parse', 'HEAD');
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/master');
  assert.deepEqual(peerAt(tip, ['--peer', base]).trailers, [`Peer: ${base}`, 'Peer-Wire: 3.0', 'Wire: 3.1']);
  const shallow = clone('--depth=3', '--branch', 'master');
  const shallowGit = (...args) => execFileSync('git', ['-C', shallow, ...args], { encoding: 'utf8' }).trim();
  assert.equal(shallowGit('rev-parse', '--is-shallow-repository'), 'true');
  shallowGit('merge-base', '--is-ancestor', base, 'origin/master');
  assert.ok(!shallowGit('rev-list', '--first-parent', 'origin/master').split('\n').includes(base));
  const result = peerAt(tip, ['--peer', base], shallow);
  assert.equal(result.status, 2, result.notes.join('\n'));
  assert.deepEqual(result.trailers, []);
  assert.match(result.notes.join('\n'), /shallow.*complete history/);
  assert.deepEqual(peerAt(tip, ['--peer', 'none'], shallow), { status: 0, trailers: [], notes: [] });
});


test('explicit peer groups refuse equal minors and different majors, with the pair and both ways out', (t) => {
  for (const [major, minor] of [[3, 2], [4, 0]]) {
    const { peer, base } = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { [MANIFEST]: manifest(major, minor) } });
    for (const gates of ['e2e:cross-build', 'static, e2e:cross-build,unit']) {
      const result = peer('--gates', gates);
      assert.equal(result.status, 2);
      assert.deepEqual(result.trailers, []);
      assert.match(result.notes.join('\n'), new RegExp(`ci-gate:.*e2e:cross-build.*${base.slice(0, 8)}.*3\\.2.*${major}\\.${minor}`));
      assert.match(result.notes.join('\n'), /--peer.*master commit.*minor apart.*out of --gates/);
    }
  }
});

test('explicit peer groups accept different minors within one major in either direction, including a resolved relaunch peer', (t) => {
  for (const minor of [0, 2, 4]) {
    const { peer, base } = repository(t, { master: { [MANIFEST]: manifest(3, 1) }, branch: { [MANIFEST]: manifest(3, minor) } });
    for (const args of [[], ['--peer', base]]) {
      const result = peer('--gates', 'unit,e2e:cross-build', ...args);
      assert.equal(result.status, 0, result.notes.join('\n'));
      assert.deepEqual(result.trailers, [`Peer: ${base}`, 'Peer-Wire: 3.1', `Wire: 3.${minor}`]);
    }
  }
});

test('an explicit peer group cannot pass vacuously with no peer, no manifest, or itself as peer', (t) => {
  const repo = repository(t, { master: { [MANIFEST]: manifest(3, 2) } });
  const none = repo.peer('--gates', 'e2e:cross-build', '--peer', 'none');
  assert.equal(none.status, 2);
  assert.match(none.notes.join('\n'), /ci-gate:.*e2e:cross-build.*--peer none.*3\.2.*--peer.*out of --gates/);
  assert.equal(repo.peerAt(repo.base, ['--gates', 'e2e:cross-build']).status, 2);
  for (const options of [{}, { branch: { [MANIFEST]: manifest(3, 0) } }]) {
    const result = repository(t, options).peer('--gates', 'e2e:cross-build');
    assert.equal(result.status, 2);
    assert.match(result.notes.join('\n'), /ci-gate:.*e2e:cross-build.*no manifest.*--peer/);
  }
});

test('no explicit peer group leaves automatic joins, all, and --peer none unchanged', (t) => {
  const { peer } = repository(t, { master: { [MANIFEST]: manifest(3, 2) } });
  for (const gates of ['static,unit,probes', 'e2e:side', 'all']) {
    assert.deepEqual(peer('--gates', gates), peer());
    assert.deepEqual(peer('--gates', gates, '--peer', 'none'), { status: 0, trailers: [], notes: [] });
  }
});

test('peer groups come from the tested workflow, including folded lists, not the launcher checkout', (t) => {
  const { peer } = repository(t, {
    master: { [MANIFEST]: manifest(3, 2) },
    branch: { '.github/workflows/gate.yml': 'env:\n  PEER_E2E: >-\n    custom-peer\n    second-peer\n' },
  });
  assert.equal(peer('--gates', 'e2e:cross-build').status, 0);
  for (const group of ['custom-peer', 'second-peer']) {
    const result = peer('--gates', `e2e:${group}`);
    assert.equal(result.status, 2);
    assert.match(result.notes.join('\n'), new RegExp(`e2e:${group}`));
  }
});


test('the launcher refuses an explicit same-minor group before pushing or calling GitHub, even with alerts bypassed', (t) => {
  const { tree, env, git, head, base } = repository(t, { master: { [MANIFEST]: manifest(3, 2) } });
  const bin = join(tree, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho UNEXPECTED_GITHUB_CALL >&2\nexit 1\n');
  chmodSync(join(bin, 'gh'), 0o755);
  const before = git('ls-remote', 'origin');
  const run = spawnSync('bash', [join(dirname(script), 'ci-gate.sh'), tree, '--gates', 'static,e2e:cross-build'], {
    encoding: 'utf8', timeout: 5000, env: { ...env, PATH: `${bin}:${env.PATH}`, MAWS_GATE_IGNORE_ALERTS: '1' },
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, new RegExp(`ci-gate:.*e2e:cross-build.*${base.slice(0, 8)}.*3\\.2`));
  assert.doesNotMatch(run.stdout + run.stderr, /UNEXPECTED_GITHUB_CALL/);
  assert.equal(git('ls-remote', 'origin'), before);
  assert.equal(git('rev-parse', 'HEAD'), head);
});

test('a peer-group relaunch keeps the original usable peer after master reaches the tested minor', (t) => {
  const { git, peer, base, head } = repository(t, { master: { [MANIFEST]: manifest(3, 1) }, branch: { [MANIFEST]: manifest(3, 2) } });
  git('push', '--quiet', 'origin', `${head}:refs/heads/master`);
  const summary = execFileSync('bash', ['-c', 'source "$0"; refusals "$1" "$2"', join(dirname(script), 'ci-gate-refusals.sh'),
    'failure\te2e:cross-build\nsuccess\tplan',
    'e2e:cross-build\tSet up runner\t2026-10-31T00:00:00Z ci-kit: dialog — rerun'], {
    encoding: 'utf8', env: { ...process.env, sha: head, gates: 'unit', runner: 'macos', class1a: 'pool', lane: '', live: '', default_beside: '', label: 'test', relaunch_peer: base },
  });
  const resolved = / --peer (\S+)/.exec(summary)?.[1];
  const gates = / --gates (\S+)/.exec(summary)?.[1];
  assert.equal(resolved, base);
  assert.equal(gates, 'e2e:cross-build');
  assert.equal(peer('--gates', gates).status, 2, 'the new default is the same wire');
  const relaunched = peer('--gates', gates, '--peer', resolved);
  assert.equal(relaunched.status, 0, relaunched.notes.join('\n'));
  assert.deepEqual(relaunched.trailers, [`Peer: ${base}`, 'Peer-Wire: 3.1', 'Wire: 3.2']);
});

test('an alert refusal pins its override command to the already resolved peer', (t) => {
  const { tree, env, base } = repository(t, { master: { [MANIFEST]: manifest(3, 1) }, branch: { [MANIFEST]: manifest(3, 2) } });
  const bin = join(tree, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "variable get GATE_RUNNER "*) echo pool ;;
  "variable get GATE_E2E_RUNNER "*) echo macos ;;
  "variable list "*) ;;
  *actions/variables*) printf '%s\\n' '["GATE_RUNNER","pool"]' '["GATE_E2E_RUNNER","macos"]' ;;
  *issues?*) echo '{"number":1,"title":"ci-kit alert: mini: SecurityAgent since 2026-10-31T00:00Z"}' ;;
  *actions/runners*) echo '{"name":"ci-kit-mac-mini","status":"online","labels":["self-hosted","macOS","ARM64"]}' ;;
  *) echo UNEXPECTED_GITHUB_CALL >&2; exit 1 ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const run = spawnSync('bash', [join(dirname(script), 'ci-gate.sh'), tree, '--gates', 'e2e:cross-build', '--label', 'alert-test'], {
    encoding: 'utf8', timeout: 10000, env: { ...env, PATH: `${bin}:${env.PATH}`, MAWS_GATE_IGNORE_ALERTS: '', MAWS_GATE_RUNNER: '' },
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout + run.stderr, /UNEXPECTED_GITHUB_CALL/);
  const override = run.stderr.split('\n').find((line) => line.includes('to push anyway'));
  assert.ok(override, run.stderr);
  assert.match(override, new RegExp(` --peer ${base}$`));
});

// --peer-exact: the build to check against is one commit and no other. A build the machines run can be a master
// ancestor that is off master's first-parent chain (it came in as a merge's second parent); --peer would replace it
// with the merge that contains it, a different tree.
test('--peer-exact takes a master ancestor off the first-parent chain as given, and says so with its sha and wire', (t) => {
  const { git, peerAt, draft, landed, tested } = middleOfMergedBranch(t);
  git('tag', 'draft-peer', draft);
  for (const ref of [draft, 'draft-peer']) {
    const result = peerAt(tested, ['--peer-exact', ref]);
    assert.deepEqual(result, {
      status: 0,
      trailers: [`Peer: ${draft}`, 'Peer-Wire: 3.1', 'Wire: 3.3'],
      notes: [`ci-gate: peer ${draft} taken exactly (--peer-exact ${ref}), not mapped to a first-parent master state: wire 3.1; this tree's 3.3, a minor apart`],
    });
  }
  // the same commit through --peer is still mapped, to another tree
  assert.deepEqual(peerAt(tested, ['--peer', draft]).trailers, [`Peer: ${landed}`, 'Peer-Wire: 3.2', 'Wire: 3.3']);
  // a named peer group takes it too, the two minors differing
  const grouped = peerAt(tested, ['--gates', 'e2e:cross-build', '--peer-exact', draft]);
  assert.equal(grouped.status, 0, grouped.notes.join('\n'));
  assert.deepEqual(grouped.trailers, [`Peer: ${draft}`, 'Peer-Wire: 3.1', 'Wire: 3.3']);
  // a first-parent master state is taken as given as well, and said to be
  const onChain = peerAt(tested, ['--peer-exact', landed]);
  assert.deepEqual(onChain.trailers, [`Peer: ${landed}`, 'Peer-Wire: 3.2', 'Wire: 3.3']);
  assert.match(onChain.notes.join('\n'), new RegExp(`peer ${landed} taken exactly \\(--peer-exact ${landed}\\)`));
});

// An equal wire is admitted for a named build alone: a change to a stored form takes no WIRE_MINOR bump, yet a go-back to
// the build the machines run reads it. --peer maps to a master state, so it names no build and keeps the refusal.
test('--peer-exact beside an explicit peer group admits an equal wire, saying stored forms only; --peer and another major do not', (t) => {
  const { peer, base } = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { 'src/layout.ts': 'a stored form\n' } });
  for (const gates of ['e2e:cross-build', 'static, e2e:cross-build,unit']) {
    assert.deepEqual(peer('--gates', gates, '--peer-exact', base), {
      status: 0,
      trailers: [`Peer: ${base}`, 'Peer-Wire: 3.2', 'Wire: 3.2'],
      notes: [`ci-gate: peer ${base} taken exactly (--peer-exact ${base}), not mapped to a first-parent master state: wire 3.2; this tree's 3.2, equal wire: stored forms only`],
    });
    const mapped = peer('--gates', gates, '--peer', base);
    assert.equal(mapped.status, 2);
    assert.deepEqual(mapped.trailers, []);
    assert.match(mapped.notes.join('\n'), /e2e:cross-build cannot check peer [0-9a-f]{8}, wire 3\.2; this tree's wire 3\.2/);
  }
  // without a peer group, as before: the trailers, and no word of stored forms
  for (const args of [[], ['--gates', 'static,unit']]) {
    assert.deepEqual(peer(...args, '--peer-exact', base), {
      status: 0,
      trailers: [`Peer: ${base}`, 'Peer-Wire: 3.2', 'Wire: 3.2'],
      notes: [`ci-gate: peer ${base} taken exactly (--peer-exact ${base}), not mapped to a first-parent master state: wire 3.2; this tree's 3.2`],
    });
  }
  const major = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { [MANIFEST]: manifest(4, 2) } });
  const crossed = major.peer('--gates', 'e2e:cross-build', '--peer-exact', major.base);
  assert.equal(crossed.status, 2);
  assert.deepEqual(crossed.trailers, []);
  assert.match(crossed.notes.join('\n'), /e2e:cross-build cannot check peer [0-9a-f]{8}, wire 3\.2; this tree's wire 4\.2/);
  // nor the tested commit as its own peer
  const own = repository(t, { master: { [MANIFEST]: manifest(3, 2) } });
  assert.equal(own.peerAt(own.base, ['--gates', 'e2e:cross-build', '--peer-exact', own.base]).status, 2);
});

test('--peer-exact requires a commit with a manifest that is an ancestor of origin/master, naming the flag', (t) => {
  const { git, peerAt, base, tested, clone } = middleOfMergedBranch(t);
  for (const ref of [tested, 'child']) {
    const result = peerAt(tested, ['--peer-exact', ref]);
    assert.equal(result.status, 2);
    assert.deepEqual(result.trailers, []);
    assert.deepEqual(result.notes, [`ci-gate: --peer-exact ${ref}: ${tested.slice(0, 8)} is not an ancestor of origin/master (or its ancestry is unavailable)`]);
  }
  git('checkout', '--quiet', '-b', 'unmerged', base);
  git('commit', '--quiet', '--allow-empty', '-m', 'not landed');
  assert.match(peerAt(tested, ['--peer-exact', 'unmerged']).notes.join('\n'), /^ci-gate: --peer-exact unmerged: [0-9a-f]{8} is not an ancestor of origin\/master/);
  assert.deepEqual(peerAt(tested, ['--peer-exact', 'no-such-ref']), { status: 2, trailers: [], notes: ['ci-gate: --peer-exact no-such-ref: no such commit'] });
  assert.deepEqual(peerAt(tested, ['--peer-exact', 'none']), { status: 2, trailers: [], notes: ['ci-gate: --peer-exact none: no such commit'] }, '`none` is --peer\'s word');
  // a shallow checkout cannot establish the ancestry
  git('push', '--quiet', 'origin', `${tested}:refs/heads/child`);
  const shallow = clone('--depth=1', '--branch', 'child');
  const refused = peerAt(tested, ['--peer-exact', base], shallow);
  assert.equal(refused.status, 2);
  assert.deepEqual(refused.trailers, []);
  assert.match(refused.notes.join('\n'), /^ci-gate: --peer-exact [0-9a-f]{40}: this checkout is shallow, .*fetch complete history/);
  const missing = middleOfMergedBranch(t, { missingDraft: true });
  assert.deepEqual(missing.peerAt(missing.tested, ['--peer-exact', missing.draft]), {
    status: 2, trailers: [], notes: [`ci-gate: the peer ${missing.draft.slice(0, 8)} (--peer-exact ${missing.draft}) has no ${MANIFEST}`],
  });
});

test('--peer and --peer-exact are mutually exclusive, whatever --peer names', (t) => {
  const { peerAt, base, draft, tested } = middleOfMergedBranch(t);
  const said = ['ci-gate: --peer and --peer-exact cannot both be given: --peer maps a commit to the first master state that contains it, --peer-exact takes it as given'];
  for (const peer of [base, draft, 'none']) {
    assert.deepEqual(peerAt(tested, ['--peer', peer, '--peer-exact', draft]), { status: 2, trailers: [], notes: said });
  }
  assert.deepEqual(peerAt(tested, ['--gates', 'e2e:cross-build', '--peer', base, '--peer-exact', draft]), { status: 2, trailers: [], notes: said });
});

// ci-gate.sh on `tree` with a `gh` that answers the repository's variables and one open ci-kit alert on the only Mac
// runner, so a run with a Mac job is refused before any push, with its override command.
function alertedLauncher(tree, env) {
  const bin = join(tree, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "variable get GATE_RUNNER "*) echo pool ;;
  "variable get GATE_E2E_RUNNER "*) echo macos ;;
  "variable list "*) ;;
  *actions/variables*) printf '%s\\n' '["GATE_RUNNER","pool"]' '["GATE_E2E_RUNNER","macos"]' ;;
  *issues?*) echo '{"number":1,"title":"ci-kit alert: mini: SecurityAgent since 2026-10-31T00:00Z"}' ;;
  *actions/runners*) echo '{"name":"ci-kit-mac-mini","status":"online","labels":["self-hosted","macOS","ARM64"]}' ;;
  *) echo UNEXPECTED_GITHUB_CALL >&2; exit 1 ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return (...args) => spawnSync('bash', [join(dirname(script), 'ci-gate.sh'), tree, ...args], {
    encoding: 'utf8', timeout: 10000, env: { ...env, PATH: `${bin}:${env.PATH}`, MAWS_GATE_IGNORE_ALERTS: '', MAWS_GATE_RUNNER: '' },
  });
}

test('the launcher passes --peer-exact through, refuses it beside --peer, and pins an override or relaunch to the exact peer', (t) => {
  const { tree, env, git, draft, tested } = middleOfMergedBranch(t);
  const before = git('ls-remote', 'origin');
  const launch = alertedLauncher(tree, env);
  // refused by the resolver, in its words, before any push: the flag reached it
  const outside = launch('--gates', 'e2e:cross-build', '--peer-exact', tested, '--label', 'exact-test');
  assert.equal(outside.status, 2, outside.stdout + outside.stderr);
  assert.equal(outside.stderr, `ci-gate: --peer-exact ${tested}: ${tested.slice(0, 8)} is not an ancestor of origin/master (or its ancestry is unavailable)\n`);
  const both = launch('--gates', 'e2e:cross-build', '--peer', 'none', '--peer-exact', draft, '--label', 'exact-test');
  assert.equal(both.status, 2, both.stdout + both.stderr);
  assert.match(both.stderr, /^ci-gate: --peer and --peer-exact cannot both be given/);
  // an alert refusal's override command keeps the exact peer: --peer <sha> would map it again
  const alerted = launch('--gates', 'e2e:cross-build', '--peer-exact', draft, '--label', 'exact-test');
  assert.equal(alerted.status, 2, alerted.stdout + alerted.stderr);
  assert.doesNotMatch(alerted.stdout + alerted.stderr, /UNEXPECTED_GITHUB_CALL/);
  const override = alerted.stderr.split('\n').find((line) => line.includes('to push anyway'));
  assert.ok(override, alerted.stderr);
  assert.match(override, new RegExp(` --peer-exact ${draft}$`));
  assert.doesNotMatch(override, new RegExp(` --peer ${draft}`));
  assert.equal(git('ls-remote', 'origin'), before);
  // and so does the relaunch line of a run the mini refused
  const summary = execFileSync('bash', ['-c', 'source "$0"; refusals "$1" "$2"', join(dirname(script), 'ci-gate-refusals.sh'),
    'failure\te2e:cross-build\nsuccess\tplan',
    'e2e:cross-build\tSet up runner\t2026-10-31T00:00:00Z ci-kit: dialog — rerun'], {
    encoding: 'utf8', env: { ...process.env, sha: tested, gates: 'unit', runner: 'macos', class1a: 'pool', lane: '', live: '', default_beside: '', label: 'test', relaunch_peer: draft, relaunch_peer_flag: '--peer-exact' },
  });
  assert.match(summary, new RegExp(` --peer-exact ${draft} --gates e2e:cross-build `));
  assert.doesNotMatch(summary, / --peer [0-9a-f]/);
});

// With no peer trailer (the exact peer is the tested commit itself) the override still repeats --peer-exact: --peer none
// beside the call's own --peer-exact would be refused as the two flags together.
test('an exact peer that is the tested commit itself stays --peer-exact in the override command, never beside --peer none', (t) => {
  const { tree, env, git, base } = repository(t, { master: { [MANIFEST]: manifest(3, 1) } });
  git('checkout', '--quiet', '--detach', base);
  git('tag', 'machines', base);
  const run = alertedLauncher(tree, env)('--gates', 'e2e:document', '--peer-exact', 'machines', '--label', 'self-test');
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout + run.stderr, /UNEXPECTED_GITHUB_CALL/);
  const override = run.stderr.split('\n').find((line) => line.includes('to push anyway'));
  assert.ok(override, run.stderr);
  assert.match(override, new RegExp(` --peer-exact machines .* --peer-exact ${base}$`));
  assert.doesNotMatch(override, / --peer (none|[0-9a-f])/);
});

// The swap gates' call, `--peer-exact <the installed build> --gates none`: the exact peer's trailers, named no group. The
// plan this repository's own workflow and package scripts make of those trailers (the repository variables as they
// stand): `Gates: none` itself is no gate, and beside a run that tests code e2e:cross-build alone takes the peer, and
// joins only a minor apart.
test('--peer-exact with --gates none gives the exact peer\'s trailers, and the plan of them takes e2e:cross-build alone', (t) => {
  const lists = { ...workflowEnv(readFileSync(join(root, '.github/workflows/gate.yml'), 'utf8')), GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const planned = (message) => planOf({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${message}` }, scripts, Date.now());
  for (const [minor, apart] of [[2, ''], [3, ', a minor apart']]) {
    const { peer, base } = repository(t, { master: { [MANIFEST]: manifest(3, 2) }, branch: { [MANIFEST]: manifest(3, minor) } });
    const result = peer('--peer-exact', base, '--gates', 'none');
    assert.deepEqual(result, {
      status: 0,
      trailers: [`Peer: ${base}`, 'Peer-Wire: 3.2', `Wire: 3.${minor}`],
      notes: [`ci-gate: peer ${base} taken exactly (--peer-exact ${base}), not mapped to a first-parent master state: wire 3.2; this tree's 3.${minor}${apart}`],
    });
    const trailers = result.trailers.join('\n');
    assert.throws(() => planned(`Gates: none\n${trailers}`), { message: 'no such gate: none (static, unit, unit:darwin, probes, packaged, e2e:default or e2e:<group> with a package.json script)' });
    const crossBuild = `{"group":"cross-build","script":"e2e:cross-build","slug":"cross-build","build":false,"libreoffice":false,"poppler":false,"measured":false,"launchd":true,"runner":"[\\"self-hosted\\",\\"macOS\\",\\"ARM64\\",\\"ci-kit-mac-ec2\\"]","timeout":25,"peer":"${base}"}`;
    // the entries that carry the peer, as the e2e job reads them: class 1a's unit, the default set, the group named
    for (const [gates, peered] of [['Gates: unit\n', apart ? [crossBuild] : []], ['', apart ? [crossBuild] : []], ['Gates: e2e:cross-build\n', [crossBuild]]]) {
      const e2e = JSON.parse(planned(`${gates}${trailers}`).outputs.e2e);
      assert.deepEqual(e2e.filter((entry) => Object.hasOwn(entry, 'peer')).map((entry) => JSON.stringify(entry)), peered, `${gates || 'the default set\n'}wire 3.${minor}`);
    }
  }
});

// The named-peer groups (gate.yml's PEER_NAMED_E2E, perf-under-load M1's A/B/A of the load scene) are requested as a
// named PEER_E2E group is: a peer a minor apart within one major, or --peer-exact naming a build of this tree's own wire.
test('a PEER_NAMED_E2E group named in --gates is an explicit peer group: a minor apart, or an exact peer of an equal wire', (t) => {
  const workflow = 'env:\n  PEER_E2E: cross-build\n  PEER_NAMED_E2E: load-ab load-ab-idle load-ab-stream\n';
  const same = repository(t, { master: { [MANIFEST]: manifest(3, 2), '.github/workflows/gate.yml': workflow }, branch: { 'src/layout.ts': 'a stored form\n' } });
  for (const group of ['e2e:load-ab', 'e2e:load-ab-idle', 'e2e:load-ab-stream']) {
    for (const args of [[], ['--peer', same.base], ['--peer', 'none']]) {
      const refused = same.peer('--gates', `unit,${group}`, ...args);
      assert.equal(refused.status, 2, `${group} ${args.join(' ')}`);
      assert.deepEqual(refused.trailers, []);
      assert.match(refused.notes.join('\n'), new RegExp(`^ci-gate: ${group} cannot check .*; pass --peer <ref> .*--peer-exact <ref>.* or leave ${group} out of --gates$`));
    }
    assert.deepEqual(same.peer('--gates', group, '--peer-exact', same.base), {
      status: 0,
      trailers: [`Peer: ${same.base}`, 'Peer-Wire: 3.2', 'Wire: 3.2'],
      notes: [`ci-gate: peer ${same.base} taken exactly (--peer-exact ${same.base}), not mapped to a first-parent master state: wire 3.2; this tree's 3.2, equal wire: stored forms only`],
    });
  }
  const apart = repository(t, { master: { [MANIFEST]: manifest(3, 1), '.github/workflows/gate.yml': workflow }, branch: { [MANIFEST]: manifest(3, 2) } });
  for (const args of [[], ['--peer', apart.base], ['--peer-exact', apart.base]]) {
    const admitted = apart.peer('--gates', 'e2e:load-ab', ...args);
    assert.equal(admitted.status, 0, admitted.notes.join('\n'));
    assert.deepEqual(admitted.trailers, [`Peer: ${apart.base}`, 'Peer-Wire: 3.1', 'Wire: 3.2']);
  }
  const major = repository(t, { master: { [MANIFEST]: manifest(3, 2), '.github/workflows/gate.yml': workflow }, branch: { [MANIFEST]: manifest(4, 2) } });
  assert.equal(major.peer('--gates', 'e2e:load-ab', '--peer-exact', major.base).status, 2);
});

// perf-under-load DL-67: the load scene's A/B/A of a build against itself, `--peer-exact <the tested commit>` beside the
// named-peer groups alone, on a commit not yet on master; beside a PEER_E2E group, or under --peer, it stays refused.
test('--peer-exact naming the tested commit beside named-peer groups alone runs the A/B/A of that build against itself, on any commit', (t) => {
  const workflow = 'env:\n  PEER_E2E: cross-build\n  PEER_NAMED_E2E: load-ab load-ab-idle load-ab-stream\n';
  const { git, head, peer } = repository(t, { master: { [MANIFEST]: manifest(3, 2), '.github/workflows/gate.yml': workflow }, branch: { 'src/a.ts': 'the change\n' } });
  git('tag', 'self', head);
  for (const [gates, ref] of [['e2e:load-ab', head], ['unit,e2e:load-ab', 'self'], ['e2e:load-ab-idle,e2e:load-ab-stream', head]]) {
    assert.deepEqual(peer('--gates', gates, '--peer-exact', ref), {
      status: 0,
      trailers: [`Peer: ${head}`, 'Peer-Wire: 3.2', 'Wire: 3.2'],
      notes: [`ci-gate: peer ${head} is the tested commit itself (--peer-exact ${ref}): ${gates.split(',').filter((g) => g.startsWith('e2e:')).join(', ')} run this build against itself; wire 3.2`],
    });
  }
  // a cross-build check of a build against itself would pass vacuously; --peer maps to a master state; no group, no case
  for (const args of [['--gates', 'e2e:load-ab,e2e:cross-build', '--peer-exact', head], ['--gates', 'e2e:load-ab', '--peer', head], ['--gates', 'unit', '--peer-exact', head]]) {
    const refused = peer(...args);
    assert.equal(refused.status, 2, args.join(' '));
    assert.deepEqual(refused.trailers, []);
    assert.match(refused.notes.join('\n'), /not an ancestor of origin\/master/, args.join(' '));
  }
});

// The named path whole, on this repository's own workflow and package scripts: naming e2e:load-ab with --peer-exact at
// the tree's own wire yields the trailers, the plan of them an entry on the measured instance that carries the peer and
// the harness variant, and gate-peer.sh, given that entry as gate.yml's peer step gives it, builds the peer as harness.
test('e2e:load-ab with --peer-exact at an equal wire: the trailers, a measured entry with the peer and its harness variant, a harness peer build', (t) => {
  const own = (path) => readFileSync(join(root, path), 'utf8');
  const { tree, env, git, head, peerAt, clone } = repository(t, { master: { [MANIFEST]: manifest(3, 2), '.github/workflows/gate.yml': own('.github/workflows/gate.yml') }, branch: { 'src/layout.ts': 'a stored form\n' } });
  const dir = dirname(tree);
  // the base build, on master after the tested branch's fork, with an e2e-build.sh that records how it was asked to build
  git('checkout', '--quiet', '-b', 'base', 'origin/master');
  mkdirSync(join(tree, 'scripts'), { recursive: true });
  writeFileSync(join(tree, 'scripts/e2e-build.sh'), '#!/usr/bin/env bash\necho "e2e-build $*" >>"$CALLS"\nmkdir -p out/main\n');
  chmodSync(join(tree, 'scripts/e2e-build.sh'), 0o755);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'the base build');
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/master');
  const peer = git('rev-parse', 'HEAD');
  const result = peerAt(head, ['--gates', 'e2e:load-ab', '--peer-exact', peer]);
  assert.deepEqual(result, {
    status: 0,
    trailers: [`Peer: ${peer}`, 'Peer-Wire: 3.2', 'Wire: 3.2'],
    notes: [`ci-gate: peer ${peer} taken exactly (--peer-exact ${peer}), not mapped to a first-parent master state: wire 3.2; this tree's 3.2, equal wire: stored forms only`],
  });
  const lists = { ...workflowEnv(own('.github/workflows/gate.yml')), GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  const { scripts } = JSON.parse(own('package.json'));
  const { outputs } = planOf({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:load-ab\n${result.trailers.join('\n')}` }, scripts, Date.now());
  const entry = { group: 'load-ab', script: 'e2e:load-ab', slug: 'load-ab', build: false, libreoffice: false, poppler: false, measured: true, prebuild: 'harness', runner: JSON.stringify(['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home']), timeout: 180, peer, peer_variant: 'harness' };
  assert.deepEqual(JSON.parse(outputs.e2e), [entry]);
  assert.equal(outputs.e2e_host, outputs.e2e);
  // gate.yml's peer step: `gate-peer.sh prepare "$PEER" "$RUNNER_TEMP/maws-peer" "$PEER_VARIANT"` in the job's shallow
  // checkout of the tested commit
  git('push', '--quiet', 'origin', `${head}:refs/heads/branch`);
  const checkout = clone('--depth=1', '--branch', 'branch');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pnpm'), '#!/usr/bin/env bash\necho "pnpm $*" >>"$CALLS"\n');
  chmodSync(join(bin, 'pnpm'), 0o755);
  const calls = join(dir, 'calls');
  const into = join(dir, 'runner-temp/maws-peer');
  const prepared = spawnSync('bash', [join(root, '.github/scripts/gate-peer.sh'), 'prepare', entry.peer, into, entry.peer_variant ?? 'plain'], { cwd: checkout, encoding: 'utf8', env: { ...env, PATH: `${bin}:${env.PATH}`, CALLS: calls } });
  assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), ['pnpm install --frozen-lockfile --prefer-offline', 'e2e-build harness']);
});
