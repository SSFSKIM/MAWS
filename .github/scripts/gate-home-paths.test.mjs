import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { PLACEHOLDERS, homePaths, homePathsChange } from './gate-home-paths.mjs';

// An invented name outside the allowlist stands for a real account everywhere below. Every path is built from NAME at run
// time, so this file holds no home-folder path itself (the check would count it).
const NAME = 'mallory';
const REAL = `/Users/${NAME}/work/proj/a.txt`;
const REAL_LINUX = `/home/${NAME}/work/b.txt`;
const entry = fileURLToPath(new URL('./gate-home-paths.mjs', import.meta.url));

function repository(t, files = { 'README.md': 'nothing here\n' }) {
  const cwd = mkdtempSync(join(tmpdir(), 'gate-home-paths-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'master'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.test');
  const write = (file, body) => { mkdirSync(dirname(join(cwd, file)), { recursive: true }); writeFileSync(join(cwd, file), body); };
  const commit = (changes = {}, message = 'change') => {
    for (const [file, body] of Object.entries(changes)) {
      if (body === null) git('rm', '-q', file); else write(file, body);
    }
    git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD');
  };
  commit(files, 'base');
  git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  return { cwd, git, write, commit };
}

const check = (r) => homePathsChange(r.cwd);

test('a new occurrence fails: in an existing file, and in a new file counted from zero', (t) => {
  const r = repository(t);
  r.commit({ 'README.md': `nothing here\nsee ${REAL}\n`, 'docs/new.md': `${REAL_LINUX}\n` });
  const result = check(r);
  assert.equal(result.added, 2);
  assert.deepEqual(result.files.map(({ path, lines }) => [path, lines]), [['README.md', [2]], ['docs/new.md', [1]]]);
});

test('the occurrence count of every kind of path: /Users, /home, URLs, several to a line', () => {
  assert.equal(homePaths(`a ${REAL} b ${REAL_LINUX}`).length, 2);
  assert.equal(homePaths(`file:///Users/${NAME}/x`).length, 1);
  assert.equal(homePaths(`"/home/${NAME}"`).length, 1);
  assert.equal(homePaths(`cd /Users/${NAME}\n/Users/${NAME}.x/y`).length, 2);
});

test('local-file URIs count, and relative paths, bracketed hosts and web URLs do not', () => {
  for (const text of [`file://localhost/Users/${NAME}/x`, `vscode://file/Users/${NAME}/x:3`, `vscode-insiders://file/home/${NAME}/x`, `[a](/Users/${NAME}/x)`]) assert.equal(homePaths(text).length, 1, text);
  for (const text of [`src//home/${NAME}/x`, `https://[::1]/home/${NAME}/x`, `https://example.com/home/${NAME}/x`, `a/b/Users/${NAME}/x`]) assert.equal(homePaths(text).length, 0, text);
});

test('the dash-encoded project-folder form counts, with the same placeholder rule', () => {
  assert.equal(homePaths(`~/.claude/projects/-Users-${NAME}-Developer-x/a.jsonl`).length, 1);
  assert.equal(homePaths(`-home-${NAME}-work`).length, 1);
  assert.equal(homePaths(`-Users-${NAME}`).length, 1);
  for (const name of ['me', 'runner', 'Example', 'maws-probe', 'o16probe']) assert.equal(homePaths(`projects/-Users-${name}-Developer-x`).length, 0, name);
  assert.equal(homePaths(`-home-maws-probe-x and -home-${NAME}-x`).length, 1);
  for (const text of [`pre-Users-${NAME}-x`, `a--Users-${NAME}`]) assert.equal(homePaths(text).length, 0, text);
});

test('a probe-VM account is a placeholder', () => {
  for (const name of ['o16probe', 'o3probe', 'probe', 'vm', 'maws-probe']) assert.equal(homePaths(`/home/${name}/x`).length, 0, name);
});

test('an edited line that keeps its path passes, and so does one moved within or across files', (t) => {
  const r = repository(t, { 'docs/old.md': `intro\nrun ${REAL} now\noutro\n`, 'docs/other.md': 'x\n' });
  r.commit({ 'docs/old.md': `intro rewritten\nrun ${REAL} later, and more words\noutro\n` });
  assert.equal(check(r).added, 0);
  r.commit({ 'docs/old.md': `intro rewritten\noutro\nrun ${REAL} later, and more words\n` });
  assert.equal(check(r).added, 0);
  r.commit({ 'docs/old.md': 'intro rewritten\noutro\n', 'docs/other.md': `x\nrun ${REAL} later, and more words\n` });
  assert.equal(check(r).added, 0);
});

test('placeholders and non-paths pass', (t) => {
  const r = repository(t);
  const lines = [...PLACEHOLDERS].flatMap((name) => [`/Users/${name}/work/proj/a.ts`, `/home/${name}/x`]);
  lines.push('/home/runner/work/MAWS/MAWS', '/Users/Me/x', '~/work/x', '$HOME/work', '${HOME}/x', '/Users/<name>/x', '/Users/*/x', `src/Users/${NAME}/x`, `apps/home/${NAME}/x`, '/home/.claude/x', '/Users/.mcp.json');
  r.commit({ 'docs/p.md': `${lines.join('\n')}\n` });
  assert.equal(check(r).added, 0);
  for (const name of ['me', 'you', 'user', 'username', 'example', 'alice', 'bob', 'runner']) assert.ok(PLACEHOLDERS.has(name), name);
});

test('a binary file is skipped, new or changed', (t) => {
  const r = repository(t);
  r.write('fixtures/a.bin', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(` ${REAL}\n`)]));
  r.git('add', '-A'); r.git('commit', '-qm', 'binary');
  assert.equal(check(r).added, 0);
  r.write('fixtures/a.bin', Buffer.concat([Buffer.from([0, 1, 3]), Buffer.from(` ${REAL} ${REAL_LINUX}\n`)]));
  r.git('add', '-A'); r.git('commit', '-qm', 'binary again');
  assert.equal(check(r).added, 0);
});

