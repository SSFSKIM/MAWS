// The question sheet's C10 in MAWS (doperpowers' docs/doperpowers/plans/2026-12-03-question-sheet-c10-press.md, M3,
// §W10's row 7, §W11): the components of before C10 over the set at version 4. The pin's loader takes a case's
// `earlier.<side>.json` in place of its `show.*`, which a later reader printed; and a record that holds a press's
// answer, queued and then pending, is drawn and answered as any other.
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
const EARLIER = import.meta.glob<string>('../../../../test/fixtures/sheet/set/fixtures/*/earlier.*.json', { query: '?raw', import: 'default', eager: true });
const nameOf = (path: string): string => /\/fixtures\/([^/]+)\/[^/]+$/.exec(path)![1]!;

describe('the pin’s loader from version 4', () => {
  it('loads every case of the set', () => {
    expect(PIN_CASES.map((entry) => entry.name)).toEqual(Object.keys(CASES).map(nameOf).sort());
  });

  it('models a case that publishes earlier.* by those files, never by its show.*', () => {
    const earlier = Object.entries(EARLIER);
    expect(new Set(earlier.map(([path]) => nameOf(path))).size).toBe(12); // version 4's ten and version 5's two (the question sheet's C9, M1)
    for (const [path, raw] of earlier) {
      const side = /earlier\.(before|after)\.json$/.exec(path)![1] as 'before' | 'after';
      expect(pinModel(nameOf(path), side), path).toEqual(JSON.parse(raw));
    }
    // press-stale's show.after.json lists the two dismissals' `stale`, which this build's model cannot hold
    expect(pinModel('press-stale', 'after')!.sent.map((entry) => [entry.key, entry.kind, entry.state])).toEqual([
      ['desk-3201a001', 'answer', 'stale'],
      ['maws-3201a003', 'answer', 'stale'],
    ]);
  });
});

// A consumer that keeps the sheet's memory, as a store does
function Sheet({ model, host }: { model: SheetModel; host: ReturnType<typeof fixtureHost> }) {
  const [memory, setMemory] = useState<SheetMemory>(EMPTY_MEMORY);
  return <SessionSheet model={model} memory={memory} onMemory={setMemory} host={host} live={false} />;
}
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`)!;
const ids = (selector: string, name: string) => [...document.querySelectorAll(selector)].map((element) => element.getAttribute(name));

describe('a press’s answer, drawn and answered by the components of before C10 (press-answer-applied)', () => {
  it('before: its question reads open and answerable, and a Send makes a line the line’s check passes', async () => {
    const host = fixtureHost();
    render(<Sheet model={pinModel('press-answer-applied', 'before')!} host={host} />);
    expect(ids('[data-sheet-question]', 'data-sheet-question')).toEqual(['q1', 'q2']);
    expect(within(cardOf('q1')).queryByText(/^Queued/)).toBeNull(); // the press's line in the press file is not listed
    fireEvent.click(within(cardOf('q1')).getByRole('radio', { name: 'Passkeys' }));
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(host.sent).toHaveLength(1));
    const [line] = host.sent[0]!.lines;
    expect(line).toMatchObject({ kind: 'answer', id: 'q1', revision: 1, picks: ['Passkeys'], by: 'maws' });
    expect(lineError(line)).toBeNull();
  });

  it('after: the outcome reads accepted and not yet delivered, and its question is no longer open', () => {
    render(<Sheet model={pinModel('press-answer-applied', 'after')!} host={fixtureHost()} />);
    expect(ids('[data-sheet-question]', 'data-sheet-question')).toEqual(['q2']);
    expect(ids('[data-sheet-outcome]', 'data-sheet-outcome')).toEqual(['q1']);
    expect(document.querySelector('[data-sheet-outcome="q1"]')!.textContent).toContain(SHEET_WORDS.accepted);
  });
});
