// The word cut in the slides editor (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M5 task 3; editors.md): the
// notes field, which carries no placeholder (G436 to G438), takes the caret when it opens. Happy-dom over a replica, as
// the editor's own suite.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { newDoc, transact, type Doc } from '../../yjs';
import { importSlide, setNotes, writeDeckKeys } from '../model';
import { loadSlide } from '../parse';
import { DeckEditor } from './DeckEditor';
import { DeckSession } from './session';

const SLIDE = (id: string) => `<section id="${id}" style="background:#ffffff"><h2 id="t${id}" style="font-size:64px">Slide ${id}</h2><p id="p${id}" style="position:absolute; left:100px; top:400px; width:400px; height:100px">Body ${id}</p></section>`;

function deck(ids: string[]): Doc {
  const doc = newDoc();
  transact(doc, () => {
    writeDeckKeys(doc, { v: 4, title: 'Q3', order: ids });
    ids.forEach((id, i) => {
      const l = loadSlide(SLIDE(id));
      if (!l.ok) throw new Error('fixture');
      importSlide(doc, l.slide, `a${i}`);
    });
  });
  return doc;
}

function mount(doc: Doc) {
  const session = new DeckSession(doc, 0);
  const utils = render(<DeckEditor session={session} assetUrl={() => null} system={null} readOnly={false} commentAuthor={{ actor: { kind: 'human' }, now: () => 1_000 }} />);
  return { doc, session, ...utils };
}

afterEach(cleanup);

describe('the notes (G436 to G438)', () => {
  // the pair review (G436): with no placeholder, opening must visibly open something; the field takes the caret, after
  // the notes it holds
  it('opening the notes puts the caret in the field, after its text; a field already open at mount takes no focus', () => {
    const doc = deck(['a']);
    setNotes(doc, 'a', 'Mention the Q3 numbers');
    const { session } = mount(doc);
    const disclosure = screen.getByRole('button', { name: 'Speaker notes' });
    fireEvent.click(disclosure);
    const field = screen.getByRole('textbox', { name: 'Speaker notes' }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([22, 22]);
    fireEvent.click(disclosure);
    expect(session.snapshot().notesOpen).toBe(false);
    cleanup();
    const reopened = new DeckSession(doc, 0);
    reopened.setNotesOpen(true);
    render(<DeckEditor session={reopened} assetUrl={() => null} system={null} readOnly={false} commentAuthor={{ actor: { kind: 'human' }, now: () => 1_000 }} />);
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'Speaker notes' }));
  });
});
