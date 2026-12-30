// What a shell command does, read from its words: the programs it runs, whether it only reads, what it checks. Read
// leniently (quotes, separators, a here-document's end); a command this cannot take apart is `other`, never a guess.

export type CommandKind = 'change' | 'check' | 'read' | 'other';

const SEPARATORS = new Set(['&&', '||', ';', '|', '|&', '&', '\n']);
interface Token { text: string; bare: boolean /* no quote in it: may be a separator or a redirection */ }

function tokens(command: string): Token[] {
  const out: Token[] = [];
  let word = '';
  let quoted = false;
  let quote: string | null = null;
  const flush = () => {
    if (word !== '' || quoted) out.push({ text: word, bare: !quoted });
    word = '';
    quoted = false;
  };
  for (let i = 0; i < command.length; i += 1) {
    const char = command[i]!;
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && i + 1 < command.length) word += command[(i += 1)]!;
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
    } else if (char === '\\' && i + 1 < command.length) {
      i += 1;
      if (command[i] !== '\n') word += command[i]!;
    } else if (char === '#' && word === '' && !quoted) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i += 1;
    } else if (char === '\n' || char === ';' || char === '|' || (char === '&' && command[i - 1] !== '>' && command[i + 1] !== '>')) {
      flush();
      const pair = char !== '\n' && char !== ';' && (command[i + 1] === char || (char === '|' && command[i + 1] === '&'));
      out.push({ text: pair ? command.slice(i, i + 2) : char, bare: true });
      if (pair) i += 1;
    } else if (char === ' ' || char === '\t' || char === '\r') flush();
    else word += char;
  }
  flush();
  return out;
}

