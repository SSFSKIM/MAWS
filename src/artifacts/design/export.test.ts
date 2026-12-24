// P3-E1 M5 (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M5; the parent's §1 "Export" and XE9): what a
// design's PNG and PDF export reads and refuses before any window opens: the selection checked by name before C's page
// filters could drop a board, and the picture and page limits with the fitting scale. The pages written are
// src/render/design/export.test.ts's.
import { describe, expect, it } from 'vitest';
import { deckPage } from '../slides/export/standalone';
import { newDoc, type Doc } from '../yjs';
import { boardPath, CANVAS_PATH } from './canvas';
import { designExportOf, planDesignExport, type DesignExportPlan, type DesignExportSource } from './export';
import { BOARDS, design } from './fixtures/support';
import { publishCanvas } from './publish';

const PAGE = { resolveVar: () => undefined, asset: () => null, facesCss: '' };

function published(files: Record<string, string>): Doc {
  const doc = newDoc();
  const outcome = publishCanvas(doc, {}, files, false);
  expect(outcome.conflicts).toEqual([]);
  return doc;
}
const canvas = (boards: Record<string, { x: number; y: number; w: number; h: number; title?: string }>, order = Object.keys(boards)) => JSON.stringify({ v: 1, title: 'Screens', boards, order });

function source(doc: Doc = design()): DesignExportSource {
  return designExportOf(doc, 'Fallback');
}
const refusal = (plan: DesignExportPlan) => (plan.ok ? null : plan.refusal);

