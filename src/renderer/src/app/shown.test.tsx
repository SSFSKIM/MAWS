// perf-under-load M7 (board 951; Interfaces §H): `useShown` is false under a host that covers or collapses its surface,
// and everywhere while the document is hidden.
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { create } from 'zustand';
import { afterEach, describe, expect, it } from 'vitest';
import { ShownProvider, useHoldsWhileShown, useSameWhileShown, useShown, useWhileShown } from './shown';

function Probe({ id }: { id: string }) {
  return <output data-testid={id}>{useShown() ? 'shown' : 'not shown'}</output>;
}

function setHidden(hidden: boolean) {
  if (hidden) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  } else delete (document as { hidden?: unknown }).hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  cleanup();
  delete (document as { hidden?: unknown }).hidden;
});

describe('useShown', () => {
  it('is true with no host and the document shown', () => {
    render(<Probe id="bare" />);
    expect(screen.getByTestId('bare').textContent).toBe('shown');
  });

  it('is false under a host that is not shown, whatever an inner host says', () => {
    render(
      <ShownProvider shown={false}>
        <Probe id="covered" />
        <ShownProvider shown>
          <Probe id="inner" />
        </ShownProvider>
      </ShownProvider>,
    );
    expect(screen.getByTestId('covered').textContent).toBe('not shown');
    expect(screen.getByTestId('inner').textContent).toBe('not shown');
  });

  it('follows the host and the document as they change', () => {
    const { rerender } = render(
      <ShownProvider shown>
        <Probe id="p" />
      </ShownProvider>,
    );
    expect(screen.getByTestId('p').textContent).toBe('shown');
    act(() => setHidden(true));
    expect(screen.getByTestId('p').textContent).toBe('not shown');
    act(() => setHidden(false));
    expect(screen.getByTestId('p').textContent).toBe('shown');
    rerender(
      <ShownProvider shown={false}>
        <Probe id="p" />
      </ShownProvider>,
    );
    expect(screen.getByTestId('p').textContent).toBe('not shown');
  });
});

describe('useHoldsWhileShown', () => {
  function Holder({ keys, log }: { keys: string[]; log: string[] }) {
    useHoldsWhileShown(keys, (key) => {
      log.push(`take ${key}`);
      return (keep) => void log.push(`${keep ? 'keep' : 'release'} ${key}`);
    });
    return null;
  }

  it('takes each key while shown, keeps on hiding, takes again on return, and gives back plainly what goes', () => {
    const log: string[] = [];
    const { rerender, unmount } = render(<ShownProvider shown><Holder keys={['a', 'b']} log={log} /></ShownProvider>);
    expect(log).toEqual(['take a', 'take b']);
    rerender(<ShownProvider shown={false}><Holder keys={['a', 'b']} log={log} /></ShownProvider>);
    expect(log.slice(2)).toEqual(['keep a', 'keep b']);
    rerender(<ShownProvider shown><Holder keys={['a', 'b']} log={log} /></ShownProvider>);
    expect(log.slice(4)).toEqual(['take a', 'release a', 'take b', 'release b']);
    rerender(<ShownProvider shown><Holder keys={['a']} log={log} /></ShownProvider>);
    expect(log.slice(8)).toEqual(['release b']);
    rerender(<ShownProvider shown={false}><Holder keys={['a', 'c']} log={log} /></ShownProvider>);
    expect(log.slice(9), 'a key added while hidden is not taken').toEqual(['keep a']);
    unmount();
    expect(log.slice(10)).toEqual(['release a']);
  });
});

// perf-under-load M7, review round 1 (finding 4): a store read that holds still while its surface is not shown
describe('useWhileShown', () => {
  const store = create<{ n: number; other: number }>(() => ({ n: 0, other: 0 }));
  let draws = 0;
  function Reader() {
    const n = useWhileShown(store, (s) => s.n);
    useEffect(() => void (draws += 1)); // after each of its commits
    return <output data-testid="n">{n}</output>;
  }

  it('reads the store while shown, draws nothing while hidden, and reads once when shown again', () => {
    store.setState({ n: 1, other: 0 });
    draws = 0;
    const reader = <Reader />;
    const { rerender } = render(<ShownProvider shown>{reader}</ShownProvider>);
    const n = () => screen.getByTestId('n').textContent;
    expect(n()).toBe('1');
    act(() => store.setState({ n: 2 }));
    expect(n()).toBe('2');
    act(() => store.setState({ other: 5 })); // what it does not select
    const shownDraws = draws;
    expect(shownDraws).toBe(2); // the mount and n's change
    rerender(<ShownProvider shown={false}>{reader}</ShownProvider>);
    const hiddenFrom = draws; // the hiding itself draws once (the context changes); nothing after
    act(() => store.setState({ n: 3 }));
    act(() => store.setState({ n: 4 }));
    expect(draws, 'nothing drawn while hidden').toBe(hiddenFrom);
    expect(n(), 'the last value shown stays').toBe('2');
    rerender(<ShownProvider shown>{reader}</ShownProvider>);
    expect(n()).toBe('4');
    expect(draws - hiddenFrom, 'one draw on return').toBe(1);
  });

  it('with useSameWhileShown, draws a list that was read again only when it says something else', () => {
    const lists = create<{ rows: { id: string }[] }>(() => ({ rows: [{ id: 'a' }] }));
    let drawn = 0;
    function List() {
      const rows = useSameWhileShown(lists, (s) => s.rows);
      useEffect(() => void (drawn += 1));
      return <output data-testid="rows">{rows.map((row) => row.id).join(' ')}</output>;
    }
    render(<List />);
    act(() => lists.setState({ rows: [{ id: 'a' }] }));
    expect(drawn, 'the same list read again').toBe(1);
    act(() => lists.setState({ rows: [{ id: 'a' }, { id: 'b' }] }));
    expect([screen.getByTestId('rows').textContent, drawn]).toEqual(['a b', 2]);
  });
});
