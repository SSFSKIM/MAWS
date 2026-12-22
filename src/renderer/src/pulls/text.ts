// A pull request's words, which strangers write, as Markdown the app's own renderer draws inertly. GitHub's pages also
// take a little HTML in them: the picture its own editor pastes, a fold, a line break. Those few become Markdown; a
// comment that GitHub hides is left out; every other tag stays what the renderer makes of it, its own characters.

const ATTRIBUTE = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
const attribute = (tag: string, name: string): string => {
  const match = ATTRIBUTE(name).exec(tag);
  return match?.[1] ?? match?.[2] ?? '';
};
const oneLine = (words: string): string => words.replace(/[[\]\\\s]+/g, ' ').trim();
const LAYOUT = /<\/?(?:details|p|div|center|sub|sup|picture|span|h[1-6]|b|i|em|strong|small|kbd|u|ins|table|thead|tbody|tr|td|th)(?:\s[^<>]*)?>/gi;

const plain = (text: string): string =>
  text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<img\b[^<>]*>/gi, (tag) => {
      const src = attribute(tag, 'src').trim();
      return /^https:\/\/[^\s()<>]+$/i.test(src) ? `![${oneLine(attribute(tag, 'alt')) || 'Picture'}](${src})` : '';
    })
    .replace(/<source\b[^<>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<summary(?:\s[^<>]*)?>((?:(?!<\/?summary\b)[\s\S])*)<\/summary>/gi, (_, words: string) => `\n**${words.replace(/<[^<>]*>/g, '').replace(/\s+/g, ' ').trim()}**\n\n`)
    .replace(LAYOUT, '');

// The words cut at their code spans, which stand at the odd places: a run of backticks to the next run as long, in the
// same paragraph. A run that never closes is only its own characters, found so without looking on from it again: these
// are a stranger's words, and must not hold the window up however they are made.
function spans(text: string): string[] {
  const out: string[] = [];
  let done = 0;
  for (const { 0: paragraph, index } of text.matchAll(/(?:[^\n]|\n(?![ \t]*\n))+/g)) {
    const runs = [...paragraph.matchAll(/`+/g)].map((run) => ({ at: index + run.index, length: run[0].length }));
    const last = new Map(runs.map(({ length }, i) => [length, i]));
    for (let i = 0; i < runs.length; i += 1) {
      const { at, length } = runs[i]!;
      if (last.get(length)! <= i) continue;
      let end = i + 1;
      while (runs[end]!.length !== length) end += 1;
      out.push(text.slice(done, at), text.slice(at, (done = runs[end]!.at + length)));
      i = end;
    }
  }
  return [...out, text.slice(done)];
}

/** The words as Markdown; what stands in code is left as written. */
export function readable(source: string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const settle = () => {
    // a code span is code: only what is around it is read
    if (prose.length > 0) out.push(spans(prose.join('\n')).map((part, i) => (i % 2 === 1 ? part : plain(part))).join(''));
    prose = [];
  };
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      out.push(line);
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    } else if (mark !== undefined) {
      settle();
      fence = mark;
      out.push(line);
    } else prose.push(line);
  }
  settle();
  return out.join('\n');
}
