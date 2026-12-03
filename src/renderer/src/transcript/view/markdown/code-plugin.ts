// Our implementation of Streamdown's `CodeHighlighterPlugin` over shiki (residue *Code highlighting*). It replaces
// @streamdown/code 1.1.1, whose token cache keys on the language, themes, length and first and last hundred
// characters, so two equal-length blocks differing only in the middle showed one another's tokens. Here the key is
// the full (language, light theme, dark theme, code) tuple. Main thread, shiki's JavaScript regex engine, one
// highlighter per language with its grammar loaded on first use; `null` first, then the callback.
//
// perf-under-load M5a (board 951): a streamed block is tokenized once per line, not once per delta per line. While a
// fence streams, Streamdown asks for its whole code on every delta. The plugin keeps, per open stream, the tokens of the
// lines already complete and shiki's grammar state after the last of them; a request whose code extends a kept stream
// (same language and themes, the kept lines its prefix) tokenizes only what follows them: the lines the delta completed,
// then the open line. When the closing fence arrives, Streamdown asks for the code back to a line boundary, which the
// kept lines answer whole; the stream is then dropped, its tokens cached. The tokens equal the whole block's, colours
// and offsets included (code-plugin.test.ts). The cache is bounded by characters, and a stream keeps one entry, its
// latest answer, so one long block cannot fill the cache with its own prefixes.
import { bundledLanguages, bundledLanguagesInfo, createHighlighter, type BundledLanguage, type GrammarState, type HighlighterGeneric, type ThemedToken } from 'shiki';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { CodeHighlighterPlugin, ThemeInput } from 'streamdown';
import { count, timed } from '@shared/perf/counters'; // perf-under-load M0

export type HighlightResult = NonNullable<ReturnType<CodeHighlighterPlugin['highlight']>>; // not exported by streamdown
type ShikiThemes = Parameters<typeof createHighlighter>[0]['themes'];

/** The cache's bound, in characters of code held. A block longer than this is answered and not kept. */
export const CACHE_CHARACTERS = 1_000_000;
/** How many open streams keep their lines; the least recently extended goes first. */
const STREAMS_KEPT = 8;
const PLAIN = 'text';

const engine = createJavaScriptRegexEngine({ forgiving: true });
const aliases = new Map(bundledLanguagesInfo.flatMap((info) => (info.aliases ?? []).map((alias) => [alias, info.id] as const)));
const languages = new Set(Object.keys(bundledLanguages));

const themeName = (theme: ThemeInput) => (typeof theme === 'string' ? theme : (theme.name ?? 'custom'));
const canonical = (language: string) => {
  const name = language.trim().toLowerCase();
  return aliases.get(name) ?? name;
};

type Highlighter = HighlighterGeneric<BundledLanguage, string>;

// One open stream: the code of its complete lines (through the last newline), their tokens, the grammar state after the
// last of them (undefined for plain text, which has none), and the cache key of its latest answer.
interface Stream {
  family: string; // language and themes
  done: string;
  lines: ThemedToken[][];
  state: GrammarState | undefined;
  look: Pick<HighlightResult, 'fg' | 'bg' | 'rootStyle'>; // the block's colours, the same for every line
  answered: string | null;
}

/** The plugin, with a reading of what it holds for tests (perf-under-load M5a). Streamdown sees the plugin alone. */
export type TranscriptCodePlugin = CodeHighlighterPlugin & { cached(): { characters: number; entries: number; streams: number } };

