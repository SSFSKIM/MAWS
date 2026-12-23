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
const REDIRECT = /^\d*(?:>>?|<|>&|<<<?)-?/;

export interface Step { words: string[]; piped: boolean /* its input is the step before it */; next: string | null /* the separator after it */ }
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
  const flush = (next: string | null) => {
    let at = 0;
    while (at < words.length && (ASSIGNMENT.test(words[at]!) || PREFIXES.has(words[at]!) || (at > 0 && /^(?:-\S+|\d+[smh]?)$/.test(words[at]!)))) at += 1;
    if (at < words.length) steps.push({ words: words.slice(at), piped, next });
    words = [];
    piped = next === '|' || next === '|&';
    skip = false;
  };
  for (const { text, bare } of tokens(body.slice(0, MAX_READ))) {
    if (bare && SEPARATORS.has(text)) flush(text);
    else if (skip) skip = false;
    else if (bare && REDIRECT.test(text)) skip = REDIRECT.exec(text)![0].length === text.length; // the file is the next word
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

// The step's own words: a runner's script (`npm run typecheck` is `typecheck`), else the program
function scriptOf(words: readonly string[]): string {
  const program = name(words[0]!);
  if (!RUNNERS.has(program)) return program;
  const rest = words.slice(1).filter((word) => !word.startsWith('-') && word !== 'run' && word !== 'exec' && word !== '-m');
  return rest[0] === undefined ? program : name(rest[0]).replace(/\.(?:sh|ts|js|mjs|cjs|py)$/, '');
}
function kindOfStep({ words }: Step): CommandKind {
  const program = name(words[0]!);
  if (READERS.has(program)) return 'read';
  if (program === 'sed') return words.some((word) => /^-[a-zA-Z]*i/.test(word)) ? 'change' : 'read';
  const verb = words.slice(1).find((word) => !word.startsWith('-'));
  if (program === 'git') return verb !== undefined && GIT_READS.has(verb) ? 'read' : verb === undefined ? 'other' : 'change';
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

// Flags that narrow what a check runs over keep their value; every other flag of a check says how, not what
const NARROWING = /^(?:-t|-k|-run|--run|--grep|--testNamePattern|--test-name-pattern|--filter|--project|--package|-p|--test|--gates?|--lane)$/;
const ASKS_ITSELF = /^(?:--version|-V|--help|-h|--list|--dry-run|--listTests)$/;
const BESIDE = new Set(['cd', 'pushd', 'popd', 'echo', 'printf', 'sleep', 'true', 'mkdir', 'export', 'source', '.', 'set', 'unset', 'wait']);
export interface Subject { kind: CommandKind; where: string | null /* the folder the command line moved to first */; words: readonly string[] }

// The step a command line is there for: what it checks, else changes, else runs, else reads
function mainStep(steps: readonly Step[]): Step | undefined {
  const order: CommandKind[] = ['check', 'change', 'other', 'read'];
  return steps.filter((step) => !step.piped && !BESIDE.has(name(step.words[0]!))).toSorted((a, b) => order.indexOf(kindOfStep(a)) - order.indexOf(kindOfStep(b)))[0];
}

/** What a command is about, in words that do not depend on how it is run; null where it only asks a program about itself. */
export function subjectOf(command: string): Subject | null {
  const steps = stepsOf(command);
  const step = mainStep(steps);
  if (step === undefined || step.words.some((word) => ASKS_ITSELF.test(word))) return null;
  const kind = kindOfStep(step);
  const where = steps.slice(0, steps.indexOf(step)).findLast((before) => name(before.words[0]!) === 'cd')?.words[1] ?? null;
  const all = SHELLS.has(name(step.words[0]!)) && step.words.length > 1 ? step.words.slice(1) : step.words;
  if (kind !== 'check') return { kind, where, words: [name(all[0]!), ...all.slice(1)] };
  const words: string[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const word = all[i]!;
    if (NARROWING.test(word)) {
      words.push(`${word} ${all[i + 1] ?? ''}`);
      i += 1;
    } else if (!word.startsWith('-') && !(i > 0 && (word === 'run' || word === 'exec'))) words.push(i === 0 ? name(word) : word);
    else if (word.includes('=') && NARROWING.test(word.slice(0, word.indexOf('=')))) words.push(word);
  }
  return { kind, where, words };
}

/** Whether a later command's success answers an earlier one's failure: the same command, or a check that covers it. */
export function covers(later: Subject, earlier: Subject): boolean {
  if (later.kind !== earlier.kind || later.where !== earlier.where) return false;
  if (later.words.length === earlier.words.length && later.words.every((word, i) => word === earlier.words[i])) return true;
  return later.kind === 'check' && later.words.length < earlier.words.length && later.words[0] === earlier.words[0]
    && scriptOf(later.words) === scriptOf(earlier.words) && later.words.every((word) => earlier.words.includes(word));
}

/** Whether a command line's exit code is that of the step it is there for: nothing but `&&` stands after it. */
export function exitIsItsOwn(command: string): boolean {
  const steps = stepsOf(command);
  const step = mainStep(steps);
  if (step === undefined) return true;
  const piped = /\bpipefail\b/.test(command);
  const stops = steps.some((other) => name(other.words[0]!) === 'set' && /^-[a-z]*e/.test(other.words[1] ?? ''));
  return steps.slice(steps.indexOf(step)).every(({ next }, i, after) => i === after.length - 1 || next === '&&' || (piped && next === '|') || (stops && (next === ';' || next === '\n')));
}
/** Whether it prints a step's exit code (`echo "exit $?"`). */
export const printsExit = (command: string): boolean => /\$\?|PIPESTATUS|pipestatus/.test(command);
