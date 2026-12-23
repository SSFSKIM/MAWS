// What a call's result says happened, read from its text: why it failed, a test run's counts, what landed (a pull
// request, a commit, a push, a task on the person's board). Read leniently and never guessed: a line that is not
// recognised gives nothing, and a result that says two things gives neither.
import { stripAnsi } from '@shared/wire/ansi';
import type { Listing } from './listing';
import { answersNone, commandKind, endsAsking, exitIsItsOwn, printsExit, stepsOf, type Step } from './shell';

export interface TestCount { passed: number; failed: number }
// `label` and `name` are the line's words ("Opened pull request", then its number); `rest` what follows the name, faint
export interface Landed { kind: 'pr' | 'merge' | 'auto_merge' | 'task' | 'push' | 'commit'; label: string; name: string; rest?: string; url?: string; task?: string /* its number on the board, `t12` */ }
/** Whether it goes on standing somewhere, as a pull request or a task does: its line is its own, not a part of a run's. */
export const livesOn = (landed: Landed | undefined): boolean => landed !== undefined && landed.kind !== 'push' && landed.kind !== 'commit';
export interface Outcome {
  tests?: TestCount;
  landed?: Landed;
  none?: string; // the call answered "nothing found" or "no", which is no failure, in the fact's words
  fine?: true; // its exit code is no failure: a pipe closed early, or the last step only asked and the answer was no
  hidden?: true; // a later step took the place of its exit code, and its output does not say how it went
  ended?: string; // how a command left running in the background ended, where that is no failure: "stopped"
  found?: string; // how much it found, or what it made is called: "8 results", "ACM-88"
  listing?: Listing; // what a call that lists something answered, as data
}
export interface Reading extends Outcome { reason?: string /* why it failed, whatever its exit code said */ }