describe('a PNG’s board and size', () => {
  it('is the first board at native size by default, and the named board when asked', () => {
    expect(planDesignExport(source(), { format: 'png' })).toMatchObject({ ok: true, format: 'png', board: { id: 'b1' }, width: 390, height: 844, scale: 1 });
    const plan = planDesignExport(source(), { format: 'png', board: 'b2' });
    expect(plan).toMatchObject({ ok: true, board: { id: 'b2' }, width: 1440, height: 1024, scale: 1 });
    expect(plan.ok && plan.deck.slides.map((s) => s.id)).toEqual(['b2']);
  });

  it('a native side over the picture cap refuses naming the board, its size and the largest scale that fits; that scale succeeds', () => {
    const doc = design([...BOARDS, { id: 'poster', at: { x: 0, y: 0, w: 1080, h: 12_000 } }]);
    const refused = refusal(planDesignExport(source(doc), { format: 'png', board: 'poster' }));
    expect(refused).toMatchObject({ reason: 'exportTooLarge', data: { board: 'poster', w: 1080, h: 12_000, maxScale: 0.6826 } });
    expect(refused!.message).toContain('poster');
    expect(refused!.message).toContain('0.6826');
    expect(planDesignExport(source(doc), { format: 'png', board: 'poster', scale: 0.6826 })).toMatchObject({ ok: true, width: 737, height: 8191, scale: 0.6826 });
    // a board the cap holds natively is refused only at a scale that would take it over
    expect(refusal(planDesignExport(source(), { format: 'png', board: 'b3', scale: 1.5 }))).toMatchObject({ reason: 'exportTooLarge', data: { board: 'b3', w: 1080, h: 8192, maxScale: 1 } });
  });

  it('a scale, a width or a height each give one output that keeps the board’s shape; a contradiction or a distortion refuses', () => {
    const s = source();
    expect(planDesignExport(s, { format: 'png', scale: 2 })).toMatchObject({ ok: true, width: 780, height: 1688, scale: 2 });
    expect(planDesignExport(s, { format: 'png', width: 195 })).toMatchObject({ ok: true, width: 195, height: 422, scale: 0.5 });
    expect(planDesignExport(s, { format: 'png', height: 422 })).toMatchObject({ ok: true, width: 195, height: 422, scale: 0.5 });
    expect(planDesignExport(s, { format: 'png', width: 195, height: 422 })).toMatchObject({ ok: true, width: 195, height: 422 });
    expect(planDesignExport(s, { format: 'png', scale: 0.5, width: 195, height: 422 })).toMatchObject({ ok: true, width: 195, height: 422 });
    expect(refusal(planDesignExport(s, { format: 'png', width: 400, height: 400 }))).toMatchObject({ reason: 'invalid', data: { board: 'b1', width: 400, height: 400 } });
    expect(refusal(planDesignExport(s, { format: 'png', scale: 0.5, width: 300 }))).toMatchObject({ reason: 'invalid', data: { board: 'b1', scale: 0.5, width: 300 } });
    // a width asking more than four times the board, or less than a tenth, is outside the scale's range
    expect(refusal(planDesignExport(s, { format: 'png', width: 1600 }))).toMatchObject({ reason: 'invalid' });
    expect(refusal(planDesignExport(s, { format: 'png', scale: 0.05 }))).toMatchObject({ reason: 'invalid' });
    // a height the width implies over the cap: refused with the fitting scale
    expect(refusal(planDesignExport(source(), { format: 'png', board: 'b3', width: 2160 }))).toMatchObject({ reason: 'exportTooLarge', data: { board: 'b3', maxScale: 1 } });
  });

  it('a width and a height together must both be one scale’s rounded output: a pixel off on a small board refuses, never distorts', () => {
    const square = source(design([{ id: 'sq', at: { x: 0, y: 0, w: 16, h: 16 } }]));
    expect(refusal(planDesignExport(square, { format: 'png', width: 16, height: 17 }))).toMatchObject({ reason: 'invalid', data: { board: 'sq', width: 16, height: 17 } });
    expect(refusal(planDesignExport(square, { format: 'png', width: 17, height: 16 }))).toMatchObject({ reason: 'invalid' });
    expect(planDesignExport(square, { format: 'png', width: 32, height: 32 })).toMatchObject({ ok: true, width: 32, height: 32, scale: 2 });
    // fractional rounding that one scale gives on both sides is accepted, at a scale inside both sides' rounding
    const tall = source(design([{ id: 'p', at: { x: 0, y: 0, w: 1080, h: 9000 } }]));
    const fitted = planDesignExport(tall, { format: 'png', width: 983, height: 8192 });
    expect(fitted).toMatchObject({ ok: true, width: 983, height: 8192 });
    const s = fitted.ok && fitted.format === 'png' ? fitted.scale : NaN;
    expect([Math.round(1080 * s), Math.round(9000 * s)]).toEqual([983, 8192]);
    expect(refusal(planDesignExport(tall, { format: 'png', width: 983, height: 8200 }))).toMatchObject({ reason: 'invalid', data: { board: 'p', width: 983, height: 8200 } });
  });

  it('refuses by name an unknown board, boards meant for a PDF, a paper size, an empty design, and a board that cannot be drawn', () => {
    expect(refusal(planDesignExport(source(), { format: 'png', board: 'nope' }))).toMatchObject({ reason: 'notFound', data: { board: 'nope' } });
    expect(refusal(planDesignExport(source(), { format: 'png', boards: ['b1'] }))).toMatchObject({ reason: 'invalid', data: { boards: ['b1'] } });
    expect(refusal(planDesignExport(source(), { format: 'png', pageSize: 'letter' }))).toMatchObject({ reason: 'invalid', data: { pageSize: 'letter' } });
    expect(refusal(planDesignExport(source(design([])), { format: 'png' }))).toMatchObject({ reason: 'invalid', data: { boards: 0 } });
    const doc = published({
      [CANVAS_PATH]: canvas({ bad: { x: 0, y: 0, w: 400, h: 300 }, gone: { x: 500, y: 0, w: 400, h: 300 }, ok: { x: 1000, y: 0, w: 400, h: 300 } }),
      [boardPath('bad')]: '<section id="bad"><blink>held</blink></section>',
      [boardPath('ok')]: '<section id="ok"></section>',
    });
    // the default first board held: refused, never another board in its place
    expect(refusal(planDesignExport(source(doc), { format: 'png' }))).toMatchObject({ reason: 'invalid', data: { board: 'bad', held: [expect.any(String)] } });
    expect(refusal(planDesignExport(source(doc), { format: 'png', board: 'gone' }))).toMatchObject({ reason: 'invalid', data: { board: 'gone', missingSource: true } });
    expect(planDesignExport(source(doc), { format: 'png', board: 'ok' })).toMatchObject({ ok: true, board: { id: 'ok' } });
  });
});

