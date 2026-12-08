// @vitest-environment happy-dom
// The question sheet's components as a consumer imports them (the composite's X5; the C3 plan's §G and M3): through
// MAWS's `src/renderer/src/sheet` alone, in the desk's own test project, which bundles MAWS's renderer modules as they
// stand. A pinned fixture is drawn as a session's sheet, and its Markdown's links reach only what the sheet's policy
// lets them: a web link the injected host, a path naming one of the question's references that reference's viewer, and
// nothing else (the composite's §8.2, third rule). The question sheet's C9 (its MAWS plan's M3, E9; §8.4): the desk's own
// host has no frame, so an option's HTML preview is its text under the sheet's sentence, and no frame is made. Its Track V
// (M7, E8; §I6 row 25): nor has it `file`, so a video, placed or in the list, is its name and the sentence, a placed picture
// is the chip that opens its row, and no body is asked for a video, whether the Mac's cards are of this build or of the
// one before (`videos` with no `changed`).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DeviceIdentity } from 'org-protocol';
import { filesOf, type SheetBodyRequest, type SheetModel, type SheetVideo } from '@shared/sheet/model';
import { nameOf } from '@shared/sheet/placed';
import { EMPTY_MEMORY, SHEET_WORDS, SessionSheet } from '../../../src/renderer/src/sheet';
import { fixtureHost } from '../../../src/renderer/src/sheet/test-support/fixture-host';
import { pinEarlier, pinModel, type PinSide } from '../../../src/renderer/src/sheet/test-support/pin';
import { deskSheetHost } from './cards/sheet-host';

afterEach(cleanup);
const REFERENCES = pinModel('references', 'before')!;

// The desk's host, as the cards screen makes it, with no channel yet (a body it is asked answers gone, asking nothing)
const deskHost = () =>
  deskSheetHost({
    identity: { org: 'org-1', member: 'm1', device: 'dev-1', clientClass: 'web-cards' } as unknown as DeviceIdentity,
    machine: 'ref-1',
    channel: () => null,
    assert: () => Promise.reject(new Error('no passkey in this test')),
    scope: (session) => ({ member: 'm1', device: 'dev-1', machine: 'ref-1', session }),
    shown: () => null,
    storage: null,
  });

