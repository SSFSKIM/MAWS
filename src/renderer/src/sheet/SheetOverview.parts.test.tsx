// The overview across machines (the hosted store's H7, Z7, "The look" KS13, clause 11: docs/doperpowers/plans/
// 2026-12-06-hosted-store-h7-components.md): two machines that list one session id are two rows that open two
// addresses, a Mac's name only where there are two machines, a stub's row by its title, and the lines each part's copy
// says of itself.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetSummary } from '@shared/sheet/model';
import type { PartCopy } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';
import type { SheetPart } from './host';
import { SheetOverview } from './SheetOverview';

afterEach(cleanup);
const W = SHEET_WORDS.store;
const SESSION = '5eed0000-0000-4000-8000-0000000000b1';
const STUB = '5eed0000-0000-4000-8000-0000000000b2';
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const summary = (title: string, extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session: SESSION, appSessionId: null, title, live: true, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false, ...extra,
});
const copy = (extra: Partial<PartCopy> = {}): PartCopy => ({ listed: minutesAgo(1), heard: minutesAgo(1), gone: false, on: true, readOnly: false, set: 4, private: 0, ...extra });
const part = (ref: string, name: string, extra: Partial<SheetPart> = {}): SheetPart => ({ machine: { ref, name }, sessions: [summary(`${name}’s import`)], stubs: [], copy: copy(), ...extra });
const STUDIO = part('studio-0000000000a1', 'studio');
const LOFT = part('loft-00000000000000a2', 'loft');
const rows = () => [...document.querySelectorAll<HTMLElement>('li[data-sheet-session]')];

describe('SheetOverview with parts', () => {
  it('lists two machines’ sheets of one session id as two rows, each opening its own address', () => {
    const onOpen = vi.fn();
    render(<SheetOverview sessions={[]} parts={[STUDIO, LOFT]} onOpen={onOpen} hrefOf={(session, machine) => `/machines/${machine}/s/${session}`} />);
    expect(rows().map((row) => [row.getAttribute('data-sheet-machine'), row.getAttribute('data-sheet-session')])).toEqual([
      [STUDIO.machine.ref, SESSION],
      [LOFT.machine.ref, SESSION],
    ]);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`/machines/${STUDIO.machine.ref}/s/${SESSION}`, `/machines/${LOFT.machine.ref}/s/${SESSION}`]);
    fireEvent.click(links[1]!);
    expect(onOpen).toHaveBeenCalledWith(SESSION, LOFT.machine.ref);
  });

  it('names a row’s Mac only where there are two machines', () => {
    render(<SheetOverview sessions={[]} parts={[STUDIO, LOFT]} onOpen={() => {}} />);
    expect(rows().map((row) => row.querySelector('[data-sheet-mac]')?.textContent)).toEqual(['studio', 'loft']);
    cleanup();
    render(<SheetOverview sessions={[]} parts={[STUDIO]} onOpen={() => {}} />);
    expect(rows()).toHaveLength(1);
    expect(document.querySelector('[data-sheet-mac]')).toBeNull();
  });

  it('opens a row of a part by the record’s storage session, not its keeper (S18)', () => {
    const onOpen = vi.fn();
    const moved = part('studio-0000000000a1', 'studio', { sessions: [summary('Moved', { keeper: '5eed0000-0000-4000-8000-0000000000c9' })] });
    render(<SheetOverview sessions={[]} parts={[moved]} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /Moved/ }));
    expect(onOpen).toHaveBeenCalledWith(SESSION, moved.machine.ref);
  });

  it('lists a record too large to send by its title, opening by its address, and says so', () => {
    const onOpen = vi.fn();
    render(<SheetOverview sessions={[]} parts={[part('studio-0000000000a1', 'studio', { sessions: [], stubs: [{ session: STUB, title: 'Fare table cleanup' }] })]} onOpen={onOpen} />);
    const row = document.querySelector<HTMLElement>('li[data-sheet-stub]')!;
    expect(row.textContent).toContain('Fare table cleanup');
    expect(row.textContent).toContain('Too large to show here');
    expect(row.textContent).not.toContain('here.'); // a row's words, no sentence (ux-wave)
    fireEvent.click(within(row).getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(STUB, 'studio-0000000000a1');
  });

  it('says once at the head how old a part’s copy is where its machine last called an hour ago, and nothing for one that called a minute ago', () => {
    render(<SheetOverview sessions={[]} parts={[part('studio-0000000000a1', 'studio', { copy: copy({ heard: minutesAgo(60), listed: minutesAgo(120) }) }), part('loft-00000000000000a2', 'loft', { copy: copy({ heard: minutesAgo(1), listed: minutesAgo(600) }) })]} onOpen={() => {}} />);
    expect([...document.querySelectorAll('[data-sheet-overview-line="head"]')].map((line) => line.textContent)).toEqual(['studio · copy from 2h ago']);
    expect(rows().every((row) => !row.textContent?.includes('copy from'))).toBe(true);
  });

  it('shows a part’s exact copy time at a press of its line', () => {
    render(<SheetOverview sessions={[]} parts={[part('studio-0000000000a1', 'studio', { copy: copy({ heard: minutesAgo(60), listed: minutesAgo(120) }) })]} onOpen={() => {}} />);
    const line = screen.getByRole('button', { name: 'studio · copy from 2h ago' });
    fireEvent.click(line);
    expect(line.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-sheet-behind-exact]')!.textContent).toMatch(/\d/);
  });

  it('says at the head a part is off or dropped, and its private count at the foot', () => {
    render(
      <SheetOverview
        sessions={[]}
        parts={[part('studio-0000000000a1', 'studio', { copy: copy({ on: false, private: 2 }) }), part('loft-00000000000000a2', 'loft', { sessions: [], copy: copy({ gone: true, heard: null }) })]}
        onOpen={() => {}}
      />,
    );
    expect([...document.querySelectorAll('[data-sheet-overview-line="head"]')].map((line) => line.textContent)).toEqual([W.takesNone.off('studio'), W.takesNone.gone('loft')]);
    expect([...document.querySelectorAll('[data-sheet-overview-line="foot"]')].map((line) => line.textContent)).toEqual(['2 more on studio, from private sessions']);
  });

  it('says there is nothing, with a part’s private count beside it, where no part lists a sheet', () => {
    render(<SheetOverview sessions={[]} parts={[part('studio-0000000000a1', 'studio', { sessions: [], copy: copy({ private: 1 }) })]} onOpen={() => {}} />);
    expect(screen.getByText(SHEET_WORDS.overview.empty)).toBeTruthy();
    expect(screen.getByText('1 more on studio, from private sessions')).toBeTruthy();
  });

  it('reads parts in place of sessions, and a machine’s own overview hands onOpen the session alone, as before', () => {
    const onOpen = vi.fn();
    render(<SheetOverview sessions={[summary('Own')]} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /Own/ }));
    expect(onOpen.mock.calls).toEqual([[SESSION]]);
    cleanup();
    render(<SheetOverview sessions={[summary('Own')]} parts={[STUDIO]} onOpen={() => {}} />);
    expect(screen.queryByText('Own')).toBeNull();
    expect(screen.getByText('studio’s import')).toBeTruthy();
  });
});
