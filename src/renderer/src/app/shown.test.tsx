// perf-under-load M7 (board 951; Interfaces §H): `useShown` is false under a host that covers or collapses its surface,
// and everywhere while the document is hidden.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ShownProvider, useHoldsWhileShown, useShown } from './shown';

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