test('a deleted file never fails', (t) => {
  const r = repository(t, { 'docs/old.md': `${REAL}\n` });
  r.commit({ 'docs/old.md': null });
  assert.equal(check(r).added, -1);
  assert.deepEqual(check(r).files, []);
});

test('the total across the change decides: a rename, a split, and an add beside a removal pass', (t) => {
  const r = repository(t, { 'docs/old.md': `${REAL}\n${REAL_LINUX}\n`, 'docs/c.md': `${REAL}\n` });
  mkdirSync(join(r.cwd, 'docs/moved'));
  r.git('mv', 'docs/old.md', 'docs/moved/new-name.md'); r.git('commit', '-qm', 'rename');
  assert.equal(check(r).added, 0);
  r.commit({ 'docs/moved/new-name.md': `${REAL}\n`, 'docs/moved/second.md': `${REAL_LINUX}\n` }, 'split');
  assert.equal(check(r).added, 0);
  r.commit({ 'docs/c.md': 'gone\n', 'docs/d.md': `${REAL}\n` }, 'net zero');
  assert.equal(check(r).added, 0);
});

test('an add with nothing removed fails, naming only the files whose own count rose', (t) => {
  const r = repository(t, { 'docs/a.md': `${REAL}\n`, 'docs/b.md': 'x\ny\n' });
  r.commit({ 'docs/a.md': 'cleaned\n', 'docs/b.md': `x\n${REAL}\ny\n${REAL_LINUX}\n` });
  const result = check(r);
  assert.equal(result.added, 1);
  assert.deepEqual(result.files.map(({ path, lines }) => [path, lines]), [['docs/b.md', [2, 4]]]);
});

test('a second path on a line that already holds one fails', (t) => {
  const r = repository(t, { 'docs/a.md': `${REAL}\n` });
  r.commit({ 'docs/a.md': `${REAL} ${REAL_LINUX}\n` });
  assert.equal(check(r).added, 1);
});

test('the base is the merge base with master, not master\'s tip', (t) => {
  const r = repository(t, { 'docs/a.md': `${REAL}\n`, 'docs/b.md': 'b\n' });
  r.git('checkout', '-qb', 'work');
  r.commit({ 'docs/b.md': 'b edited\n' });
  r.git('checkout', '-q', 'master');
  r.commit({ 'docs/a.md': 'scrubbed\n' });
  r.git('update-ref', 'refs/remotes/origin/master', 'master');
  r.git('checkout', '-q', 'work');
  assert.equal(check(r).added, 0, 'the branch still holds a path master has since removed, which it did not add');
  r.commit({ 'docs/c.md': `${REAL}\n` });
  assert.equal(check(r).added, 1);
});

