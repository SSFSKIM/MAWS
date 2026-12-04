// Our implementation of Streamdown's `CodeHighlighterPlugin` over shiki (residue *Code highlighting*). It replaces
// @streamdown/code 1.1.1, whose token cache keys on the language, themes, length and first and last hundred
// characters, so two equal-length blocks differing only in the middle showed one another's tokens. Here the key is
// the full (language, light theme, dark theme, code) tuple. Main thread, shiki's JavaScript regex engine, one
// highlighter per language with its grammar loaded on first use; `null` first, then the callback.
//
// perf-under-load M5a (board 951): a streamed block is tokenized once per line, not once per delta per line. While a
// fence streams, Streamdown asks for its whole code on every delta; the plugin interface carries no fence identity and
// no "finished" flag. So the plugin keeps what it tokenized: for each recent request, its complete lines (as shiki splits
// them), their tokens, and shiki's grammar state where a tokenizing run ended. A new request reuses every leading line
// of a kept request that it still contains identically (text and line break), and tokenizes from the first line that
// differs, from the grammar state before it. So the answer always equals shiki's answer for the whole block.
//
// Live and finished blocks are told apart by how they are asked. A request that extends a kept one (starts with its
// whole code) is a live stream, and holds one of `LIVE_KEPT` slots. Any other request is kept as a candidate in a short
// ring, so a finished block from history never takes a live stream's slot. A live stream's request that shrinks to a
// prefix of its code is its fence closing (Streamdown drops the closing line); it is answered from the kept lines, the
// stream is dropped, and only the final answer stays cached. A live stream past the `LIVE_KEPT`th drops the least
// recently extended one, which then tokenizes its next delta whole once and is kept again. One character budget bounds
// the cached answers and the kept requests together; a stream keeps one cache entry, its latest answer.
import { bundledLanguages, bundledLanguagesInfo, createHighlighter, type BundledLanguage, type GrammarState, type HighlighterGeneric, type ThemedToken } from 'shiki';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { CodeHighlighterPlugin, ThemeInput } from 'streamdown';
import { count, timed } from '@shared/perf/counters'; // perf-under-load M0

export type HighlightResult = NonNullable<ReturnType<CodeHighlighterPlugin['highlight']>>; // not exported by streamdown
type ShikiThemes = Parameters<typeof createHighlighter>[0]['themes'];

/** The bound, in characters, on the cached answers and the kept requests together. */
export const CACHE_CHARACTERS = 1_000_000;
/** How many live streams keep their lines; past it, the least recently extended goes first. */
export const LIVE_KEPT = 8;
/** How many other recent requests are kept, so a live fence's first request can be extended by its second. */
const CANDIDATES_KEPT = 4;
const PLAIN = 'text';
// Plain text has no grammar state: every line tokenizes alone. This marks "no state needed" in a kept plain request.
const NO_GRAMMAR = {} as GrammarState;

const engine = createJavaScriptRegexEngine({ forgiving: true });
const aliases = new Map(bundledLanguagesInfo.flatMap((info) => (info.aliases ?? []).map((alias) => [alias, info.id] as const)));
const languages = new Set(Object.keys(bundledLanguages));

const themeName = (theme: ThemeInput) => (typeof theme === 'string' ? theme : (theme.name ?? 'custom'));
const canonical = (language: string) => {
  const name = language.trim().toLowerCase();
  return aliases.get(name) ?? name;
};

type Highlighter = HighlighterGeneric<BundledLanguage, string>;
type Look = Pick<HighlightResult, 'fg' | 'bg' | 'rootStyle'>;

// A request the plugin keeps. Its complete lines are every line of `code` but the last; line `i` is `code.slice(start of
// line i, ends[i])`, and the next line starts at `nexts[i]` (past a "\n" or "\r\n", as shiki splits lines).
interface Kept {
  family: string; // language and themes
  code: string;
  ends: number[];
  nexts: number[];
  tokens: ThemedToken[][]; // each complete line's tokens
  states: (GrammarState | undefined)[]; // the grammar state after each complete line, where a run ended there
  look: Look; // the block's colours, the same for every line
  answered: string; // the cache key of its latest answer
}

// Where each line of `code` ends and where the next starts, splitting as shiki does (on "\n" or "\r\n").
function lineBreaks(code: string): { ends: number[]; nexts: number[] } {
  const ends: number[] = [];
  const nexts: number[] = [];
  for (let at = code.indexOf('\n'); at !== -1; at = code.indexOf('\n', at + 1)) {
    ends.push(code[at - 1] === '\r' ? at - 1 : at);
    nexts.push(at + 1);
  }
  return { ends, nexts };
}

function commonPrefix(a: string, b: string): number {
  if (a.startsWith(b)) return b.length;
  const most = Math.min(a.length, b.length);
  let at = 0;
  while (at < most && a.charCodeAt(at) === b.charCodeAt(at)) at += 1;
  return at;
}

