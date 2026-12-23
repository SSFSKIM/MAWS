// The Markdown export (M6 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, D12): the dialect with ids and comment
// milestones off; a line ending inside text and a line break, written for a reader, are judged by how a CommonMark
// reader renders them (the parent's ruling of 2026-10-18, P3-F tracker L166).
import { Marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { everyKindSource, sourceOf } from '../convert.fixture';
import { importMarkdown } from '../import/markdown';
import { exportMarkdown } from './markdown';
import { docMarkdown } from '../markdown';

describe('exportMarkdown', () => {
  it('exports chip labels as escaped readable text and omits trailing editing space without mutating the source', () => {
    const source = sourceOf([
      { type: 'paragraph', content: [
        { type: 'date', attrs: { iso: '2026-10-23' } },
        { type: 'text', text: ' · ' },
        { type: 'mention', attrs: { kind: 'person', ref: 'private-id', label: '*Mina*' } },
        { type: 'text', text: ' · ' },
        { type: 'dropdown', attrs: { value: '[Ready]', options: ['[Ready]', 'Later'] } },
      ] },
      { type: 'paragraph' },
    ]);
    const before = source.tabs[0].body.toJSON();
    const md = exportMarkdown(source);
    const html = new Marked().parse(md) as string;
    expect(html).toContain('2026-10-23 · *Mina* · [Ready]');
    expect(html).not.toMatch(/<chip|private-id|<em>|&#160;/);
    expect(source.tabs[0].body.toJSON()).toEqual(before);
    expect(docMarkdown().serialize(source.tabs[0].body)).toContain('<chip');
  });

  it('writes one tab without ids or comment milestones', () => {
    const source = everyKindSource();
    const md = exportMarkdown(source, { tab: 'tab-1' });
    const ids: string[] = [];
    source.tabs[0].body.descendants((node) => void (node.attrs.id && ids.push(String(node.attrs.id))));
    expect(ids.length).toBeGreaterThan(40);
    for (const id of ids) expect(md).not.toMatch(new RegExp(`\\^${id}\\b`));
    expect(md).not.toContain('<!-- ^');
    expect(md).not.toMatch(/<\/?c:t\d>/);
    expect(md).toContain('# Every kind');
    expect(md).toMatch(/^\| Name +\| Value +\|$/m); // GFM where GFM can carry the table
    expect(md.endsWith('\n')).toBe(true);
  });

  // P4 W1-B (tracker L226): the export drops comments, but a comment's edge still splits the text into runs; markup the
  // edge splits is escaped as a whole, on a reader's new line too
  it('escapes markup a comment’s edge splits, so it renders as the text it is', () => {
    const comment = [{ type: 'comment', attrs: { threadId: 't1' } }];
    const md = exportMarkdown(
      sourceOf([
        { type: 'paragraph', content: [{ type: 'text', text: '1', marks: comment }, { type: 'text', text: '. x' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'a\n#', marks: comment }, { type: 'text', text: ' b\n-' }, { type: 'text', text: ' c', marks: comment }] },
      ]),
    );
    const html = new Marked().parse(md) as string;
    expect(html).not.toMatch(/<(ol|ul|li|h1)>/);
    expect(html).toContain('<p>1. x</p>');
    expect(html).toMatch(/<p>a<br>\s*# b<br>\s*- c<\/p>/);
  });

  it('escapes a tab title that would read as markup', () => {
    const source = everyKindSource();
    source.tabs[1].title = '1. *Draft*';
    const md = exportMarkdown(source);
    const notes = importMarkdown(md).content.content.find((block) => block.textContent === '1. *Draft*');
    expect(notes?.type.name).toBe('heading');
  });

  // the parent's ruling of 2026-10-18: a reader's export is judged by its rendering. Rendered by marked, the GFM reader
  // the dialect itself parses with: a heading's, a table cell's and a block's last line ending each render as <br>
  it('renders each line ending as a line break in a reader: in a heading, in a table cell and at a block’s end', () => {
    const md = exportMarkdown(
      sourceOf([
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'One\nTwo' }] },
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Name' }] }] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first\nsecond' }] }] }] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Ends here\n' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Goes\non' }, { type: 'hardBreak' }, { type: 'text', text: 'and on' }, { type: 'hardBreak' }] },
      ]),
    );
    const html = new Marked({ gfm: true }).parse(md) as string;
    expect(html).toContain('<h2>One<br>Two</h2>');
    expect(html).toMatch(/<td>first<br>second<\/td>/);
    expect(html).toContain('<p>Ends here<br></p>');
    expect(html).toMatch(/<p>Goes<br>\s*on<br>\s*and on<br><\/p>/);
    expect(html).not.toMatch(/&amp;#10;|:::/);
  });

  // a GFM row writes a cell's line ending as <br>, which inside inline code is literal text: multiline inline code keeps
  // the structure-block table it had before the reader's relaxation
  it('keeps multiline inline code in a table cell out of the reader’s pipe row: never a <br> inside code', () => {
    const md = exportMarkdown(
      sourceOf([
        {
          type: 'table',
          content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first\nsecond', marks: [{ type: 'code' }] }] }] }] }],
        },
      ]),
    );
    const html = new Marked({ gfm: true }).parse(md) as string;
    expect(html).not.toContain('&lt;br&gt;');
    expect(md).not.toMatch(/^\|.*\|$/m);
    expect(html).toMatch(/<code>first\ssecond<\/code>/);
  });

  // CommonMark drops a block's whitespace-only last line, so a break before it ends the block: it must be <br>, as at
  // the block's end, not a backslash the reader then sees
  it('renders a block’s last line ending or break as a line break when only whitespace follows it, never a literal backslash', () => {
    const md = exportMarkdown(
      sourceOf([
        { type: 'paragraph', content: [{ type: 'text', text: 'one\n ' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'two\n\t' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'three' }, { type: 'hardBreak' }, { type: 'text', text: ' ' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'four\n' }, { type: 'text', text: ' ', marks: [{ type: 'italic' }] }, { type: 'text', text: '\t' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'five\n  ' }] }] }] },
      ]),
    );
    const html = new Marked({ gfm: true }).parse(md) as string;
    expect(html).not.toContain('\\');
    expect(html).toMatch(/<p>one<br>\s*<\/p>/);
    expect(html).toMatch(/<p>two<br>\s*<\/p>/);
    expect(html).toMatch(/<p>three<br>\s*<\/p>/);
    expect(html).toMatch(/<p>four<br>\s*<em>&#32;<\/em>\s*<\/p>/); // a marked space is the line's content: the break stays a break
    expect(html).toMatch(/<li>five<br>\s*<\/li>/);
  });
});
