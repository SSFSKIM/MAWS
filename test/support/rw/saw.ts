// What a person saw on the way (RW8). The window writes down each frame that changed (e2e/support/rw/saw.ts); this reads
// the record: for how long a session showed nothing, which words stood and for how long, what moved by itself, when the
// window stood still. It judges nothing about the outcome, which the host's own history says.
export interface Frame {
  at: number; // this Mac's clock, ms
  key: string;
  value: unknown;
}

export interface Shown { words: string; from: number; ms: number; times: number }
export interface Account {
  blank: Shown[]; // the session was chosen and no row of it was on screen; `words` is what stood there instead
  words: Shown[]; // every status a person could read, in the order it first came
  moved: { at: number; px: number; why: string }[]; // rows that moved under a still hand
  flicker: { words: string; times: number }[]; // words that came more than twice
  still: { at: number; ms: number }[]; // no frame for this long
  spent: number;
}

/** A line that stood for less than one frame's rounding is not a line anybody saw. */
const SEEN_MS = 34;
export const STILL_MS = 100; // the bound below which an act and its answer read as one
export const MOVED_PX = 4;

/** Each value of `key` with the time it stood, from `from` to `to`; the value standing at `from` counts from there. */
export function spans(frames: readonly Frame[], key: string, from: number, to: number): { value: unknown; from: number; to: number }[] {
  const out: { value: unknown; from: number; to: number }[] = [];
  let open: { value: unknown; from: number } | null = null;
  for (const frame of frames) {
    if (frame.key !== key || frame.at > to) continue;
    if (open !== null) out.push({ ...open, to: frame.at });
    open = { value: frame.value, from: frame.at };
  }
  if (open !== null) out.push({ ...open, to });
  return out.map((s) => ({ ...s, from: Math.max(s.from, from) })).filter((s) => s.to > s.from);
}

/** When `key` first read as `is` says, at or after `from`; what it already read then counts as at once. */
export function firstWhen(frames: readonly Frame[], key: string, from: number, is: (value: unknown) => boolean): number | null {
  for (const span of spans(frames, key, from, Infinity)) if (is(span.value)) return span.from - from;
  return null;
}

export function accountOf(frames: readonly Frame[], from: number, to: number): Account {
  const words = new Map<string, Shown>();
  const say = (text: string, span: { from: number; to: number }) => {
    const held = words.get(text);
    if (held === undefined) words.set(text, { words: text, from: span.from - from, ms: span.to - span.from, times: 1 });
    else {
      held.ms += span.to - span.from;
      held.times += 1;
    }
  };
  for (const key of ['words', 'line', 'toast', 'side']) {
    // a list drawn anew with one entry more is the same line standing on
    const standing = new Map<string, { from: number; to: number }>();
    for (const span of spans(frames, key, from, to)) {
      const now = new Set(span.value as string[]);
      for (const [text, was] of standing) if (!now.has(text)) { say(text, was); standing.delete(text); }
      for (const text of now) standing.set(text, { from: standing.get(text)?.from ?? span.from, to: span.to });
    }
    for (const [text, was] of standing) say(text, was);
  }
  const blank: Shown[] = [];
  for (const span of spans(frames, 'rows', from, to)) {
    if (span.value !== false) continue;
    const stood = [...new Set(spans(frames, 'words', span.from, span.to).flatMap((s) => s.value as string[]))];
    blank.push({ words: stood.join(' · '), from: span.from - from, ms: span.to - span.from, times: 1 });
  }
  const inside = (frame: Frame) => frame.at >= from && frame.at <= to;
  return {
    blank: blank.filter((b) => b.ms >= SEEN_MS),
    words: [...words.values()].filter((w) => w.ms >= SEEN_MS).sort((a, b) => a.from - b.from),
    moved: frames.filter((f) => f.key === 'moved' && inside(f)).map((f) => ({ at: f.at - from, ...(f.value as { px: number; why: string }) })).filter((m) => Math.abs(m.px) >= MOVED_PX),
    flicker: [...words.values()].filter((w) => w.times > 2).map(({ words, times }) => ({ words, times })),
    still: frames.filter((f) => f.key === 'still' && inside(f) && (f.value as number) >= STILL_MS).map((f) => ({ at: f.at - from, ms: f.value as number })),
    spent: to - from,
  };
}

const ms = (n: number) => `${Math.round(n)} ms`;
/** The account in lines a person reads; empty when nothing on the way was worth a word. */
export function tell(account: Account): string[] {
  const longest = account.still.reduce((a, b) => (b.ms > a.ms ? b : a), { at: 0, ms: 0 });
  return [
    ...account.blank.map((b) => `no row on screen from ${ms(b.from)} for ${ms(b.ms)}${b.words === '' ? ', and no word why' : `: “${b.words}”`}`),
    ...account.words.map((w) => `“${w.words}” from ${ms(w.from)} for ${ms(w.ms)}${w.times > 1 ? `, ${w.times} times` : ''}`),
    ...account.moved.map((m) => `rows moved ${Math.round(m.px)} px by themselves at ${ms(m.at)} (${m.why})`),
    ...account.flicker.map((f) => `“${f.words}” came and went ${f.times} times`),
    ...(account.still.length === 0 ? [] : [`the window stood still ${account.still.length === 1 ? 'once' : `${account.still.length} times`}, longest ${ms(longest.ms)} at ${ms(longest.at)}, ${ms(account.still.reduce((sum, s) => sum + s.ms, 0))} in all`]),
  ];
}