describe('the sheet in the desk', () => {
  it('draws a pinned fixture as a session’s sheet', () => {
    render(<SessionSheet model={REFERENCES} memory={EMPTY_MEMORY} onMemory={() => {}} host={fixtureHost({ by: 'desk' })} />);
    expect([...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'))).toEqual(REFERENCES.open.map((question) => question.id));
    expect(screen.getByRole('button', { name: /src\/auth\.ts/ })).toBeTruthy();
  });

  it("sends a link only where the sheet's policy lets it go, through the injected host", async () => {
    const context = [
      'See [the provider](https://example.com/oauth),',
      '[the check](src/auth.ts#L41),',
      '[another file](src/other.ts),',
      '[the team](mailto:someone@example.com) and',
      '[the deck](maws-artifact:5f0c7a52-0000-4000-8000-000000000001).',
    ].join(' ');
    const model: SheetModel = { ...REFERENCES, open: REFERENCES.open.map((question, i) => (i === 0 ? { ...question, context } : question)) };
    const host = fixtureHost({ by: 'desk', body: () => Promise.resolve({ kind: 'text', text: 'export const expiry = 3600;\n' }) });
    render(<SessionSheet model={model} memory={EMPTY_MEMORY} onMemory={() => {}} host={host} />);

    fireEvent.click(screen.getByRole('link', { name: 'the provider' }));
    expect(host.links).toEqual(['https://example.com/oauth']);

    for (const name of ['another file', 'the team', 'the deck']) fireEvent.click(screen.getByText(name));
    expect(host.links).toEqual(['https://example.com/oauth']);
    expect(host.files).toEqual([]);
    expect(host.bodies).toEqual([]);

    fireEvent.click(screen.getByText('the check'));
    await waitFor(() => expect(screen.getByRole('button', { name: /src\/auth\.ts/ }).getAttribute('aria-expanded')).toBe('true'));
    const auth = model.open[0].references.find((reference) => reference.path === 'src/auth.ts')!;
    expect(host.bodies).toEqual([{ ref: auth.sha256 }]);
    await waitFor(() => expect(screen.getByText('export const expiry = 3600;')).toBeTruthy());
  });

  it('draws an HTML preview as its text under the sheet’s sentence, the desk’s host having no frame', () => {
    const MOCKUP = '<!doctype html>\n<html><head><title>Sidebar</title></head><body><p id="mock">Direction A</p><script>document.title = "ran";</script></body></html>\n';
    const marked = {
      ...REFERENCES.open[0]!,
      multiSelect: false,
      options: [
        { label: 'Sidebar', recommended: true, preview: MOCKUP, previewFormat: 'html' },
        { label: 'Tabs', preview: '<div id="mock-tabs">Direction B</div>', previewFormat: 'html' },
      ],
    };
    const host = deskHost();
    expect(host.frame).toBeUndefined();
    render(<SessionSheet model={{ ...REFERENCES, open: [marked] }} memory={EMPTY_MEMORY} onMemory={() => {}} host={host} />);
    const preview = document.querySelector('[data-sheet-preview]')!;
    expect(preview.getAttribute('data-sheet-preview')).toBe('Sidebar');
    expect(preview.querySelector('[data-sheet-not-run]')!.textContent).toBe(`${SHEET_WORDS.notRun}${MOCKUP}`);
    expect(document.querySelector('iframe, #mock, #mock-tabs')).toBeNull();
  });

  // C9, Track V (M7's Proves; §I6 row 25): each fixture new in the set's version 6, at a side where its question holding
  // recordings is open, as this build's Mac sends it (`show`) and as a Mac of the build before sends it (`earlier`)
  describe('a question’s recordings, the desk’s host reading no file (E8)', () => {
    const SIDES: [string, PinSide][] = [['video', 'after'], ['video-revised', 'before'], ['video-closed', 'before'], ['mixed-video', 'before']];
    const MODELS = SIDES.flatMap(([name, side]) => [
      [`${name}, ${side}, as this build sends it`, pinModel(name, side)!],
      [`${name}, ${side}, as a build of before sends it`, pinEarlier(name, side)!],
    ] as [string, SheetModel][]);

    it.each(MODELS)('%s: its card draws, each recording placed stands as its name and the sentence where it was placed, the picture as its chip, and no body is asked', async (_, model) => {
      const question = model.open.find((open) => (open.videos?.length ?? 0) > 0)!;
      const videos = filesOf(question).filter((file): file is SheetVideo => file.kind === 'video');
      const placed = videos.filter((video) => question.context!.includes(`](${video.path})`));
      const listed = videos.filter((video) => !placed.includes(video));
      const picture = filesOf(question).find((file) => file.kind === 'image' && question.context!.includes(`](${file.path})`))!;
      expect(placed.length, 'the fixture places a recording').toBeGreaterThan(0);
      expect(listed.length, 'and lists one it does not place').toBeGreaterThan(0);
      const desk = deskHost();
      expect(desk.file).toBeUndefined();
      const bodies: SheetBodyRequest[] = [];
      const host = {
        ...desk,
        body: (session: string, of: SheetBodyRequest) => {
          bodies.push(of);
          return desk.body(session, of);
        },
      };
      render(<SessionSheet model={model} memory={EMPTY_MEMORY} onMemory={() => {}} host={host} />);
      const card = document.querySelector<HTMLElement>(`[data-sheet-question="${question.id}"]`)!;
      expect(card).not.toBeNull();
      const context = card.querySelector<HTMLElement>('[data-sheet-markdown]')!;
      for (const video of placed) {
        const drawn = context.querySelector(`[data-attached-file="${video.sha256}"] [data-attached-cannot]`);
        expect(drawn?.textContent, `${video.path}, where the context placed it`).toBe(`${nameOf(video)}${SHEET_WORDS.files.cannotShow}`);
      }
      const chip = [...context.querySelectorAll<HTMLElement>('[data-chip="path"]')].find((element) => element.textContent === 'the design')!;
      expect(chip, 'the placed picture, its chip').toBeDefined();
      expect(card.querySelector('video, img, iframe'), 'nothing drawn from bytes').toBeNull();
      for (const video of listed) {
        const row = card.querySelector<HTMLElement>(`[data-sheet-reference="${video.sha256}"]`)!;
        const toggle = row.querySelector('button')!;
        expect(toggle.textContent).toContain(SHEET_WORDS.video);
        fireEvent.click(toggle);
        expect(row.querySelector('[data-attached-cannot]')?.textContent, `${video.path}, its row opened`).toBe(`${nameOf(video)}${SHEET_WORDS.files.cannotShow}`);
      }
      expect(bodies, 'nothing asked before a row of a picture is opened').toEqual([]);
      fireEvent.click(chip);
      await waitFor(() => expect(bodies).toEqual([{ ref: picture.sha256 }]));
      expect(card.querySelector(`[data-sheet-reference="${picture.sha256}"] button`)!.getAttribute('aria-expanded')).toBe('true');
      expect(card.querySelector('video, iframe'), 'and still nothing played').toBeNull();
    });
  });
});
