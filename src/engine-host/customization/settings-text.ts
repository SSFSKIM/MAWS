// Minimal edits to a strict JSON object. JSON.parse owns the grammar. Index the
// tokens of that same text for offsets, rejecting duplicate names (including
// escaped ones), then verify the splice against the one requested change.
import { isDeepStrictEqual } from 'node:util';
import { object, type Path } from './settings';

interface Span { name: string | number; start: number; from: number; to: number; children: Span[] }
export interface Edit { path: Path; value?: unknown } // no value: remove

export function settingsText(text: string) {
  const data: unknown = JSON.parse(text);
  if (!object(data)) throw new Error('not settings');
  const token = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s,\]}]+/g;
  const next = () => token.exec(text)!;
  function read(first: RegExpExecArray, name: string | number, start: number): Span {
    const result: Span = { name, start, from: first.index, to: token.lastIndex, children: [] };
    if (first[0] !== '{' && first[0] !== '[') return result;
    const names = new Set<string>();
    for (let part = next(); !['}', ']'].includes(part[0]); part = next()) {
      if (part[0] === ',') continue;
      const begin = part.index;
      let key: string | number = result.children.length;
      if (first[0] === '{') {
        key = JSON.parse(part[0]) as string;
        if (names.has(key)) throw new Error('ambiguous');
        names.add(key);
        next(); // colon
        part = next();
      }
      result.children.push(read(part, key, begin));
    }
    result.to = token.lastIndex;
    return result;
  }
  const root = read(next(), '', 0);
  function change({ path, value }: Edit): string {
    let span = root;
    const wanted: unknown = structuredClone(data);
    let parent: unknown = wanted;
    for (const [i, key] of path.entries()) {
      const array = Array.isArray(parent);
      if ((typeof key === 'number' ? !array : !object(parent)) || key === '__proto__') throw new Error('wrong shape');
      const container = parent as Record<string | number, unknown>;
      const index = span.children.findIndex((child) => child.name === key);
      const child = span.children[index];
      if (child && i + 1 < path.length) {
        parent = container[key];
        span = child;
        continue;
      }
      let from: number, to: number, put: string;
      if (value === undefined) {
        if (!child) throw new Error('absent');
        if (Array.isArray(parent)) parent.splice(index, 1);
        else delete container[key];
        const after = span.children[index + 1];
        from = after ? child.start : (span.children[index - 1]?.to ?? child.start);
        to = after ? after.start : child.to;
        put = '';
      } else {
        const add = path.slice(i + 1).reduceRight<unknown>((each, step) => {
          if (typeof step === 'number' && step !== 0) throw new Error('gap');
          return step === 0 ? [each] : { [step]: each };
        }, value);
        container[key] = add;
        from = child?.from ?? (span.children.at(-1)?.to ?? span.from + 1);
        to = child?.to ?? from;
        put = (child ? '' : (span.children.length > 0 ? ',' : '') + (array ? '' : JSON.stringify(key) + ':')) + JSON.stringify(add);
      }
      const result = text.slice(0, from) + put + text.slice(to);
      if (!isDeepStrictEqual(JSON.parse(result), wanted)) throw new Error('not one edit');
      return result;
    }
    throw new Error('no path');
  }
  return { data, change };
}
