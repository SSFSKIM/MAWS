// One scrim for every modal layer (UX wave U11a, M3; board 523; the execution document's Interfaces §E): a sheet or a dialog
// dims the window with `SCRIM`, and where layers stack only the top one's backdrop paints, so the window behind is dimmed
// once however many are open. The top layer is the one mounted last; one that leaves hands the paint back to the layer
// under it. `Sheet` and the hand-drawn dialogs take their backdrop from here (`Backdrop` through Radix's `asChild`).
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useScrim } from './scrim';
import { SCRIM } from './ui';

const CLEAR = 'bg-transparent';

function Layer({ name }: { name: string }) {
  return <div data-layer={name} className={useScrim()} />;
}
/** The layers in the order they opened; each mounts in its own commit, as one dialog opens over another. */
function Layers({ open }: { open: readonly string[] }) {
  return open.map((name) => <Layer key={name} name={name} />);
}
const paint = (name: string) => document.querySelector(`[data-layer="${name}"]`)!.className;
const painting = () => [...document.querySelectorAll('[data-layer]')].filter((el) => el.className === SCRIM).map((el) => el.getAttribute('data-layer'));

afterEach(cleanup);

describe('useScrim', () => {
  it('paints only the top of three, and hands the paint down as each leaves', () => {
    const view = render(<Layers open={['a']} />);
    view.rerender(<Layers open={['a', 'b']} />);
    view.rerender(<Layers open={['a', 'b', 'c']} />);
    expect(painting()).toEqual(['c']);
    view.rerender(<Layers open={['a', 'b']} />);
    expect(painting()).toEqual(['b']);
    view.rerender(<Layers open={['a']} />);
    expect(painting()).toEqual(['a']);
  });

  it('keeps the top painting when a layer under it leaves first', () => {
    const view = render(<Layers open={['a']} />);
    view.rerender(<Layers open={['a', 'b']} />);
    view.rerender(<Layers open={['a', 'b', 'c']} />);
    view.rerender(<Layers open={['a', 'c']} />);
    expect([paint('a'), paint('c')]).toEqual([CLEAR, SCRIM]);
  });
});