const LINE_READ = 400; // a line is read this far: one of a minified file runs to megabytes, and the patterns below walk it more than once
const REASON_COLUMNS = 140;
const cut = (text: string) => (text.length > REASON_COLUMNS ? `${text.slice(0, REASON_COLUMNS - 1).trimEnd()}…` : text);
const EMPTY = /^[\s\p{P}\p{S}]*$/u;
const NOISE = [
  /^(?:command )?(?:exited with |failed with )?exit code:? \d+\.?$/i, /^npm (?:err!|error|warn)\s*(?:code|path|command|errno|syscall|signal|cwd|workspace|location|lifecycle script|a complete log|enoent$|$)/i,
  /\bELIFECYCLE\b/, /^error command failed/i, /^(?:error: )?(?:process completed|command failed) with exit code/i, /^at\s+\S/, /^>\s/, /^\$\s/, /^traceback\b/i, /^\d+\s*[|│]/, /^[|│]/, /^make(?:\[\d+\])?: (?:\*\*\* \[|entering|leaving)/i,
  /\b(?:0|no) (?:errors?|failures?|failed|problems?)\b/i, /^(?:stdout|stderr)\s*[|:]/i, /^file ".*", line \d+/i,
];
const SAID = /^(?:\S+\s*)?(?:[A-Z]\w*(?:Error|Exception)|error|fatal(?: error)?|panic|thread '.*' panicked)(?:\s*[[(][\w-]+[\])])?(?:\s+[A-Z]{2,}\d+)?:\s*\S/i;
const TELLS = /\b(?:errors?|fatal|cannot|can't|can not|could not|couldn't|unable|not found|no such|no rule to|denied|refused|timed? ?out|not allowed|rejected|already exists|failed|aborted|unauthorized|forbidden|too (?:large|long|many))\b/i;
// Words a line of any log may hold: they tell a reason only near the output's end
const HINTS = /\b(?:expired|invalid|unexpected|unknown|missing|must|conflict|undefined|does not|doesn't|did not|fail(?:ure|s|ing)?)\b/i;
const NEAR_END = 10;
// The one line a short output holds, where it is a sentence and not a value, a path or a hash
const SENTENCE = /^\p{L}[\p{L}'’-]*(?:\s+\S+){2,}$/u;
// The exception a trace ends in: the first unindented line after its frames
const RAISED = /^[A-Za-z_][\w.]*(?::\s.*|)$/;

const LONG_PATH = /(?<=^|[\s'"“(=])(?:~|\/[\w.@+-])[^\s'"”:),]{40,}/g; // read by its end: the file, and the folder it is in
// A line as a sentence: the marks, the place in a file and the code of a compiler's or a linter's line left out
function sentence(line: string): string {
  return line
    .replace(/^<error>(.*)<\/error>$/, '$1') // the engine's own mark on what ended a command
    .replace(/^npm (?:err!|error)\s*/i, '')
    .replace(/^(?:[✖×✗✘●❯⨯•*-]|FAIL\b:?|\[(?:error|vite|\w+ error)\])\s+/i, '')
    .replace(/^\S+(?:\(\d+(?:,\d+)?\)|:\d+(?::\d+)?):?\s*(?:-\s*)?(?=(?:error|fatal)\b)/i, '')
    .replace(/^(?:uncaught |unhandled )?(?:error|fatal(?: error)?|err!?)(?:\s*[[(][\w-]+[\])])?(?:\s+[A-Z]{2,}\d+)?:\s*/i, '')
    .replace(/^(?:bash|zsh|sh)(?::\s*line \d+)?:\s*/i, '')
    .replace(/^-\[[^\]]+\]\s*:\s*/, '') // XCTest's own name for the test
    .replace(/^(?:[a-z_]\w*\.)+(?=[A-Z]\w*(?::|$))/, '') // the module a Python exception lives in
    .replace(/^make(?:\[\d+\])?: (?:\*\*\* )?(?=no rule to )/i, '')
    .replace(/\.\s+Stop\.$/, '')
    .replace(/\[Errno \d+\] /, '')
    .replace(LONG_PATH, (path) => `…/${path.split('/').filter(Boolean).slice(-2).join('/')}`)
    .replace(/(?<!\.)\.$/, '')
    .trim();
}

/** The line of a failed result that says why, null where none does: a line of plain output is no reason. */
export function reasonOf(text: string): string | null {
  const plain = stripAnsi(text).trim();
  if (plain.startsWith('{')) {
    try {
      const value = JSON.parse(plain) as Record<string, unknown>;
      const inner = value.error ?? value.message;
      const said = typeof inner === 'string' ? inner : (inner as { message?: unknown } | null)?.message;
      if (typeof said === 'string' && said.trim() !== '') return cut(sentence(said.trim().split(/\r?\n/, 1)[0]!));
    } catch { /* not JSON: read as text */ }
  }
  const all = plain.split(/\r?\n/);
  const lines = (all.length > 1200 ? [...all.slice(0, 200), ...all.slice(-1000)] : all).map((line) => line.slice(0, LINE_READ).trim()).filter((line) => !EMPTY.test(line) && !NOISE.some((noise) => noise.test(line)));
  if (lines.length === 0) return null;
  const line = raised(plain) ?? lines.find((candidate) => SAID.test(candidate))
    ?? lines.slice(-NEAR_END).find((candidate) => TELLS.test(candidate) || HINTS.test(candidate)) ?? lines.find((candidate) => TELLS.test(candidate))
    ?? (lines.length === 1 && SENTENCE.test(lines[0]!) ? lines[0]! : null);
  if (line === null) return null;
  const words = sentence(line);
  return cut(EMPTY.test(words) ? line : words);
}
function raised(text: string): string | null {
  const from = text.lastIndexOf('Traceback (most recent call last)');
  if (from < 0) return null;
  return text.slice(from).split(/\r?\n/).slice(1).find((line) => RAISED.test(line)) ?? null;
}

const n = (text: string | undefined) => (text === undefined ? 0 : Number(text.replaceAll(',', '')));
const NUMBER = '([\\d,]+)';
const within = (text: string, words: string) => n(new RegExp(`${NUMBER} ${words}\\b`, 'i').exec(text)?.[1]);

/** The counts of the test run a text ends in, null where it holds none or where two of its runs disagree. */
export function testsOf(text: string): TestCount | null {
  const runs: TestCount[] = [];
  const add = (passed: number, failed: number) => { if (passed + failed > 0) runs.push({ passed, failed }); };
  let cargo = null as TestCount | null; // cast: each is assigned in a loop the checker does not follow
  let playwright = null as { failed: number } | null;
  let pass: number | null = null; // node's and bun's two lines
  let mocha = null as TestCount | null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.length > 300 || !/\d/.test(line)) continue;
    let m: RegExpExecArray | null;
    if (/^Tests:?\s+.*\b(?:passed|failed)\b/.test(line)) add(within(line, 'passed'), within(line, 'failed')); // vitest, jest
    else if (/^=+ .*\b(?:passed|failed|errors?)\b.* in [\d.:]+/.test(line) || /^\d+ (?:passed|failed)\b.* in [\d.]+s/.test(line)) add(within(line, 'passed'), within(line, 'failed') + within(line, 'errors?')); // pytest
    else if ((m = /^test result: \w+\. (\d+) passed; (\d+) failed/.exec(line))) cargo = { passed: (cargo?.passed ?? 0) + n(m[1]), failed: (cargo?.failed ?? 0) + n(m[2]) };
    else if ((m = /^(\d+) failed$/.exec(line))) playwright = { failed: n(m[1]) };
    else if ((m = /^(\d+) passed \([\d.]+m?s?(?:\s*\w+)?\)$/.exec(line))) { add(n(m[1]), playwright?.failed ?? 0); playwright = null; }
    else if ((m = /^(?:# |ℹ )?pass(?:es)? (\d+)$/.exec(line)) || (m = /^(\d+) pass$/.exec(line))) pass = n(m[1]);
    else if (pass !== null && ((m = /^(?:# |ℹ )?fail (\d+)$/.exec(line)) || (m = /^(\d+) fail$/.exec(line)))) { add(pass, n(m[1])); pass = null; }
    else if ((m = /^(\d+) passing\b/.exec(line))) { mocha = { passed: n(m[1]), failed: 0 }; }
    else if ((m = /^(\d+) failing$/.exec(line)) && mocha !== null) mocha.failed = n(m[1]);
    else if ((m = /^Executed (\d+) tests?, with (\d+) failures?/.exec(line))) add(n(m[1]) - n(m[2]), n(m[2])); // XCTest: suite by suite, the last the whole
    else if ((m = /Test run with (\d+) tests? .*?(passed|failed)/.exec(line)) && m[2] === 'passed') add(n(m[1]), 0); // Swift Testing
  }
  if (cargo !== null) add(cargo.passed, cargo.failed);
  if (mocha !== null) add(mocha.passed, mocha.failed);
  if (playwright !== null) add(0, playwright.failed);
  const last = runs.at(-1);
  return last === undefined || (last.failed === 0 && runs.some((run) => run.failed > 0)) ? null : last;
}

const program = (step: Step) => step.words[0]!.slice(step.words[0]!.lastIndexOf('/') + 1);
const has = (step: Step, ...words: string[]) => words.every((word) => step.words.includes(word));
function flag(step: Step, ...names: string[]): string | null {
  for (let i = 1; i < step.words.length; i += 1) {
    const word = step.words[i]!;
    if (names.includes(word)) return step.words[i + 1] ?? null;
    const named = names.find((name) => name.startsWith('--') && word.startsWith(`${name}=`));
    if (named !== undefined) return word.slice(named.length + 1);
  }
  return null;
}
const oneLine = (text: string | null) => (text === null || text.includes('$') || text.trim() === '' ? undefined : text.trim().split(/\r?\n/, 1)[0]); // a shell variable's value is not known here

const PUSHED = /^\s*(?:[+*=]\s+)?(?:[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,}|\[new branch\]|\[new tag\])\s+\S+\s+->\s+(\S+)/;
const COMMITTED = /^\[(\S+)(?: \([^)]*\))? ([0-9a-f]{7,})\] (.+)$/;
const GIT_FAILED = /^(?:\s*!\s+\[(?:remote )?rejected\].*|error: failed to push .*|CONFLICT \(.*|fatal: .*|error: could not apply .*)$/;
// The board's own line for a task it took: its number, its class and its title
const ASSIGNED = /^(t[1-9]\d*) (?:blocking|needed|optional) ("(?:[^"\\]|\\.)*")\s*$/m;
const unquoted = (text: string): string => {
  try {
    return String(JSON.parse(text));
  } catch {
    return text.slice(1, -1);
  }
};
const MOVES = new Set(['push', 'merge', 'rebase', 'cherry-pick', 'pull', 'commit', 'revert', 'am', 'switch', 'checkout']);

function landedOf(steps: readonly Step[], text: string): Landed | null {
  const gh = steps.filter((step) => program(step) === 'gh');
  const lines = text.split(/\r?\n/);
  const create = gh.find((step) => has(step, 'pr', 'create'));
  if (create !== undefined) {
    const url = [...text.matchAll(/https:\/\/\S+\/pull\/(\d+)\b/g)].at(-1);
    if (url !== undefined && !/already exists/.test(text)) return { kind: 'pr', label: 'Opened pull request', name: `#${url[1]}`, ...(oneLine(flag(create, '--title', '-t')) !== undefined && { rest: oneLine(flag(create, '--title', '-t'))! }), url: url[0] };
  }
  if (gh.some((step) => has(step, 'pr', 'merge'))) {
    const where = (repository: string, number: string) => (/^[\w.-]+\/[\w.-]+$/.test(repository) ? { url: `https://github.com/${repository}/pull/${number}` } : {});
    const merged = /[Mm]erged pull request (\S*?)#(\d+)/.exec(text);
    if (merged !== null) return { kind: 'merge', label: 'Merged pull request', name: `#${merged[2]}`, ...where(merged[1]!, merged[2]!) };
    const auto = /[Pp]ull request (\S*?)#(\d+) will be (?:automatically )?merged/.exec(text);
    if (auto !== null) return { kind: 'auto_merge', label: 'Set to merge when checks pass: pull request', name: `#${auto[2]}`, ...where(auto[1]!, auto[2]!) };
  }
  const task = steps.find((step) => program(step) === 'task' && (step.words[1] === 'assign-human' || (step.words[1] === 'assign' && has(step, '--class'))));
  const assigned = task === undefined ? null : ASSIGNED.exec(text);
  if (assigned !== null) return { kind: 'task', label: 'Put a task on your board:', name: oneLine(flag(task!, '--title')) ?? unquoted(assigned[2]!), task: assigned[1]! };
  if (steps.some((step) => program(step) === 'git' && has(step, 'push'))) {
    const pushed = lines.findLast((line) => PUSHED.test(line));
    if (pushed !== undefined) return { kind: 'push', label: 'Pushed', name: PUSHED.exec(pushed)![1]! };
  }
  if (steps.some((step) => program(step) === 'git' && has(step, 'commit'))) {
    const committed = lines.findLast((line) => COMMITTED.test(line));
    if (committed !== undefined) return { kind: 'commit', label: 'Committed', name: COMMITTED.exec(committed)![3]! };
  }
  return null;
}

// git's own word that a push or a merge did not happen, where a pipe or a `|| true` hid its exit code; one a later line
// of the same output answers is no failure
function gitFailure(steps: readonly Step[], text: string): string | null {
  if (!steps.some((step) => program(step) === 'git' && step.words.some((word) => MOVES.has(word)))) return null;
  const lines = stripAnsi(text).split(/\r?\n/);
  const failed = lines.findLastIndex((line) => GIT_FAILED.test(line));
  if (failed < 0) return null;
  if (lines.slice(failed + 1).some((line) => PUSHED.test(line) || COMMITTED.test(line) || /^(?:Everything up-to-date|Merge made|Successfully rebased|Already up to date|Fast-forward)/.test(line))) return null;
  const first = lines.find((line) => GIT_FAILED.test(line))!;
  if (/rejected\]/.test(first)) return `Push rejected${/\(([^)]+)\)\s*$/.exec(first) ? `: ${/\(([^)]+)\)\s*$/.exec(first)![1]}` : ''}`;
  if (first.startsWith('CONFLICT')) return cut(first.replace(/^CONFLICT \([^)]*\):\s*/, ''));
  return cut(sentence(first));
}

// A compiler's or a linter's own word that it found errors, for a check whose exit code a pipe took
const CHECK_FAILED = /^\S.*\berror TS\d+: |^Found [1-9]\d* errors?\b|^✖ \d+ problems? \((?!0 errors)|^error(?:\[E\d+\])?: (?!0)|^\s*FAIL\s|^RED \d/m;
const PRINTED_EXIT = /^\W*(?:[\w ]*\b(?:exit(?:ed)?(?: ?code| ?status)?|rc|status|code))\W*(\d+)\W*$/im;
function printedExit(command: string, text: string): number | null {
  if (!printsExit(command)) return null;
  const all = [...text.split('\n').map((line) => line.slice(0, 80)).join('\n').matchAll(new RegExp(PRINTED_EXIT.source, 'gim'))].map((match) => Number(match[1]));
  return all.length === 0 ? null : (all.find((code) => code !== 0) ?? 0);
}

const EXITED = /^Exit code (\d+)\s*\n?/;
const PIPE_CLOSED = '141'; // `… | head -1` under pipefail: the reader had enough
const unsaid = (body: string, code: string | undefined) => (body.trim() === '' ? 'failed with no output' : code === undefined ? 'failed' : `ended with code ${code}`);
/** What a shell call's result says. `failed`: the engine marked the result an error. */
export function readShell(command: string, text: string, failed: boolean): Reading {
  const steps = stepsOf(command);
  const exit = EXITED.exec(text);
  const code = exit?.[1];
  const body = exit === null ? text : text.slice(exit[0].length);
  if (failed && code === '1') {
    const none = answersNone(command);
    if (none === 'search' && body.trim() === '') return { none: 'no matches' };
    if (none === 'compare') return { none: body.trim() === '' ? 'no' : 'differs' };
  }
  const runs = steps.length > 0 && commandKind(command) !== 'read';
  const tests = runs ? testsOf(stripAnsi(body)) : null;
  if (tests !== null && tests.failed > 0) return { tests, reason: `${tests.failed} ${tests.failed === 1 ? 'test' : 'tests'} failed` };
  const fine = failed && (code === PIPE_CLOSED || (code === '1' && endsAsking(command) && !tellsWhy(lastLine(body))));
  if (failed && !fine) return { reason: reasonOf(body) ?? unsaid(body, code) };
  const stopped = runs ? gitFailure(steps, body) : null;
  if (stopped !== null) return { reason: stopped };
  const own = !runs || (!fine && exitIsItsOwn(command));
  const printed = own ? null : printedExit(command, body);
  const checks = commandKind(command) === 'check';
  if (!own && tests === null && ((printed !== null && printed !== 0) || (printed === null && checks && CHECK_FAILED.test(stripAnsi(body))))) return { reason: reasonOf(body.replace(PRINTED_EXIT, '')) ?? unsaid(body, printed === null ? undefined : String(printed)) };
  const landed = runs ? landedOf(steps, stripAnsi(body)) : null;
  return { ...(fine && { fine }), ...(tests !== null && { tests }), ...(landed !== null && { landed }), ...(!own && tests === null && landed === null && printed !== 0 && { hidden: true as const }) };
}
// `ls` of what is not there has answered; any other word of trouble is one
const tellsWhy = (line: string) => !/^ls: .*: No such file or directory$/.test(line) && (SAID.test(line) || TELLS.test(line));
const lastLine = (text: string) => text.slice(-20_000).trimEnd().split(/\r?\n/).at(-1)!.slice(0, LINE_READ);