describe('a PDF’s boards and pages', () => {
  it('is every board in order by default, the boards named in their order when asked, each page its board at the scale', () => {
    const all = planDesignExport(source(), { format: 'pdf' });
    expect(all).toMatchObject({ ok: true, format: 'pdf', scale: 1 });
    expect(all.ok && all.format === 'pdf' && all.boards.map((b) => b.id)).toEqual(['b1', 'b2', 'b3']);
    const named = planDesignExport(source(), { format: 'pdf', boards: ['b3', 'b1'], scale: 0.5 });
    expect(named.ok && named.format === 'pdf' && [named.boards.map((b) => b.id), named.deck.slides.map((s) => s.id), named.scale]).toEqual([['b3', 'b1'], ['b3', 'b1'], 0.5]);
  });

  it('a hidden board is still exported: the selection is checked before any page filter', () => {
    const hidden = published({ [CANVAS_PATH]: canvas({ h: { x: 0, y: 0, w: 300, h: 200 } }), [boardPath('h')]: '<section id="h" hidden><p id="p">Hidden</p></section>' });
    const plan = planDesignExport(source(hidden), { format: 'pdf' });
    expect(plan.ok && plan.deck.slides.map((s) => [s.id, s.hidden])).toEqual([['h', true]]);
    const page = deckPage(plan.ok ? plan.deck : source(hidden).deck, { ...PAGE, mode: 'print', only: ['h'] });
    expect(page).toContain('data-frame="h"');
  });

  it('a page over 19,200 px a side at the scale refuses naming the largest board and the scale that fits every page', () => {
    const doc = design([{ id: 'wide', at: { x: 0, y: 0, w: 16_384, h: 1000 } }, { id: 'tall', at: { x: 0, y: 0, w: 1000, h: 12_000 } }]);
    expect(planDesignExport(source(doc), { format: 'pdf' })).toMatchObject({ ok: true, scale: 1 }); // native: every board fits
    expect(refusal(planDesignExport(source(doc), { format: 'pdf', scale: 2 }))).toMatchObject({ reason: 'exportTooLarge', data: { board: 'wide', w: 16_384, h: 1000, maxScale: 1.1718 } });
    expect(planDesignExport(source(doc), { format: 'pdf', scale: 1.1718 })).toMatchObject({ ok: true });
    expect(planDesignExport(source(doc), { format: 'pdf', boards: ['tall'], scale: 1.5 })).toMatchObject({ ok: true });
  });

  it('refuses by name an empty, a repeated or an unknown selection, a single board, a picture size, a paper size, and a board that cannot be drawn', () => {
    expect(refusal(planDesignExport(source(), { format: 'pdf', boards: [] }))).toMatchObject({ reason: 'invalid', data: { boards: [] } });
    expect(refusal(planDesignExport(source(), { format: 'pdf', boards: ['b1', 'b1'] }))).toMatchObject({ reason: 'invalid', data: { board: 'b1' } });
    expect(refusal(planDesignExport(source(), { format: 'pdf', boards: ['b1', 'x'] }))).toMatchObject({ reason: 'notFound', data: { board: 'x' } });
    expect(refusal(planDesignExport(source(), { format: 'pdf', board: 'b1' }))).toMatchObject({ reason: 'invalid', data: { board: 'b1' } });
    expect(refusal(planDesignExport(source(), { format: 'pdf', width: 800 }))).toMatchObject({ reason: 'invalid', data: { width: 800 } });
    expect(refusal(planDesignExport(source(), { format: 'pdf', pageSize: 'a4' }))).toMatchObject({ reason: 'invalid', data: { pageSize: 'a4' } });
    expect(refusal(planDesignExport(source(design([])), { format: 'pdf' }))).toMatchObject({ reason: 'invalid', data: { boards: 0 } });
    const doc = published({ [CANVAS_PATH]: canvas({ ok: { x: 0, y: 0, w: 400, h: 300 }, bad: { x: 500, y: 0, w: 400, h: 300 } }), [boardPath('ok')]: '<section id="ok"></section>', [boardPath('bad')]: '<section id="bad"><blink>held</blink></section>' });
    expect(refusal(planDesignExport(source(doc), { format: 'pdf' }))).toMatchObject({ reason: 'invalid', data: { board: 'bad' } });
    expect(planDesignExport(source(doc), { format: 'pdf', boards: ['ok'] })).toMatchObject({ ok: true });
  });
});