// How many leading lines of `kept` are lines of `code` too, unchanged: the line and its line break are in their common
// prefix, or `code` ends exactly where the line's text does (its last line, the same text from the same state).
function reusable(kept: Kept, code: string): number {
  const prefix = commonPrefix(code, kept.code);
  let lines = 0;
  while (lines < kept.ends.length) {
    if (kept.nexts[lines] <= prefix) lines += 1;
    else {
      if (kept.ends[lines] <= prefix && code.length === kept.ends[lines]) lines += 1;
      break;
    }
  }
  return lines;
}

/** The plugin, with a reading of what it holds for tests (perf-under-load M5a). Streamdown sees the plugin alone. */
export type TranscriptCodePlugin = CodeHighlighterPlugin & { cached(): { characters: number; entries: number; streams: number; candidates: number } };

export function createTranscriptCodePlugin({ themes }: { themes: [ThemeInput, ThemeInput] }): TranscriptCodePlugin {
  const highlighters = new Map<string, Promise<Highlighter>>(); // per language (and theme pair)
  const tokens = new Map<string, { result: HighlightResult; size: number }>(); // insertion-ordered: oldest first
  let answers = 0; // characters of code the cached answers hold
  const waiting = new Map<string, Set<(result: HighlightResult) => void>>();
  const live = new Set<Kept>(); // least recently extended first
  const candidates = new Set<Kept>(); // oldest first

  const highlighterFor = (language: string, pair: [ThemeInput, ThemeInput]) => {
    const key = `${language}\u0000${themeName(pair[0])}\u0000${themeName(pair[1])}`;
    let highlighter = highlighters.get(key);
    if (!highlighter) {
      highlighter = createHighlighter({ themes: pair as ShikiThemes, langs: language === PLAIN ? [] : [language], engine }) as Promise<Highlighter>;
      highlighters.set(key, highlighter);
    }
    return highlighter;
  };

  const kept = () => {
    let held = 0;
    for (const one of live) held += one.code.length;
    for (const one of candidates) held += one.code.length;
    return held;
  };
  const forget = (key: string) => {
    const held = tokens.get(key);
    if (!held) return;
    tokens.delete(key);
    answers -= held.size;
  };
  // A live stream's answers are its passing prefixes: they go with it. A candidate's answer may be a finished block's.
  const dropLive = (stream: Kept) => {
    live.delete(stream);
    forget(stream.answered);
  };
  // Back under the budget: the oldest candidates first, then the oldest answers, then the least recent live streams.
  const trim = () => {
    while (answers + kept() > CACHE_CHARACTERS) {
      if (candidates.size > 0) candidates.delete(candidates.values().next().value!);
      else if (tokens.size > 0) forget(tokens.keys().next().value!);
      else if (live.size > 0) dropLive(live.values().next().value!);
      else break;
    }
  };
  const remember = (key: string, result: HighlightResult, size: number) => {
    forget(key);
    if (size > CACHE_CHARACTERS) return; // answered, not cached
    tokens.set(key, { result, size });
    answers += size;
    trim();
  };
  const keepLive = (stream: Kept) => {
    live.delete(stream);
    if (stream.code.length > CACHE_CHARACTERS) return void forget(stream.answered); // too long to keep
    live.add(stream);
    if (live.size > LIVE_KEPT) dropLive(live.values().next().value!);
    trim();
  };
  const keepCandidate = (one: Kept) => {
    if (one.code.length > CACHE_CHARACTERS) return; // too long to keep
    candidates.add(one);
    if (candidates.size > CANDIDATES_KEPT) candidates.delete(candidates.values().next().value!);
    trim();
  };
  // A live stream whose code `code` is a shorter prefix of: its fence closed.
  const closing = (family: string, code: string) => {
    for (const stream of live) if (stream.family === family && stream.code.length > code.length && stream.code.startsWith(code)) return stream;
    return null;
  };

  // Tokenizes `code`, reusing the first `lines` lines of `base`: the lines from the first one that differs (or from the
  // nearest earlier line whose grammar state is kept), then the open line. When every line of `code` is a kept line
  // (`lines > complete`, as when a fence closes), nothing is tokenized, however far back the last kept state is. Offsets
  // are the whole block's.
  const tokenize = (highlighter: Highlighter, code: string, lang: string, light: string, dark: string, family: string, base: Kept | null, lines: number, key: string): { result: HighlightResult; kept: Kept } => {
    const { ends, nexts } = lineBreaks(code);
    const complete = ends.length; // every line of `code` but the last
    const options = { lang: lang as BundledLanguage, themes: { light, dark } };
    const run = (text: string, state: GrammarState | undefined, offset: number) => {
      const result = highlighter.codeToTokens(text, { ...options, grammarState: state === NO_GRAMMAR ? undefined : state });
      count('highlight.lines', result.tokens.length);
      shift(result.tokens, offset);
      return { tokens: result.tokens as ThemedToken[][], state: lang === PLAIN ? NO_GRAMMAR : result.grammarState, look: { fg: result.fg, bg: result.bg, rootStyle: result.rootStyle } };
    };
    const allKept = base !== null && lines > complete;
    let from = base === null ? 0 : Math.min(lines, complete);
    if (!allKept) while (from > 0 && base!.states[from - 1] === undefined) from -= 1;
    let state = from > 0 ? base!.states[from - 1] : undefined;
    const kept = { tokens: base?.tokens.slice(0, from) ?? [], states: base?.states.slice(0, from) ?? [] };
    let look = base?.look;
    if (complete > from) {
      const start = from > 0 ? nexts[from - 1] : 0;
      const done = run(code.slice(start, ends[complete - 1]), state, start);
      // appended one by one: spreading a per-line array into a call passes V8's argument limit on a long block
      for (const line of done.tokens) kept.tokens.push(line);
      for (let i = from; i < complete - 1; i += 1) kept.states.push(undefined);
      kept.states.push(done.state);
      state = done.state;
      look = done.look;
    }
    let open: ThemedToken[];
    if (allKept) open = base!.tokens[complete]; // its last line is a kept line, unchanged
    else {
      const start = complete > 0 ? nexts[complete - 1] : 0;
      const last = run(code.slice(start), state, start);
      open = last.tokens[0];
      look = last.look;
    }
    const result: HighlightResult = { tokens: [...kept.tokens, open], ...look };
    return { result, kept: { family, code, ends, nexts, tokens: kept.tokens, states: kept.states, look: look!, answered: key } };
  };

  // The answer to `code`, from what is kept where it can be, and what is kept after it.
  const answer = (highlighter: Highlighter, code: string, lang: string, light: string, dark: string, key: string): HighlightResult => {
    const family = JSON.stringify([lang, light, dark]);
    // a live stream's next delta, else a recent request's second (a fence starting to stream): the longest it extends
    const longest = (from: Iterable<Kept>) => {
      let found: Kept | null = null;
      for (const one of from) if (one.family === family && code.startsWith(one.code) && (found === null || one.code.length > found.code.length)) found = one;
      return found;
    };
    const extended = longest(live) ?? longest(candidates);
    if (extended !== null) {
      const { result, kept: next } = tokenize(highlighter, code, lang, light, dark, family, extended, extended.ends.length, key);
      forget(extended.answered); // a prefix the stream has passed
      candidates.delete(extended);
      live.delete(extended);
      keepLive(Object.assign(extended, next));
      return result;
    }
    const closed = closing(family, code);
    if (closed !== null) {
      const { result } = tokenize(highlighter, code, lang, light, dark, family, closed, reusable(closed, code), key);
      dropLive(closed);
      return result;
    }
    // anything else (a finished block, an edit, another fence): from the kept request it shares the most lines with
    let base: Kept | null = null;
    let lines = 0;
    for (const one of [...live, ...candidates]) {
      if (one.family !== family) continue;
      const shared = reusable(one, code);
      if (shared > lines) [base, lines] = [one, shared];
    }
    const { result, kept: next } = tokenize(highlighter, code, lang, light, dark, family, base, lines, key);
    keepCandidate(next);
    return result;
  };

  return {
    cached: () => ({ characters: answers + kept(), entries: tokens.size, streams: live.size, candidates: candidates.size }),
    name: 'shiki',
    type: 'code-highlighter',
    getThemes: () => themes,
    getSupportedLanguages: () => [...languages] as BundledLanguage[],
    supportsLanguage: (language) => languages.has(canonical(language)),
    highlight({ code, language, themes: pair }, callback) {
      const light = themeName(pair[0]);
      const dark = themeName(pair[1]);
      const lang = languages.has(canonical(language)) ? canonical(language) : PLAIN;
      const key = JSON.stringify([lang, light, dark, code]);
      const cached = tokens.get(key);
      if (cached) {
        // a fence that closed onto an answer already cached: its stream is done all the same
        const closed = closing(JSON.stringify([lang, light, dark]), code);
        if (closed !== null) dropLive(closed);
        return cached.result;
      }

      const pending = waiting.get(key);
      if (pending) {
        if (callback) pending.add(callback);
        return null;
      }
      const callbacks = new Set<(result: HighlightResult) => void>(callback ? [callback] : []);
      waiting.set(key, callbacks);
      highlighterFor(lang, pair)
        .then((highlighter) => {
          // perf-under-load M0 (board 951): every request's tokenizing, whole or from what is kept
          const highlighted = timed('highlight', () => answer(highlighter, code, lang, light, dark, key));
          remember(key, highlighted, code.length);
          for (const notify of callbacks) notify(highlighted);
        })
        .catch((error: unknown) => console.error('[transcript] code highlighting failed', error))
        .finally(() => waiting.delete(key));
      return null;
    },
  };
}

// Moves each token's offset by `by`, so a line tokenized apart carries its offset in the whole block. The tokens are
// this call's own, never handed out yet.
function shift(lines: { offset: number }[][], by: number): void {
  if (by === 0) return;
  for (const line of lines) for (const token of line) token.offset += by;
}
