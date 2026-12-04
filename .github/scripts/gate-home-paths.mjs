// The repository is public, so a change must not add a home-folder path (/Users/<name>/..., /home/<name>/...) that
// names a real account. The owner's ruling of 2026-12-04, "block new ones only": the files that hold such paths today
// and git history stay as they are, and this check stops only a rise.
//
// The rise is the total over the whole change, not per file: the occurrences in every changed file's blob at the tested
// commit, less those in its blob at the base. So a line edited or moved keeps its path, a rename or a split that keeps
// the paths passes, a path added beside one removed elsewhere is net zero, and a deleted file only lowers the total. A
// new file counts from zero. A binary file (a NUL byte in its first 8000 bytes, git's own test) is skipped.
//
// The base is the merge base of the tested commit and origin/master, as gate-docs.mjs reads it: the gate workflow's
// checkouts that need history fetch it all (fetch-depth: 0). A gate-ci nonce commit has its parent's tree, so its diff is
// the parent's. Without a trustworthy base (no origin/master, a shallow checkout, no merge base) the check fails: it never
// passes on a diff it could not compute.
//
// A `<name>` that is a placeholder is not an occurrence (PLACEHOLDERS, from what the tree's tests invent). The message
// names files and lines and never prints the path: the log is public too. Run from the checkout's root.
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDERS = new Set([
  'me', 'you', 'user', 'username', 'name', 'yourname', 'example', 'alice', 'bob', 'runner', 'dev', 'owner', 'tester',
  'someone', 'somebody', 'nobody', 'shared', // /Users/Shared is macOS's own shared folder
  'a', 'b', 'c', 'u', 'x', 'o',
]);

// `/Users/<name>` or `/home/<name>` as the start of an absolute path: the slash is not the end of a word or a `~`, `$HOME`
// or `${…}` prefix, so `src/home/x` and `~/home/x` are not it, while `file:///Users/x` is. A name starts with a letter,
// digit or underscore (so `/home/.claude` is not one) and may carry dots and dashes inside.
const HOME_PATH = /(?<![\p{L}\p{N}_.~}-])\/(?:Users|home)\/([\p{L}\p{N}_][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*)/gu;

// Every occurrence in the text whose name is not a placeholder.
export const homePaths = (text) => [...text.matchAll(HOME_PATH)].filter((match) => !PLACEHOLDERS.has(match[1].toLowerCase())).map((match) => ({ index: match.index, name: match[1] }));

// The 1-based line numbers of the text's occurrences, one entry per occurrence.
function occurrenceLines(text) {
  const lines = [];
  text.split('\n').forEach((line, i) => { for (let n = homePaths(line).length; n > 0; n--) lines.push(i + 1); });
  return lines;
}

const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0);
const ZERO = /^0+$/;
const BATCH = 200;

export function homePathsChange(cwd, { head = 'HEAD', baseRef = 'origin/master' } = {}) {
  const git = (args, input) => execFileSync('git', args, { cwd, input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });
  const text = (...args) => git(args).toString('utf8').trimEnd();
  const fail = (message) => { throw new Error(message); };
  const probe = (args, message) => { try { return text(...args); } catch { return fail(message); } };

  if (probe(['rev-parse', '--is-shallow-repository'], 'cannot tell whether the checkout is shallow') === 'true') fail(`the checkout is shallow, so its merge base with ${baseRef} cannot be trusted (check out with fetch-depth: 0)`);
  const tip = probe(['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`], `${baseRef} is not in this checkout, so there is no base to compare against (check out with fetch-depth: 0)`);
  const tested = probe(['rev-parse', '--verify', '--quiet', `${head}^{commit}`], `${head} is not a commit of this checkout`);
  const base = probe(['merge-base', tip, tested], `no merge base of ${head} and ${baseRef}`);

  // One record per changed path, both sides' blob ids; a rename is its deleted and its added path.
  const tokens = git(['diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', base, tested]).toString('utf8').split('\0');
  const changes = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) /.exec(tokens[i]) ?? fail(`cannot read git's diff record for ${tokens[i + 1]}`);
    if (meta[1] === '160000' || meta[2] === '160000') continue; // a submodule's commit is no file
    changes.push({ path: tokens[i + 1], old: ZERO.test(meta[3]) ? null : meta[3], new: ZERO.test(meta[4]) ? null : meta[4] });
  }

  // The occurrence lines of each distinct blob, read through one `git cat-file --batch` at a time; null for a binary one.
  const blobs = new Map();
  const wanted = [...new Set(changes.flatMap((change) => [change.old, change.new]).filter(Boolean))];
  for (let start = 0; start < wanted.length; start += BATCH) {
    const output = git(['cat-file', '--batch'], `${wanted.slice(start, start + BATCH).join('\n')}\n`);
    let at = 0;
    while (at < output.length) {
      const eol = output.indexOf(10, at);
      const [oid, type, size] = output.toString('utf8', at, eol).split(' ');
      if (type !== 'blob') fail(`${oid} is not a readable blob`);
      const body = output.subarray(eol + 1, eol + 1 + Number(size));
      blobs.set(oid, isBinary(body) ? null : occurrenceLines(body.toString('utf8')));
      at = eol + 1 + Number(size) + 1;
    }
  }
  for (const oid of wanted) if (!blobs.has(oid)) fail(`${oid} could not be read`);

  const countOf = (oid) => (oid ? blobs.get(oid)?.length ?? 0 : 0);
  const files = [];
  let before = 0;
  let after = 0;
  for (const change of changes) {
    const [was, is] = [countOf(change.old), countOf(change.new)];
    before += was; after += is;
    if (is > was) files.push({ path: change.path, before: was, after: is, lines: blobs.get(change.new) });
  }
  const added = after - before;
  if (added > 0) for (const file of files) file.lines = [...new Set(addedOccurrences(git, base, tested, file))];
  return { base, added, before, after, changed: changes.length, files: added > 0 ? files : [] };
}

// A rising file's occurrence lines that the change itself wrote (git diff -U0's added lines), else all of its occurrences.
function addedOccurrences(git, base, tested, file) {
  const diff = git(['-c', 'core.quotePath=false', 'diff', '-U0', '--no-renames', '--no-ext-diff', base, tested, '--', `:(literal)${file.path}`]).toString('utf8');
  const added = new Set();
  for (const [, start, length = '1'] of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) for (let n = 0; n < Number(length); n++) added.add(Number(start) + n);
  const lines = file.lines.filter((line) => added.has(line));
  return lines.length > 0 ? lines : file.lines;
}

export function report({ added, before, after, changed, files }) {
  if (added <= 0) return `home-paths: passed (${before} before, ${after} after, across ${changed} changed files)`;
  const listed = files.slice(0, 100).map((file) => `  ${file.path}:${file.lines.join(',')}`);
  if (files.length > listed.length) listed.push(`  and ${files.length - listed.length} more files`);
  return [
    `home-paths: this change adds ${added} home-folder path(s) in total (${before} before, ${after} after, across ${changed} changed files), in the files and lines below.`,
    ...listed,
    'Write each one as a placeholder (/Users/me/..., /home/user/...) or as ~, not as the real home folder; the repository is public.',
    'Paths already in the tree may be edited or moved; only a rise in the total fails.',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = homePathsChange(process.cwd());
    if (result.added > 0) { process.stderr.write(`${report(result)}\n`); process.exitCode = 1; } else process.stdout.write(`${report(result)}\n`);
  } catch (error) {
    process.stderr.write(`home-paths: ${error.message}\n`);
    process.exitCode = 1;
  }
}
