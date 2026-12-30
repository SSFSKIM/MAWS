import { fromMarkdown } from 'mdast-util-from-markdown';
import { expect, it, vi } from 'vitest';
import { projection } from './find-words';

vi.mock('mdast-util-from-markdown', async original => {
  const md = await original<typeof import('mdast-util-from-markdown')>();
  return { ...md, fromMarkdown: vi.fn(md.fromMarkdown) };
});

const project = (text: string) => projection({ text, markdown: true }, 0, text.length);

it('finds in ordinary single-line replies without parsing a Markdown tree for every final newline', () => {
  vi.mocked(fromMarkdown).mockClear();
  for (const line of ['One plain sentence.', '2026 was a busy year!', 'Changes: 2.5 ms.', '안녕하세요.', 'Third item (3)']) {
    const p = project(line + '\n');
    expect(p.words).toEqual(line);
    expect(p.sourceAt(line.length - 1)).toBe(line.length - 1);
  }
  expect(fromMarkdown).not.toHaveBeenCalled();
});

it('keeps Markdown projection and source offsets for syntax and indentation', () => {
  for (const prefix of ['1. ', '1) ', '+ ', '- ', '    ', '> ', '# ']) {
    const p = project(prefix + 'Heading\n');
    expect(p.words).toBe('Heading');
    expect(p.sourceAt(0)).toBe(prefix.length);
  }
  expect(project('This **one** or &amp; that.\n').words).toBe('This one or & that.');
  expect(project('Title\n===\n').words).toBe('Title');
  expect(project('Line   \n').words).toBe('Line');
});
