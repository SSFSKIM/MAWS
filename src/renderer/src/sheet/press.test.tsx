// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M2): the components over the
// set at version 4, whose reader this build's is. The pin's loader reads every case's `show.*`, the ten new in version 4
// among them; a press's line that waits is drawn as a queued line of its `by` is today, and its outcome as any other.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetModel } from '@shared/sheet/model';
import { lineError } from '@shared/sheet/read';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, type SheetMemory } from './memory';
import { SessionSheet } from './SessionSheet';
import { fixtureHost } from './test-support/fixture-host';
import { PIN_CASES, pinModel } from './test-support/pin';

afterEach(cleanup);

const CASES = import.meta.glob<string>('../../../../test/fixtures/sheet/set/fixtures/*/case.json', { query: '?raw', import: 'default', eager: true });
const SHOWS = import.meta.glob<string>('../../../../test/fixtures/sheet/set/fixtures/*/show.*.json', { query: '?raw', import: 'default', eager: true });
const EARLIERS = import.meta.glob<string>('../../../../test/fixtures/sheet/set/fixtures/*/earlier.*.json', { query: '?raw', import: 'default', eager: true });
const VERSION_6_CASES = ['mixed-video', 'video', 'video-closed', 'video-revised']; // a reader of version 5 computes their earlier.*
const nameOf = (path: string): string => /\/fixtures\/([^/]+)\/[^/]+$/.exec(path)![1]!;

describe('the pin’s loader at version 4', () => {
  it('loads every case of the set', () => {
    expect(PIN_CASES.map((entry) => entry.name)).toEqual(Object.keys(CASES).map(nameOf).sort());
  });

  it('models every case by its show.*, a dismissal’s stale among them, and a case of version 6 by its earlier.*', () => {
    for (const [path, raw] of Object.entries(SHOWS)) {
      const side = /show\.(before|after)\.json$/.exec(path)![1] as 'before' | 'after';
      const earlier = path.replace(/show\.(before|after)\.json$/, `earlier.${side}.json`);
      expect(pinModel(nameOf(path), side), path).toEqual(JSON.parse(VERSION_6_CASES.includes(nameOf(path)) ? EARLIERS[earlier]! : raw));
    }
    expect(pinModel('press-stale', 'after')!.sent.map((entry) => [entry.key, entry.kind, entry.state])).toEqual([
      ['desk-3201a001', 'answer', 'stale'],
      ['desk-3201d002', 'dismiss', 'stale'],
      ['maws-3201a003', 'answer', 'stale'],
      ['maws-3201d004', 'dismiss', 'stale'],
    ]);
  });
});

// A consumer that keeps the sheet's memory, as a store does
function Sheet({ model, host, live = false }: { model: SheetModel; host: ReturnType<typeof fixtureHost>; live?: boolean }) {
  const [memory, setMemory] = useState<SheetMemory>(EMPTY_MEMORY);
  return <SessionSheet model={model} memory={memory} onMemory={setMemory} host={host} live={live} />;
}
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const ids = (selector: string, name: string) => [...document.querySelectorAll(selector)].map((element) => element.getAttribute(name));

describe('a press’s answer, drawn and answered by the components (press-answer-applied)', () => {
  it('before: its question reads queued as any queued line does, and the other question is answered as before', async () => {
    const host = fixtureHost();
    render(<Sheet model={pinModel('press-answer-applied', 'before')!} host={host} />);
    expect(ids('[data-sheet-question]', 'data-sheet-question')).toEqual(['q1', 'q2']);
    expect(within(cardOf('q1')).getByText(SHEET_WORDS.queuedStopped)).toBeTruthy(); // the press's line in the press file, waiting
    fireEvent.click(within(cardOf('q2')).getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(host.sent).toHaveLength(1));
    const [line] = host.sent[0]!.lines;
    expect(line).toMatchObject({ kind: 'answer', id: 'q2', revision: 1, picks: ['Yes'], by: 'maws' });
    expect(lineError(line)).toBeNull();
  });

  it('after: the outcome reads accepted and not yet delivered, and its question is no longer open', () => {
    render(<Sheet model={pinModel('press-answer-applied', 'after')!} host={fixtureHost()} />);
    expect(ids('[data-sheet-question]', 'data-sheet-question')).toEqual(['q2']);
    expect(ids('[data-sheet-outcome]', 'data-sheet-outcome')).toEqual(['q1']);
    expect(document.querySelector('[data-sheet-outcome="q1"]')!.textContent).toContain(SHEET_WORDS.accepted);
  });
});

describe('a record a press made stale (press-stale), drawn by the components', () => {
  it('after: the question stands open at its new revision, with nothing queued on it', () => {
    render(<Sheet model={pinModel('press-stale', 'after')!} host={fixtureHost()} />);
    expect(ids('[data-sheet-question]', 'data-sheet-question')).toEqual(['q1']);
    expect(within(cardOf('q1')).queryByText(SHEET_WORDS.queuedStopped)).toBeNull();
    expect(within(cardOf('q1')).queryByText(SHEET_WORDS.queued)).toBeNull();
  });
});
