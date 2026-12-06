// The guarded-entry rule (P5 O10 M10, the architect's ruling on acceptance 14; O3 §11's spine rule is the same: nothing
// resident that idle doesn't need). A guarded entry is a built file a long-lived process runs from under `out/`
// (mawsd.js, the engine host's and the pty host's bundles, O3's hosts as they come), which outlives the app binary that
// started it and runs where only Node is installed. Read in the build's own CommonJS output, every module its graph
// loads is one of:
//   - at start (a `require` the module's evaluation runs): a Node builtin or one of the entry's allowed externals, or a
//     chunk the same build emitted under `out/`, named by a relative path;
//   - deferred (a dynamic `import()`, which the build writes as `Promise.resolve().then(() => require(...))`, or one left
//     as `import(...)`): only a chunk the same build emitted under `out/`, by a relative path, and only where the entry
//     admits deferred loads at all; or a Node builtin, which loads nothing from the app (a bundled package's own, such
//     as the MCP SDK's unreachable `import("node:crypto")` for Node before 18, the E10 ruling's). A bare specifier,
//     deferred, would resolve into node_modules when it runs, which a packaged app or a Linux pack need not carry; a
//     path that leaves `out/` names no file of this build.
// Every chunk the graph names, deferred ones included, is read under the same rule. A load whose specifier is not a
// string literal can't be judged, and is refused. The files are read as tokens, so a call's text inside a string, a
// template or a comment (a bundled ajv's code generator writes `require("ajv/dist/runtime/equal")` into one) is no
// load, and the build's whitespace, minified or not, is no matter.
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';
import { tokenizer, type Token } from 'acorn';

export type GuardedEntry = {
  /** The built entry, a file under `root`. */
  entry: string;
  /** The build's output directory (`out/`): every chunk the graph loads is a file under it. */
  root: string;
  /** Bare specifiers the entry may load at start besides Node's builtins (zod, the MCP SDK, node-pty, ...). */
  externals?(name: string): boolean;
  /** Whether a deferred load (of a chunk beside it) is admitted at all; the engine host's E10 rule admits none. */
  deferred: boolean;
};

export type Load = { file: string; specifier: string; deferred: boolean };

// Every call of `import` or `require`: judged only when its argument is one string literal and nothing else, so a
// concatenation, a template literal or a variable is computed, never read as no load at all. An empty call loads
// nothing. The build's deferred form is a `require` the arrow of `Promise.resolve().then(() => …)` returns.
const DEFERRED_ARROW = ['Promise', '.', 'resolve', '(', ')', '.', 'then', '(', '(', ')', '=>'];
// acorn's tokens carry their value, which its declarations leave out
const valueOf = (token: Token): unknown => (token as Token & { value?: unknown }).value;
const word = (token: Token | undefined): string | undefined => (token === undefined ? undefined : token.type.label === 'name' ? String(valueOf(token)) : token.type.label);
const byFile = new Map<string, { text: string; found: { loads: Load[]; computed: number } }>(); // a file's loads, read once

/** The loads `text` (a built file at `file`) makes, each marked deferred or at start; and its computed ones. */
export function loadsOf(file: string, text: string): { loads: Load[]; computed: number } {
  const known = byFile.get(file);
  if (known?.text === text) return known.found;
  const tokens = [...tokenizer(text, { ecmaVersion: 'latest', allowHashBang: true })];
  const loads: Load[] = [];
  let computed = 0;
  tokens.forEach((token, i) => {
    const call = token.type.label === 'import' ? 'import' : word(token) === 'require' ? 'require' : null;
    if (call === null || word(tokens[i + 1]) !== '(' || word(tokens[i + 2]) === ')') return;
    const literal = tokens[i + 2]!;
    if (literal.type.label !== 'string' || word(tokens[i + 3]) !== ')') return void computed++;
    const deferred = call === 'import' || DEFERRED_ARROW.every((expected, k) => word(tokens[i - DEFERRED_ARROW.length + k]) === expected);
    loads.push({ file, specifier: String(valueOf(literal)), deferred });
  });
  const found = { loads, computed };
  byFile.set(file, { text, found });
  return found;
}

/** What breaks the rule in `guarded`'s graph, one line each; empty when it holds. */
export function guardedEntryProblems(guarded: GuardedEntry, read: (file: string) => string | null = readBuilt): string[] {
  const root = resolve(guarded.root);
  const inside = (file: string) => file.startsWith(root + sep);
  const problems: string[] = [];
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = read(file);
    const name = relative(root, file);
    if (text === null) return void problems.push(`${name}: not a file this build emitted`);
    const { loads, computed } = loadsOf(file, text);
    if (computed > 0) problems.push(`${name}: ${computed} load(s) of a computed specifier, which can't be judged`);
    for (const load of loads) {
      const what = `${name}: ${load.deferred ? 'a deferred load' : 'a load'} of ${load.specifier}`;
      if (!load.specifier.startsWith('.')) {
        if (isBuiltin(load.specifier)) continue;
        if (load.deferred) problems.push(`${what}: deferred, only a chunk beside the entry, by a relative path, or a Node builtin`);
        else if (!(guarded.externals?.(load.specifier) ?? false)) problems.push(`${what}: neither a Node builtin nor an allowed external`);
        continue;
      }
      if (load.deferred && !guarded.deferred) {
        problems.push(`${what}: this entry admits no deferred load`);
        continue;
      }
      const target = resolve(dirname(file), load.specifier);
      if (!inside(target)) {
        problems.push(`${what}: outside ${relative(process.cwd(), root) || root}`);
        continue;
      }
      visit(target);
    }
  };
  visit(resolve(guarded.entry));
  return problems;
}

/** The files the entry loads at start (its run path): the entry and every chunk a load at start names, transitively. */
export function runPathOf(entry: string, read: (file: string) => string | null = readBuilt): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    const text = read(file);
    if (text === null) return;
    files.set(file, text);
    for (const load of loadsOf(file, text).loads) if (!load.deferred && load.specifier.startsWith('.')) visit(resolve(dirname(file), load.specifier));
  };
  visit(resolve(entry));
  return files;
}

function isBuiltin(name: string): boolean {
  return name.startsWith('node:') || builtinModules.includes(name);
}

function readBuilt(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}