export function createTranscriptCodePlugin({ themes }: { themes: [ThemeInput, ThemeInput] }): TranscriptCodePlugin {
  const highlighters = new Map<string, Promise<Highlighter>>(); // per language (and theme pair)
  const tokens = new Map<string, { result: HighlightResult; size: number }>(); // insertion-ordered; oldest evicted past CACHE_CHARACTERS
  let characters = 0;
  const waiting = new Map<string, Set<(result: HighlightResult) => void>>();
  const streams = new Map<Stream, true>(); // least recently extended first

  const highlighterFor = (language: string, pair: [ThemeInput, ThemeInput]) => {
    const key = `${language}\u0000${themeName(pair[0])}\u0000${themeName(pair[1])}`;
    let highlighter = highlighters.get(key);
    if (!highlighter) {
      highlighter = createHighlighter({ themes: pair as ShikiThemes, langs: language === PLAIN ? [] : [language], engine }) as Promise<Highlighter>;
      highlighters.set(key, highlighter);
    }
    return highlighter;
  };

  const forget = (key: string) => {
    const held = tokens.get(key);
    if (!held) return;
    tokens.delete(key);
    characters -= held.size;
  };
  const remember = (key: string, result: HighlightResult, size: number) => {
    if (size > CACHE_CHARACTERS) return;
    forget(key);
    tokens.set(key, { result, size });
    characters += size;
    while (characters > CACHE_CHARACTERS) forget(tokens.keys().next().value!);
  };

  // The open stream `code` extends (its complete lines a prefix of `code`), the longest such; or the one whose complete
  // lines `code` is, but for trailing newlines: the fence closed, and Streamdown dropped the closing line.
  const streamOf = (family: string, code: string): { stream: Stream; closed: boolean } | null => {
    let found: Stream | null = null;
    for (const stream of streams.keys()) {
      if (stream.family !== family) continue;
      if (code.startsWith(stream.done)) {
        if (found === null || stream.done.length > found.done.length) found = stream;
      } else if (code.length > 0 && stream.done.startsWith(code) && /^[\r\n]+$/.test(stream.done.slice(code.length))) return { stream, closed: true };
    }
    return found && { stream: found, closed: false };
  };

  // Tokenizes `code` on from `stream` (or from the start), as whole lines: the lines it completes, then its open line,
  // each from the grammar state the line before left. Offsets are the whole block's.
  const tokenize = (highlighter: Highlighter, code: string, lang: string, light: string, dark: string, family: string, stream: Stream | null) => {
    const from = stream?.done.length ?? 0;
    const tail = code.slice(from);
    const end = tail.lastIndexOf('\n');
    const options = { lang: lang as BundledLanguage, themes: { light, dark } };
    const run = (text: string, state: GrammarState | undefined) => {
      const result = highlighter.codeToTokens(text, { ...options, grammarState: state });
      count('highlight.lines', result.tokens.length);
      return result;
    };
    let lines = stream?.lines ?? [];
    let state = stream?.state;
    let done = stream?.done ?? '';
    if (end !== -1) {
      const completed = run(tail.slice(0, tail[end - 1] === '\r' ? end - 1 : end), state);
      shift(completed.tokens, from);
      lines = lines.concat(completed.tokens as ThemedToken[][]);
      state = completed.grammarState;
      done = code.slice(0, from + end + 1);
    }
    const open = run(tail.slice(end + 1), state);
    shift(open.tokens, from + end + 1);
    const look = { fg: open.fg, bg: open.bg, rootStyle: open.rootStyle };
    const result: HighlightResult = { tokens: lines.concat(open.tokens as ThemedToken[][]), ...look };
    if (done.length > 0 && (state !== undefined || lang === PLAIN)) {
      const next = stream ?? { family, done, lines, state, look, answered: null };
      Object.assign(next, { done, lines, state });
      streams.delete(next);
      streams.set(next, true);
      if (streams.size > STREAMS_KEPT) streams.delete(streams.keys().next().value!);
      return { result, stream: next };
    }
    if (stream) streams.delete(stream);
    return { result, stream: null };
  };

  return {
    cached: () => ({ characters, entries: tokens.size, streams: streams.size }),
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
      if (cached) return cached.result;

      const pending = waiting.get(key);
      if (pending) {
        if (callback) pending.add(callback);
        return null;
      }
      const callbacks = new Set<(result: HighlightResult) => void>(callback ? [callback] : []);
      waiting.set(key, callbacks);
      highlighterFor(lang, pair)
        .then((highlighter) => {
          // perf-under-load M0 (board 951): every request's tokenizing, whole or from a kept stream
          const highlighted = timed('highlight', () => {
            const family = JSON.stringify([lang, light, dark]);
            const open = streamOf(family, code);
            if (open?.closed) {
              // the fence closed: its kept lines are the block, and the stream is done
              const { stream } = open;
              streams.delete(stream);
              if (stream.answered !== null) forget(stream.answered);
              return { tokens: stream.lines.slice(0, code.split('\n').length), ...stream.look };
            }
            const { result, stream } = tokenize(highlighter, code, lang, light, dark, family, open?.stream ?? null);
            if (stream) {
              if (stream.answered !== null && stream.answered !== key) forget(stream.answered);
              stream.answered = key;
            }
            return result;
          });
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
