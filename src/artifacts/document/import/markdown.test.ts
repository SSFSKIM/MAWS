// The Markdown import (M6 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, D12): the writer's own parser, so a
// human's import and the agent's `artifact_create {content}` agree; headless in Node (P3-F converts a design system's
// law through it).
import { describe, expect, it } from 'vitest';
import { docMarkdown } from '../markdown';
import { importMarkdown } from './markdown';

describe('importMarkdown', () => {
  // Ticket 616: the line ending that closes a block's `^id` line at the file's end is no empty paragraph (the agent's
  // `artifact_create` content, and a read's markdown, end with one); an empty paragraph asked for with more stays
  describe('a file’s final line ending after a block’s own `^id` line', () => {
    const minted = () => {
      let n = 0;
      return () => `minted${++n}`.padEnd(8, '0');
    };
    const blocks = (markdown: string) => importMarkdown(markdown, { generateID: minted() }).content.content.map((block) => `${block.type.name}:${block.attrs.id}`);
    const ENDINGS = {
      chart: ':::chart\nsales\n:::\n^c1',
      table: '| a |\n| - |\n| 1 |\n^t1',
    };

    it.each(Object.entries(ENDINGS))('a document ending in a %s: as written and with a final line ending, the same blocks, and the round trip unchanged', (_, ending) => {
      const markdown = `Intro ^p1\n\n${ending}`;
      const read = importMarkdown(markdown, { generateID: minted() });
      expect(blocks(`${markdown}\n`)).toEqual(blocks(markdown));
      expect(blocks(markdown)).toHaveLength(2);
      const written = docMarkdown().serialize(read);
      expect(blocks(written)).toEqual(blocks(markdown));
      expect(blocks(`${written}\n`)).toEqual(blocks(markdown));
    });

    it('keeps an empty paragraph the file asks for with more line endings, as before', () => {
      expect(blocks(':::chart\nsales\n:::\n^c1\n\n')).toEqual(['chart:c1', 'paragraph:minted10']);
      expect(blocks(':::chart\nsales\n:::\n^c1\n\n\n')).toEqual(['chart:c1', 'paragraph:minted10', 'paragraph:minted20']);
      expect(blocks('Notes ^p1\n\n')).toEqual(['paragraph:p1', 'paragraph:minted10']);
    });
  });

  it('gives an empty file one empty paragraph (a body is never empty)', () => {
    const body = importMarkdown('   \n');
    expect(body.childCount).toBe(1);
    expect(body.firstChild?.type.name).toBe('paragraph');
    expect(body.firstChild?.attrs.id).toMatch(/^[0-9a-z]{8}$/);
  });
});
