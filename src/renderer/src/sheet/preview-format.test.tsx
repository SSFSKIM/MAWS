// The question sheet's C9, Track H, M1 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md; the sminos side's §S8,
// row 1): the components as they stand draw the set at version 5's marked question from the model a reader of version 4
// computes. The model holds `previewFormat` as stored; the card does not read it, and draws every preview, a whole HTML
// document among them, as its text: no frame, and no element of the document's.
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_MEMORY, SessionSheet } from './index';
import { fixtureHost } from './test-support/fixture-host';
import { pinModel, type PinSide } from './test-support/pin';

afterEach(cleanup);

// The document's own elements, and every element that could run or hold one
const DOCUMENT_ELEMENTS = 'iframe, frame, object, embed, script, style, nav, aside, main, button, input, label';
// The document's own words: the text between its tags, outside its script and its style, each run of whitespace one space
// (the Markdown the card draws it with keeps the words, not the lines)
const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();
const wordsOf = (html: string) =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<[^<>]*>/)
    .map(spaced)
    .filter((words) => words !== '');

describe.each([['html-preview', 'after'], ['mixed', 'before'], ['mixed', 'after']] as [string, PinSide][])('%s, %s: the marked question', (name, side) => {
  it('draws each option’s preview, focused in turn, as its text, with no frame', () => {
    const model = pinModel(name, side)!;
    const question = model.open.find((open) => open.options.some((option) => (option as Record<string, unknown>).previewFormat === 'html'))!;
    expect(question.options.map((option) => (option as Record<string, unknown>).previewFormat ?? null)).toEqual(['html', 'html', null]);
    const { container } = render(<SessionSheet model={model} memory={EMPTY_MEMORY} onMemory={() => {}} host={fixtureHost()} />);
    const card = within(container.querySelector<HTMLElement>(`[data-sheet-question="${question.id}"]`)!);
    for (const option of question.options) {
      fireEvent.focus(card.getByRole('radio', { name: option.label }));
      const preview = container.querySelector<HTMLElement>(`[data-sheet-preview="${option.label}"]`);
      expect(preview, option.label).not.toBeNull();
      expect(preview!.querySelectorAll(DOCUMENT_ELEMENTS), option.label).toHaveLength(0);
      // Each tag of the preview stands in the card as its literal text
      for (const tag of option.preview!.match(/<\/?[a-z!][^<>]*>/gi)!) expect(preview!.textContent, `${option.label}: ${tag}`).toContain(tag);
      // and the words of its body stand there too, as text
      const words = wordsOf(option.preview!);
      expect(words.length, option.label).toBeGreaterThan(3);
      for (const run of words) expect(spaced(preview!.textContent ?? ''), `${option.label}: ${run}`).toContain(run);
      fireEvent.blur(card.getByRole('radio', { name: option.label }));
    }
    expect(container.querySelectorAll('iframe')).toHaveLength(0);
  });
});