const MAX_READ = 20_000; // a here-document's file can be long; what a command does is in its first lines
const PREFIXES = new Set(['time', 'nice', 'nohup', 'env', 'sudo', 'command', 'exec', 'timeout', 'gtimeout', 'xargs']);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const REDIRECT = /^(?:\d*(?:>>?|<|>&|<<<?)-?|&>>?)/;
const NOWHERE = /^(?:\/dev\/|&|(?:\/private)?\/tmp\/|\$\{?TMPDIR)/; // nor does a file for the moment change anything

export interface Step { words: string[]; piped: boolean /* its input is the step before it */; next: string | null /* the separator after it */; writes?: true /* its output goes to a file */ }
const stepsMemo = new Map<string, Step[]>();
/** The commands of a command line, each its words, without redirections, assignments and wrappers (`time`, `sudo`). */
export function stepsOf(command: string): Step[] {
  const known = stepsMemo.get(command);
  if (known !== undefined) return known;
  const heredoc = /<<-?\s*['"]?([A-Za-z_]\w*)['"]?[^\n]*\n/.exec(command);
  const body = heredoc === null ? command : (() => {
    const from = heredoc.index + heredoc[0].length;
    const end = new RegExp(`^\\s*${heredoc[1]}\\s*$`, 'm').exec(command.slice(from));
    return command.slice(0, from) + (end === null ? '' : command.slice(from + end.index + end[0].length));
  })();
  const steps: Step[] = [];
  let words: string[] = [];
  let piped = false;
  let skip = false;
  let out = false; // the redirection before a file's name sends the output there
  let writes = false;
  const flush = (next: string | null) => {
    let at = 0;
    while (at < words.length && (ASSIGNMENT.test(words[at]!) || PREFIXES.has(words[at]!) || (at > 0 && /^(?:-\S+|\d+[smh]?)$/.test(words[at]!)))) at += 1;
    if (at < words.length) steps.push({ words: words.slice(at), piped, next, ...(writes && { writes }) });
    words = [];
    writes = false;
    piped = next === '|' || next === '|&';
    skip = false;
  };
  for (const { text, bare } of tokens(body.slice(0, MAX_READ))) {
    if (bare && SEPARATORS.has(text)) flush(text);
    else if (skip) {
      skip = false;
      writes ||= out && !NOWHERE.test(text);
    } else if (bare && REDIRECT.test(text)) {
      const file = text.slice(REDIRECT.exec(text)![0].length);
      skip = file === ''; // the file is the next word
      out = /^[1&]?>>?(?!&)/.test(text);
      writes ||= out && !skip && !NOWHERE.test(file);
    }
    else words.push(bare ? text.replace(/^[({]+|[)}]+$/g, '') || text : text);
  }
  flush(null);
  if (stepsMemo.size > 2000) stepsMemo.clear();
  stepsMemo.set(command, steps);
  return steps;
}

const name = (word: string) => word.slice(word.lastIndexOf('/') + 1).replace(/\.exe$/, '');
const READERS = new Set('ls cat head tail wc find fd rg grep egrep fgrep zgrep awk jq yq tree du df stat file diff cmp sort uniq cut tr date which type pwd echo printf less more ps pgrep lsof env printenv uname whoami hostname id test [ [[ true sleep cd pushd popd column nl od xxd strings md5 shasum base64 basename dirname realpath readlink seq comm paste'.split(' '));
const CHECK_WORD = /^(?:test|tests|check|checks|lint|typecheck|type-check|types|tsc|vitest|jest|eslint|oxlint|pytest|mypy|ruff|clippy|playwright|mocha|rspec|ctest|verify|validate|build|audit|e2e|unit|gate|gates|ci-gate|ci|shellcheck|knip)(?:[:.-].*)?$/;
const RUNNERS = new Set('npm pnpm yarn bun npx pnpx bunx uvx uv poetry cargo go make just node deno swift xcodebuild gradle mvn dotnet turbo python python3 sh bash zsh bazel'.split(' '));
const SHELLS = new Set(['sh', 'bash', 'zsh']);
const GIT_READS = new Set('status log diff show branch blame rev-parse ls-files ls-tree remote describe shortlog reflog cat-file rev-list merge-base grep fetch config for-each-ref name-rev worktree'.split(' '));
// The commands above that change something by their next word or a flag
const GIT_WRITES: Readonly<Record<string, RegExp>> = { branch: /^(?:-[dDmMcCf]|--(?:delete|move|copy|force))$/, worktree: /^(?:add|remove|prune|move|repair)$/, remote: /^(?:add|remove|rm|rename|set-url|prune)$/ };
const gitWords = (words: readonly string[]): readonly string[] => {
  let at = 1;
  while (at < words.length && words[at]!.startsWith('-')) at += /^-[cC]$/.test(words[at]!) ? 2 : 1; // `git -C folder status`
  return words.slice(at);
};
const METHOD = /^(?:POST|PUT|PATCH|DELETE)$/i;

// The step's own words: a runner's script (`npm run typecheck` is `typecheck`), else the program
function scriptOf(words: readonly string[]): string {
  const program = name(words[0]!);
  if (!RUNNERS.has(program)) return program;
  const rest = words.slice(1).filter((word) => !word.startsWith('-') && word !== 'run' && word !== 'exec' && word !== '-m');
  return rest[0] === undefined ? program : name(rest[0]).replace(/\.(?:sh|ts|js|mjs|cjs|py)$/, '');
}
function kindOfStep({ words, writes, piped }: Step): CommandKind {
  const program = name(words[0]!);
  if (writes === true && /^(?:cat|echo|printf)$/.test(program)) return 'change';
  if (READERS.has(program) || (program === 'tee' && piped)) return 'read'; // `npm test | tee run.log` keeps what it printed
  if (program === 'sed') return words.some((word) => /^-[a-zA-Z]*i/.test(word)) ? 'change' : 'read';
  const verb = words.slice(1).find((word) => !word.startsWith('-'));
  if (program === 'git') {
    const [command, ...rest] = gitWords(words);
    if (command === undefined) return 'other';
    return GIT_READS.has(command) && !rest.some((word) => GIT_WRITES[command]?.test(word)) ? 'read' : 'change';
  }
  if (program === 'gh' && words[1] === 'api') return words.some((word) => METHOD.test(word) || /^--method=(?!GET)/i.test(word)) ? 'change' : 'read';
  if (program === 'gh') return words.some((word) => /^(?:create|merge|close|edit|comment|reopen|delete|upload|rerun|cancel)$/.test(word)) ? 'change' : 'read';
  if (CHECK_WORD.test(scriptOf(words)) || CHECK_WORD.test(program)) return 'check';
  if (/^(?:rm|mv|cp|mkdir|touch|ln|chmod|tee|patch|install|dd|rsync|scp)$/.test(program)) return 'change';
  if (RUNNERS.has(program) && /^(?:install|add|remove|uninstall|i|publish|format|fmt)$/.test(verb ?? '')) return 'change';
  return 'other';
}
/** What a command line does as a whole: what it changes, else what it checks, else what it ran, else what it reads. */
export function commandKind(command: string): CommandKind {
  const kinds = new Set(stepsOf(command).map(kindOfStep));
  if (kinds.has('change')) return 'change';
  if (kinds.has('check')) return 'check';
  return kinds.size === 0 || kinds.has('other') ? 'other' : 'read';
}

/** Whether a command's exit 1 with nothing printed is its answer "none", not a failure: one search, or a comparison, alone. */
export function answersNone(command: string): 'search' | 'compare' | null {
  const steps = stepsOf(command).filter((step) => !['cd', 'pushd'].includes(name(step.words[0]!)));
  if (steps.length === 0 || steps.slice(1).some((step) => !step.piped)) return null;
  const program = name(steps.at(-1)!.words[0]!);
  if (/^(?:rg|[efz]?grep|pgrep|which)$/.test(program)) return 'search';
  return program === 'diff' || program === 'cmp' || program === 'test' || program === '[' ? 'compare' : null;
}

const KEYWORDS = new Set(['done', 'fi', 'esac', 'then', 'do', 'else', 'if', 'for', 'while', 'until', 'elif', '!', 'case']);
const ASKS = /^(?:rg|[efz]?grep|pgrep|which|type|command|test|\[|\[\[|diff|cmp|ls|stat|find|lsof|ps)$/;
const QUIET = /2>\s*\/dev\/null|&>\s*\/dev\/null/;
/** Whether a command line's exit 1 may be no more than its last step's answer: it ends in a search, a comparison or a
 *  look at what may not be there, and what stands before that step on its own would have gone on whatever it did. */
export function endsAsking(command: string): boolean {
  const steps = stepsOf(command).map((step) => ({ ...step, words: step.words.slice(step.words.findIndex((word) => !KEYWORDS.has(word))) })).filter((step) => !KEYWORDS.has(step.words[0]!));
  if (steps.some((step) => name(step.words[0]!) === 'set' && /^-[a-z]*e/.test(step.words[1] ?? ''))) return false;
  const last = steps.at(-1);
  if (last === undefined) return false;
  if (name(last.words[0]!) === 'ssh') return last.words.length > 2 && !/^-/.test(last.words.at(-1)!) && endsAsking(last.words.at(-1)!);
  const from = steps.slice(0, -1).findLastIndex(({ next }) => next === ';' || next === '\n' || next === '||') + 1; // its own list
  const list = steps.slice(from);
  if (!list.every((step) => kindOfStep(step) === 'read')) return false;
  return ASKS.test(name(last.words[0]!)) || QUIET.test(command.slice(-200));
}

// Flags that narrow what a check runs over, each with its value; and those that say how it runs or prints, which change
// nothing of what it is about. Any other flag is taken to matter, so two commands that differ in one are two.
const NARROWING = /^(?:-t|-k|-run|--grep|--testNamePattern|--test-name-pattern|--filter|--project|--package|-p|--test|--gates?|--lane)$/;
const HOW = /^(?:-q|-s|-v|-vv|-x|-n|-j|-w|--(?:quiet|silent|verbose|pretty|colou?r|no-colou?r|reporters?|maxWorkers|workers|jobs|numprocesses|testTimeout|timeout|bail|coverage|noEmit|fix|run|watch|no-watch|ci|passWithNoTests|no-install|yes|if-present|nocapture|no-file-parallelism|runInBand|tb|format|output-logs|no-daemon|stacktrace))$/;
const HOW_VALUE = /^(?:-n|-j|--(?:reporters?|maxWorkers|workers|jobs|numprocesses|testTimeout|timeout|format|output-logs))$/;
const ASKS_ITSELF = /^(?:--version|-V|--help|-h|--list|--dry-run|--listTests)$/;
const BESIDE = new Set(['cd', 'pushd', 'popd', 'echo', 'printf', 'sleep', 'true', 'mkdir', 'export', 'source', '.', 'set', 'unset', 'wait', 'exit']);
const MANY = new Set(['turbo', 'make', 'just', 'gradle', 'gradlew', 'mvn', 'bazel']); // each word after them is a thing to do
const WHOLE = /^(?:\.\/?|\.\/\.\.\.)$/;

/** What a step of a command line is about, in words that do not depend on how it is run. */
export interface Subject {
  kind: CommandKind;
  where: string | null; // the folder the command line moved to first
  what: string; // the program, with its script where it runs one
  over: readonly string[]; // what it was given: files, targets
  narrowed: readonly string[]; // the flags that narrow it, with their values
  apart: readonly string[]; // its other flags
  step: Step;
  at: number; // which step of its command line
}

function subjectOf(step: Step, at: number, where: string | null): Subject | null {
  const kind = kindOfStep(step);
  if (kind === 'read' || step.piped || BESIDE.has(name(step.words[0]!)) || step.words.some((word) => ASKS_ITSELF.test(word))) return null;
  let words = SHELLS.has(name(step.words[0]!)) && step.words.length > 1 ? step.words.slice(1) : step.words;
  if (kind !== 'check') return { kind, where, what: name(words[0]!), over: words.slice(1), narrowed: [], apart: [], step, at };
  if (/^(?:npx|pnpx|bunx|uvx)$/.test(name(words[0]!))) words = words.slice(words.findIndex((word, i) => i > 0 && !word.startsWith('-')));
  else if (words.length > 2 && (words[1] === 'exec' || (words[1] === 'run' && /^(?:uv|poetry)$/.test(words[0]!)))) words = words.slice(2);
  else if (words.length > 2 && words[1] === '-m') words = words.slice(2);
  const program = name(words[0]!);
  const over: string[] = [];
  const narrowed: string[] = [];
  const apart: string[] = [];
  for (let i = 1; i < words.length; i += 1) {
    const word = words[i]!;
    if (!word.startsWith('-')) {
      if (word !== 'run' && word !== 'exec' && !WHOLE.test(word)) over.push(word);
      continue;
    }
    const [flag, value] = [word.split('=', 1)[0]!, word.includes('=')];
    if (word === '--') continue;
    if (HOW.test(flag)) {
      if (!value && (HOW_VALUE.test(flag) || /^(?:true|false)$/.test(words[i + 1] ?? ''))) i += 1;
    } else if (NARROWING.test(flag) && !(program === 'tsc' && /^(?:-p|--project)$/.test(flag))) { // a compiler's project is which one, not a part of it
      narrowed.push(value ? word : `${flag}=${words[i + 1] ?? ''}`);
      if (!value) i += 1;
    } else apart.push(word);
  }
  const script = RUNNERS.has(program) && !MANY.has(program) ? over.shift() : undefined;
  return { kind, where, what: script === undefined ? program : `${program} ${script}`, over, narrowed, apart, step, at };
}

const subjectsMemo = new Map<string, readonly Subject[]>();
/** What a command line's steps are about, in order: those that check, change or run something. */
export function subjectsOf(command: string): readonly Subject[] {
  let known = subjectsMemo.get(command);
  if (known === undefined) {
    let where: string | null = null;
    known = stepsOf(command).flatMap((step, at) => {
      if (name(step.words[0]!) === 'cd') where = step.words[1] ?? null;
      return subjectOf(step, at, where) ?? [];
    });
    if (subjectsMemo.size > 2000) subjectsMemo.clear();
    subjectsMemo.set(command, known);
  }
  return known;
}
export const isTestRun = ({ what }: Subject): boolean => /\b(?:tests?|vitest|jest|pytest|mocha|rspec|playwright|e2e|unit|spec)\b/.test(what);
export const isPush = ({ step }: Subject): boolean => name(step.words[0]!) === 'git' && gitWords(step.words)[0] === 'push';

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((word) => b.includes(word)) && b.every((word) => a.includes(word));
/** Whether a later step's success answers an earlier one's failure: the same step, or a check over all that one was over. */
export function covers(later: Subject, earlier: Subject): boolean {
  if (later.kind !== earlier.kind || later.where !== earlier.where || later.what !== earlier.what) return false;
  if (later.kind !== 'check') return later.over.length === earlier.over.length && later.over.every((word, i) => word === earlier.over[i]);
  if (!same(later.apart, earlier.apart) || (later.narrowed.length > 0 && !same(later.narrowed, earlier.narrowed))) return false;
  if (later.over.length === 0) return earlier.over.length === 0 || !MANY.has(later.what);
  return earlier.over.length > 0 && earlier.over.every((word) => later.over.includes(word));
}

/** The steps of a command line that ended with 0 that are known to have gone through, by their place in it: a pipe, a `;` and a `||` hide one. */
export function provenSteps(command: string): ReadonlySet<number> {
  const steps = stepsOf(command);
  const pipefail = /\bpipefail\b/.test(command);
  const stops = steps.some((step) => name(step.words[0]!) === 'set' && /^-[a-z]*e/.test(step.words[1] ?? ''));
  const proven = new Set<number>();
  let through = true; // the list the step is in is known to have gone through
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i]!;
    const next = i === steps.length - 1 ? null : step.next;
    if (next === ';' || next === '\n') through = stops;
    else if (next === '&') through = false;
    else if (next === '||') through = /^(?:exit|return|die)$/.test(name(steps[i + 1]!.words[0]!)); // what follows it was reached
    if (through && (pipefail || (next !== '|' && next !== '|&')) && steps[i - 1]?.next !== '||') proven.add(i);
  }
  return proven;
}

/** Whether a command line's exit code tells of every step it is there for: of its checks, else of its changes. */
export function exitIsItsOwn(command: string): boolean {
  const subjects = subjectsOf(command);
  const kind = (['check', 'change', 'other'] as const).find((one) => subjects.some((subject) => subject.kind === one));
  const proven = provenSteps(command);
  return subjects.every((subject) => subject.kind !== kind || proven.has(subject.at));
}
/** Whether it prints a step's exit code (`echo "exit $?"`). */
export const printsExit = (command: string): boolean => /\$\?|PIPESTATUS|pipestatus/.test(command);
