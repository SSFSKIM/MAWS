// node --test scripts/ci-gate-peer.test.mjs (from anywhere; no install needed). ci-gate-peer.mjs, ci-gate.sh's peer for
// the PEER_E2E groups, run whole against a repository whose origin's master and branch hold wire manifests.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./ci-gate-peer.mjs', import.meta.url));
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
  return { ...repo, draft, landed, tested: git('rev-parse', 'HEAD') };
}

test('a default peer from a merged branch middle maps to the first master state containing it', (t) => {
  const { git, peerAt, draft, landed, tested } = middleOfMergedBranch(t);
  assert.equal(git('merge-base', 'origin/master', tested), draft);
  const result = peerAt(tested);
  assert.equal(result.status, 0, result.notes.join('\n'));
  assert.deepEqual(result.trailers, [`Peer: ${landed}`, 'Peer-Wire: 3.2', 'Wire: 3.3']);
  assert.ok(result.notes.includes(`ci-gate: peer ${draft.slice(0, 8)} is not a master state; using ${landed.slice(0, 8)}, the first master commit that contains it`));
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
