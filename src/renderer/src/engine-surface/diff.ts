// A mod's `Code` with `format: 'diff'`: unified-diff hunks read into numbered lines (d.ts CodeProps `format`).
export interface DiffLine {
  kind: 'same' | 'add' | 'del' | 'gap'; // `gap` stands between two hunks
  number: number | null; // in the new text, or the old for a removed line
  text: string;
  changed?: { from: number; to: number }; // what differs from the line it is paired with
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The lines of the hunks in `source`; null when it holds none, which is then plain code. */
export function parseDiff(source: string): DiffLine[] | null {
  const lines: DiffLine[] = [];
  let at = { old: 0, new: 0 };
  let left: { old: number; new: number } | null = null; // null outside a hunk
  let hunks = 0;
  for (const line of source.split('\n')) {
    const header = HUNK.exec(line);
    if (header) {
      if (hunks > 0) lines.push({ kind: 'gap', number: null, text: '' });
      hunks += 1;
      at = { old: Number(header[1]), new: Number(header[3]) };
      left = { old: Number(header[2] ?? 1), new: Number(header[4] ?? 1) };
      continue;
    }
    if (left === null || line.startsWith('\\')) continue;
    const done = left.old <= 0 && left.new <= 0;
    // past the counted lines a file's header is no change, and the source's last newline no line
    if (done && (line === '' || /^(---|\+\+\+)( |$)/.test(line))) continue;
    const sign = line === '' ? ' ' : line[0];
    const text = line.slice(1);
    if (sign === '+') {
      lines.push({ kind: 'add', number: at.new, text });
      at.new += 1;
      left.new -= 1;
    } else if (sign === '-') {
      lines.push({ kind: 'del', number: at.old, text });
      at.old += 1;
      left.old -= 1;
    } else if (sign === ' ') {
      lines.push({ kind: 'same', number: at.new, text });
      at.new += 1;
      at.old += 1;
      left.old -= 1;
      left.new -= 1;
    } else left = null; // the next file's own lines
  }
  if (hunks === 0) return null;
  markChanged(lines);
  return lines;
}

// Removed lines followed by as many added ones are pairs: each says which words of it differ.
function markChanged(lines: DiffLine[]): void {
  for (let i = 0; i < lines.length; ) {
    const count = (kind: DiffLine['kind'], start: number) => {
      let n = 0;
      while (lines[start + n]?.kind === kind) n += 1;
      return n;
    };
    const removed = count('del', i);
    const added = count('add', i + removed);
    if (removed > 0 && removed === added) for (let k = 0; k < removed; k += 1) markPair(lines[i + k]!, lines[i + removed + k]!);
    i += Math.max(1, removed + added);
  }
}

const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

function markPair(before: DiffLine, after: DiffLine): void {
  const [a, b] = [wordsOf(before.text), wordsOf(after.text)];
  const shorter = Math.min(a.length, b.length);
  let head = 0;
  while (head < shorter && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  if (head + tail === 0) return; // nothing in common: the whole line changed
  const range = (words: string[]) => ({ from: words.slice(0, head).join('').length, to: words.slice(0, words.length - tail).join('').length });
  for (const [line, words] of [[before, a], [after, b]] as const) {
    const { from, to } = range(words);
    if (to > from) line.changed = { from, to };
  }
}
