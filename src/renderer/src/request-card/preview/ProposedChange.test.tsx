// The proposed change of a file prompt as the card draws it (UX wave U1a, §I): "Show all" lifts the cap and
// `EditDiff`'s own budget, so every line of the change can be read whole. Its lines, path and capped height as drawn are
// file-change-card.test.tsx's, tools.test.ts's and e2e/requests.spec.ts's.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../../test/support/machine';
import type { Hunk } from '../../transcript/model/rows';
import { permission } from '../test-requests';
import { ProposedChange } from './ProposedChange';

const APP = at('app-proposed' as AppSessionId);
const BUDGET = 64 * 1024; // EditDiff's own bound on line text (TRUNCATE_OVER)

afterEach(cleanup);

const write = permission({ toolName: 'Write', displayName: 'Write', input: { file_path: '/work/proj/src/list.txt', content: 'gamma' } });
const added = (lines: string[]): Hunk => ({ oldStart: 1, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => `+${l}`) });
const draw = (lines: string[]) => render(<ProposedChange request={write} proposed={{ kind: 'diff', change: 'create', hunks: [added(lines)] }} appSessionId={APP} />);
const diffLines = () => document.querySelectorAll('[data-diff]');
const omitted = () => document.querySelector('[data-omitted]');
const showAll = () => screen.queryByRole('button', { name: 'Show all' });

describe('the diff', () => {
  it('a change past EditDiff’s budget leaves lines out while collapsed, and holds every line after "Show all"', async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `${i} ${'x'.repeat(1000)}`);
    draw(lines);
    await screen.findByText(/^0 x/);
    expect(omitted()).not.toBeNull();
    expect(diffLines().length).toBeLessThan(100);
    await userEvent.setup().click(showAll()!);
    expect(omitted()).toBeNull();
    expect([...diffLines()].map((line) => line.lastElementChild!.textContent)).toEqual(lines);
    expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy();
  });

  it('a line longer than the budget is cut while collapsed and whole after "Show all"', async () => {
    const long = `start ${'y'.repeat(BUDGET + 10_000)} end`;
    draw(['before', long, 'after']);
    await screen.findByText('before');
    const text = () => diffLines()[1]!.lastElementChild!.textContent!;
    expect(text().length).toBeLessThan(long.length);
    await userEvent.setup().click(showAll()!);
    expect(text()).toBe(long);
    expect(omitted()).toBeNull();
  });
});