test('a missing or unusable base fails closed, never passes', (t) => {
  const r = repository(t);
  r.git('update-ref', '-d', 'refs/remotes/origin/master');
  assert.throws(() => check(r), /origin\/master/);
  assert.throws(() => homePathsChange(r.cwd, { head: 'not-a-commit' }));
  const shallow = mkdtempSync(join(tmpdir(), 'gate-home-paths-shallow-'));
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  const origin = repository(t);
  origin.commit({ 'a.md': 'a\n' });
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${origin.cwd}`, shallow]);
  execFileSync('git', ['-C', shallow, 'update-ref', 'refs/remotes/origin/master', 'HEAD']);
  assert.throws(() => homePathsChange(shallow), /shallow/);
  const run = spawnSync(process.execPath, [entry], { cwd: shallow, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /shallow/);
  assert.doesNotMatch(run.stdout, /passed/);
});

test('the command exits 1 on a rise, names file and line and the placeholder rule, and never echoes the path', (t) => {
  const r = repository(t);
  r.commit({ 'docs/n.md': `a\n${REAL}\n` });
  const run = spawnSync(process.execPath, [entry], { cwd: r.cwd, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /this change adds 1 home-folder path\(s\) in total/);
  assert.match(run.stderr, /docs\/n\.md:2/);
  assert.match(run.stderr, /placeholder/);
  assert.match(run.stderr, /~/);
  assert.doesNotMatch(run.stdout + run.stderr, new RegExp(NAME));
});

test('the command passes on a change that adds none', (t) => {
  const r = repository(t);
  r.commit({ 'docs/n.md': '/Users/me/work/proj/x\n/home/runner/work\n' });
  const run = spawnSync(process.execPath, [entry], { cwd: r.cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /home-paths: passed/);
});

test('the docs job runs it beside static on a full-history checkout, so a docs-only change is held to it too', () => {
  const workflow = readFileSync(new URL('../workflows/gate.yml', import.meta.url), 'utf8');
  const body = /\n {2}docs:\n([\s\S]*?)(?=\n {2}\S)/.exec(workflow)?.[1];
  assert.ok(body, 'the docs job exists');
  assert.match(body, /fetch-depth: 0/);
  assert.match(body, /\.github\/scripts\n/);
  assert.match(body, /run: node \.github\/scripts\/gate-home-paths\.mjs/);
});

test('the base is the remote-tracking branch itself: a tag of the same name cannot stand in for it', (t) => {
  const r = repository(t);
  r.commit({ 'docs/n.md': `${REAL}\n` });
  r.git('tag', 'origin/master', 'HEAD');
  assert.equal(check(r).added, 1);
  r.git('update-ref', '-d', 'refs/remotes/origin/master');
  assert.throws(() => check(r), /origin\/master/);
});

test('a submodule on one side of a type change leaves the file on the other side counted', (t) => {
  const gitlink = (r, path) => { r.git('rm', '-q', '--cached', path); r.git('update-index', '--add', '--cacheinfo', `160000,${r.git('rev-parse', 'HEAD')},${path}`); };
  // A file becomes a submodule while another file gains a path: the removal offsets it.
  const r = repository(t, { 'docs/sub': `${REAL}\n` });
  gitlink(r, 'docs/sub');
  r.write('docs/n.md', `${REAL}\n`); r.git('add', 'docs/n.md'); r.git('commit', '-qm', 'the file becomes a submodule, a path added elsewhere');
  assert.equal(check(r).added, 0);
  // A submodule becomes a file that holds a path: the file counts.
  const s = repository(t);
  s.git('update-index', '--add', '--cacheinfo', `160000,${s.git('rev-parse', 'HEAD')},docs/sub`);
  s.git('commit', '-qm', 'submodule');
  s.git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  s.git('rm', '-q', '--cached', 'docs/sub');
  s.commit({ 'docs/sub': `${REAL}\n` }, 'file in place of the submodule');
  assert.equal(check(s).added, 1);
});

test('a file name that carries a home path is redacted from the message, and git failures never print their stderr', (t) => {
  const r = repository(t);
  r.commit({ [`docs/Users/${NAME}.md`]: `${REAL}\n`, [`docs/at-${NAME}/home/${NAME}/n.md`]: `${REAL_LINUX}\n` });
  const run = spawnSync(process.execPath, [entry], { cwd: r.cwd, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /docs\/Users\/<redacted>:1/);
  assert.match(run.stderr, /docs\/at-mallory\/home\/<redacted>\/n\.md:1/);
  assert.doesNotMatch(run.stderr, /(Users|home)\/mallory/);
  r.git('config', 'diff.orderFile', `/Users/${NAME}/missing-order-file`);
  const broken = spawnSync(process.execPath, [entry], { cwd: r.cwd, encoding: 'utf8' });
  assert.equal(broken.status, 1);
  assert.doesNotMatch(broken.stdout + broken.stderr, new RegExp(NAME));
  assert.match(broken.stderr, /git diff failed/);
});
