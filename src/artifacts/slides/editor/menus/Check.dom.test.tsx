// The Check panel (P3-C M6's "Check against the design system") as the word cut leaves it (docs/doperpowers/specs/
// 2026-11-16-word-cut-design.md, M5 task 3): a system it cannot read or that has nothing to check settles in words, and
// neither is said while the deck's placement is still read.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DesignSystemHostContext } from '../../../design-system/apply';
import { writeSystem } from '../../../design-system/model';
import type { ArtifactHost, DocumentHandle } from '../../../host';
import { defaultSystem, HOUSE_KEY } from '../../../types/design_system/defaults';
import { newDoc, transact, type Doc } from '../../../yjs';
import { importSlide, writeDeckKeys } from '../../model';
import { loadSlide } from '../../parse';
import { DeckSession } from '../session';
import { CheckPanel } from './Check';

const PLANTED = `<section id="planted" style="background:var(--ds-color-bg); padding:128px"><div id="card" style="display:flex; flex-direction:column"><p id="loud" style="font-size:var(--ds-type-body-size); color:#ff0044">Red alert</p></div></section>`;
const CLEAN = `<section id="clean" style="background:var(--ds-color-bg); padding:128px"><h1 id="title" style="font-family:var(--ds-font-display); font-size:var(--ds-type-h1-size); color:var(--ds-color-text)">Air has mass</h1></section>`;

function deckOf(html: string): Doc {
  const doc = newDoc();
  transact(doc, () => {
    const loaded = loadSlide(html);
    if (!loaded.ok) throw new Error(loaded.held.reasons.join('; '));
    writeDeckKeys(doc, { v: 4, title: 'T', order: [loaded.slide.id] });
    importSlide(doc, loaded.slide, 'a0');
  });
  return doc;
}
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

afterEach(cleanup);

describe('the Check panel', () => {
  it('a system it cannot read settles in words, none at all is nothing to check', async () => {
    render(<CheckPanel session={new DeckSession(deckOf(CLEAN))} system={{ id: 'gone' }} />);
    await settle();
    expect(screen.getByRole('complementary', { name: 'Check design' }).textContent).toContain('Couldn’t read the design system');
    cleanup();
    render(<CheckPanel session={new DeckSession(deckOf(CLEAN))} system={null} />);
    expect(screen.getByRole('complementary', { name: 'Check design' }).textContent).toContain('Nothing to check');
  });

  // the whole-branch review's fix wave: a deck whose placement is not read yet has no system to check with, which is not
  // "no system": the panel waits quietly, and a read that failed settles in words, never a false empty
  it('waits while the deck’s placement is read and settles in words when that read fails; neither reads Nothing to check', () => {
    render(<CheckPanel session={new DeckSession(deckOf(CLEAN))} system={null} systemUnread="reading" />);
    const panel = () => screen.getByRole('complementary', { name: 'Check design' });
    expect(panel().textContent).toBe('Check'); // the title alone: neither note while it waits
    cleanup();
    render(<CheckPanel session={new DeckSession(deckOf(CLEAN))} system={null} systemUnread={{ failed: 'the library could not be read' }} />);
    expect(panel().textContent).toContain('Couldn’t read the design system');
  });

  // the whole-branch review's fix wave (G472): a law whose don'ts no check runs (untagged, or tagged with checks MAWS does
  // not have) has nothing to check, so it says so, never "No issues · 0 rules"; its don'ts are still listed to judge
  it('a law with no check to run reads Nothing to check, its don’ts still listed', async () => {
    const house = defaultSystem(HOUSE_KEY)!.files;
    const law = house['DESIGN.md']!;
    for (const [name, donts] of [['Untagged', law.replace(/ \[check: [^\]]+\]/g, '')], ['Unknown', law.replace(/\[check: [^\]]+\]/g, '[check: wobble]')]] as const) {
      const doc = newDoc();
      writeSystem(doc, { ...house, 'DESIGN.md': donts }, { route: 'derived', at: Date.UTC(2026, 10, 24) }, { name });
      const handle = { doc, state: () => ({ phase: 'live', synced: true, unsaved: 0, revision: 1, readOnly: false }), subscribe: () => () => {}, close: () => {} } as unknown as DocumentHandle;
      const host = { open: async () => handle, assetUrl: () => null } as unknown as ArtifactHost;
      render(
        <DesignSystemHostContext.Provider value={host}>
          <CheckPanel session={new DeckSession(deckOf(PLANTED))} system={{ id: name }} />
        </DesignSystemHostContext.Provider>,
      );
      await settle();
      const panel = screen.getByRole('complementary', { name: 'Check design' });
      expect(within(panel).getByRole('status').textContent, name).toBe('Nothing to check');
      expect(panel.querySelector('[data-violation]'), name).toBeNull();
      expect(within(panel).getAllByRole('heading', { level: 3 }).length, name).toBeGreaterThan(0); // By hand, or Unknown checks
      cleanup();
    }
  });
});
