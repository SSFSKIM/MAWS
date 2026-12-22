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
    .replace(/<summary(?:\s[^<>]*)?>([\s\S]*?)<\/summary>/gi, (_, words: string) => `\n**${words.replace(/<[^<>]*>/g, '').replace(/\s+/g, ' ').trim()}**\n\n`)
    .replace(LAYOUT, '');

/** The words as Markdown; what stands in code is left as written. */
export function readable(source: string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const settle = () => {
    // a code span is code: only what is around it is read
    if (prose.length > 0) out.push(prose.join('\n').split(/(`+(?:[^`]|\n(?!\n))*?`+)/).map((part, i) => (i % 2 === 1 ? part : plain(part))).join(''));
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
