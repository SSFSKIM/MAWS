import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { boardItemId } from '@shared/attention/board-item';
import { digest, item, record } from '../../../../test/support/builders';
import { GlyphMark } from './GlyphMark';
import { glyphFor, listedGlyph, type Glyph } from './glyph';

afterEach(cleanup);

const at = '2026-09-28T10:00:00Z';
const task = item('s', 'async_input', at, { id: boardItemId('t1') });

function drawing(glyph: Glyph) {
  const { unmount } = render(<GlyphMark glyph={glyph} />);
  const mark = screen.getByRole('img', { name: glyph.label });
  const svg = mark.querySelector('svg[aria-hidden="true"]');
  expect(svg, glyph.label).not.toBeNull();
  expect(mark.textContent).toBe(glyph.char);
  expect(mark.classList.contains('animate-pulse')).toBe(glyph.pulse);
  if (glyph.pulse) expect(mark.classList.contains('motion-reduce:animate-none')).toBe(true);
  const art = svg!.innerHTML;
  unmount();
  return art;
}

it('keeps sessions distinguishable without colour or motion, even when the text-only marks coincide', () => {
  const statuses = [
    listedGlyph({ state: 'busy' }),
    glyphFor(record('s', { unread: true }), null, []),
    listedGlyph({ state: 'idle' }),
    listedGlyph({ state: 'done' }),
    listedGlyph({ state: 'failed' }),
    glyphFor(record('s', { holder: { kind: 'terminal', pid: 7 } }), null, []),
    glyphFor(record('s', { holder: { kind: 'self', contestedBy: { kind: 'terminal', pid: 7 } } }), null, []),
    listedGlyph({ state: 'idle' }, [task]),
    ...(['permission', 'question', 'plan', 'essential_unread', 'error'] as const).map((kind) => listedGlyph({ state: 'idle' }, [item('s', kind, at)])),
  ];
  expect(new Set(statuses.map(drawing)).size).toBe(statuses.length);
});

it('pulses the task itself mid-turn, not the working mark, and keeps Stopped paired with Done', () => {
  const busy = glyphFor(record('s'), digest('s', { phase: 'working' }), [task]);
  expect(busy.pulse).toBe(true);
  expect(drawing(busy)).toBe(drawing(listedGlyph({ state: 'idle' }, [task])));
  expect(drawing(listedGlyph({ state: 'stopped' }))).toBe(drawing(listedGlyph({ state: 'done' })));
});
