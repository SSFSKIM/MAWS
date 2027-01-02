// The sessions of a machine that have something on their sheet (the C3 plan's §G, "The overview"; C4's `/`): what needs the
// person, the running and the stopped each under its heading, and the rest folded; a row a real anchor where the host
// gives an address, its Dismiss beside it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetSummary } from '@shared/sheet/model';
import { SheetOverview } from './SheetOverview';

afterEach(cleanup);
const summary = (session: string, extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session, appSessionId: null, title: null, live: true, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false, ...extra,
});
const RUNNING = summary('5eed0000-0000-4000-8000-0000000000a1', { title: 'Winter timetable import', open: 3, oldestAskedAt: new Date(Date.now() - 5 * 60_000).toISOString().replace(/\.\d+Z$/, '.000Z') });
const STOPPED = summary('5eed0000-0000-4000-8000-0000000000a2', { title: 'Fare table cleanup', live: false, open: 2, queued: 1 });
const UNKNOWN = summary('5eed0000-0000-4000-8000-0000000000a3', { live: null });
const SETTLED = summary('5eed0000-0000-4000-8000-0000000000a8', { title: 'Pier survey', live: false, open: 0, hidden: 4 });
const NOTHING = summary('5eed0000-0000-4000-8000-0000000000a4', { open: 0 });

describe('SheetOverview', () => {
  it('lists what needs the person, a session nothing is known of under no heading, and folds away what it does not', () => {
    render(<SheetOverview sessions={[STOPPED, RUNNING, UNKNOWN, SETTLED, NOTHING]} onOpen={() => {}} />);
    const of = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('listitem').map((row) => row.getAttribute('data-sheet-session'));
    expect([of('Questions'), of('Running'), of('Stopped')]).toEqual([[UNKNOWN.session], [RUNNING.session], [STOPPED.session]]);
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Running', 'Stopped']);
    expect(screen.queryByText('Pier survey')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Answered or dismissed (1)' }));
    expect(screen.getByRole('button', { name: /Pier survey/ }).textContent).toContain('4 dismissed · not picked up yet');
  });

  it('draws each row as a real anchor with the href hrefOf gives, still opening through onOpen on a plain click', () => {
    const onOpen = vi.fn();
    render(<SheetOverview sessions={[RUNNING, STOPPED]} onOpen={onOpen} hrefOf={(session) => `/s/${session}`} />);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`/s/${RUNNING.session}`, `/s/${STOPPED.session}`]);
    expect(fireEvent.click(links[0])).toBe(false); // default prevented: the page routes through onOpen
    expect(onOpen).toHaveBeenCalledWith(RUNNING.session);
    expect(fireEvent.click(links[1], { metaKey: true })).toBe(true); // a ⌘-click is the browser's
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('a row’s Dismiss', () => {
  const dismissed = () => vi.fn<() => Promise<string | null>>(async () => null);
  const draw = (ids: string[], send: () => Promise<string | null>) => <SheetOverview sessions={[{ ...RUNNING, open: ids.length }]} onOpen={() => {}} hrefOf={(session) => `/s/${session}`} dismissal={() => ({ ids, send })} />;

  it('is a button beside the link, one press for one question, and says where the row stands why it was not sent', async () => {
    const send = dismissed().mockResolvedValue('Not sent: the hub is away');
    render(draw(['q1'], send));
    const button = screen.getByRole('button', { name: 'Dismiss: Winter timetable import' });
    expect(button.closest('a')).toBeNull();
    await act(async () => fireEvent.click(button));
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Not sent: the hub is away');
    expect(screen.getByRole('button', { name: /^Dismiss:/ })).toBeTruthy();
  });

  it('takes a second press for several, which another question asked meanwhile, or a press elsewhere, takes back', async () => {
    const send = dismissed();
    const { rerender } = render(draw(['q1', 'q2'], send));
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss 2:/ }));
    fireEvent.pointerDown(document.body);
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss 2:/ }));
    rerender(draw(['q1', 'q2', 'q3'], send));
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss 3:/ }));
    expect(send).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(screen.getByRole('button', { name: /^Dismiss all 3\?:/ }), { key: 'Enter', repeat: true })).toBe(false); // one held down confirms nothing
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Dismiss all 3\?:/ })));
    expect(send).toHaveBeenCalledTimes(1);
    cleanup();
    render(draw(['q1', 'q2', 'q3'], send)); // the list left and come back to while it is being sent
    fireEvent.click(screen.getByRole('button', { name: /^Dismissing/ }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('hands the keyboard to the row beside it when its own leaves', () => {
    const rows = (sessions: SheetSummary[]) => <SheetOverview sessions={sessions} onOpen={() => {}} hrefOf={(session) => `/s/${session}`} dismissal={() => ({ ids: ['q1'], send: dismissed() })} />;
    const OTHER = { ...RUNNING, session: '5eed0000-0000-4000-8000-0000000000a9' };
    const { rerender } = render(rows([RUNNING, OTHER]));
    screen.getAllByRole('button', { name: /^Dismiss/ })[0]!.focus();
    rerender(rows([OTHER]));
    expect(document.activeElement?.getAttribute('href')).toBe(`/s/${OTHER.session}`);
  });
});

// The question sheet's C8 (N23): a record that fell back stays listed for its life, so it can be opened again, whether it
// holds answers not delivered or only a question withdrawn; an answer not delivered reads so and never as accepted.
describe('SheetOverview, a record that fell back (C8)', () => {
  const SUCCESSOR = '5eed0000-0000-4000-8000-0000000000a6';
  const NOT_DELIVERED = summary('5eed0000-0000-4000-8000-0000000000a5', { open: 0, pending: 1, notDelivered: 2, movedTo: SUCCESSOR });
  const WITHDRAWN_ALONE = summary('5eed0000-0000-4000-8000-0000000000a7', { open: 0, movedTo: SUCCESSOR });

  it('lists it with its answers not delivered apart from those accepted, or as its conversation moved alone, and opens it under its own session', () => {
    const onOpen = vi.fn();
    render(<SheetOverview sessions={[NOT_DELIVERED, WITHDRAWN_ALONE]} onOpen={onOpen} />);
    const row = (session: string) => document.querySelector<HTMLElement>(`[data-sheet-session="${session}"]`)!;
    expect(row(NOT_DELIVERED.session).textContent).toContain('1 accepted · 2 not delivered · conversation moved');
    fireEvent.click(screen.getByRole('button', { name: /^Answered or dismissed/ })); // nothing of it is left to answer
    expect(row(WITHDRAWN_ALONE.session).textContent).toContain('conversation moved');
    expect(row(WITHDRAWN_ALONE.session).textContent).not.toContain('accepted');
    fireEvent.click(within(row(WITHDRAWN_ALONE.session)).getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(WITHDRAWN_ALONE.session);
  });
});
