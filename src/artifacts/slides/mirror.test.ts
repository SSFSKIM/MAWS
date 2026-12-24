// P3-C (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md D7): the deck mirror's files.
import { describe, expect, it } from 'vitest';
import { isMirrorCopy, mirrorSlug, type MirrorCopy } from '../library/mirror';
import { newDoc, transact } from '../yjs';
import * as Y from '../yjs/slides';
import type { Artifact } from '@shared/artifacts/entity';
import { DECK_PATH, slidePath } from './deck';
import { LORA_FILES, LORA_LICENCE, loraFace, robotoSlabFace } from './export/faces.test-support';
import { presentationMirrorWriter } from './mirror';
import { publishDeck } from './publish';

// The final review's A14 (Decision Log 37 (1)): the mirror copies the assets the deck references into `<slug>/assets/`,
// where the deck-root references (`assets/<name>`) name them; each copy is read only when the mirror lacks it.
describe('the deck mirror’s assets', () => {
  const ARTIFACT = { id: '0f0e0d0c-0b0a-4908-8706-050403020100', kind: 'presentation', title: 'Kickoff' } as Artifact;
  const files = {
    [DECK_PATH]: JSON.stringify({ v: 4, order: ['s1'], faces: { brand: { family: 'Brand', src: 'assets/brand.woff2' } } }),
    [slidePath('s1')]: '<section id="s1" style="background:url(assets/bg.png) center / cover"><img id="logo" src="assets/logo.png" alt="Logo"><h1 id="t" style="background:url(assets/gold.png); background-clip:text; -webkit-text-fill-color:transparent">Gold</h1></section>',
  };
  const listed = ['brand.woff2', 'bg.png', 'logo.png', 'gold.png', 'unused.png'].map((name) => ({ ref: `assets/${name}`, name, mime: 'application/octet-stream', size: 1 }));
  const bytesOf = (ref: string) => new TextEncoder().encode(ref);

  it('copies every referenced asset (picture, CSS background, face) and no other, reading none while it writes', () => {
    const doc = newDoc();
    publishDeck(doc, {}, files, false);
    const reads: string[] = [];
    const readAsset = (ref: string) => {
      reads.push(ref);
      return bytesOf(ref);
    };
    const out = presentationMirrorWriter(() => null)({ artifact: ARTIFACT, doc, assets: listed, readAsset }).files;
    const slug = mirrorSlug(ARTIFACT);
    const copies = Object.keys(out).filter((path) => path.startsWith(`${slug}/assets/`)).sort();
    expect(copies).toEqual(['bg.png', 'brand.woff2', 'gold.png', 'logo.png'].map((name) => `${slug}/assets/${name}`));
    expect(reads).toEqual([]);
    const copy = out[`${slug}/assets/logo.png`];
    expect(isMirrorCopy(copy)).toBe(true);
    expect(new TextDecoder().decode((copy as MirrorCopy).read())).toBe('assets/logo.png');
    // the references are the deck root's, which the folder is
    expect(out[`${slug}/slides/s1.html`]).toContain('src="assets/logo.png"');
    expect(out[`${slug}/slides/s1.html`]).toContain('url(assets/bg.png)');
    expect((JSON.parse(out[`${slug}/deck.json`] as string) as { faces: Record<string, { src: string }> }).faces.brand!.src).toBe('assets/brand.woff2');
  });

  // P4-B2 D19: a Google Fonts face the host fetched is its saved files and their licence, copied beside the slides
  it('copies a fetched face’s files and its licence; a refused face copies nothing', () => {
    const doc = newDoc();
    publishDeck(doc, {}, files, false);
    transact(doc, () => {
      Y.setDeckEntry(doc, 'faces', 'lora', loraFace() as Y.Json);
      Y.setDeckEntry(doc, 'faces', 'roboto-slab', robotoSlabFace() as Y.Json);
    });
    const gf = [...LORA_FILES.map((file) => file.src), LORA_LICENCE, 'assets/gf-robotoslab-400.woff2'].map((ref) => ({ ref, name: ref.slice('assets/'.length), mime: 'application/octet-stream', size: 1 }));
    const out = presentationMirrorWriter(() => null)({ artifact: ARTIFACT, doc, assets: [...listed, ...gf], readAsset: bytesOf }).files;
    const slug = mirrorSlug(ARTIFACT);
    const copies = Object.keys(out).filter((path) => path.startsWith(`${slug}/assets/gf-`)).sort();
    expect(copies).toEqual([...LORA_FILES.map((file) => file.src), LORA_LICENCE].map((ref) => `${slug}/${ref}`).sort());
  });
});
