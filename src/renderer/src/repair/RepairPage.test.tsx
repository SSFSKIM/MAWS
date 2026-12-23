// The repair window's page (P5 O15 M2, docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, acceptance 2,
// Interfaces §B): each button's action, the first the default; the actions disabled while an attempt runs, which the page
// says; each change of state drawn.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { RepairAction, RepairBridge, RepairKind, RepairState } from '@shared/repair';
import { RepairPage } from './RepairPage';

afterEach(cleanup);

function bridge(initial: RepairState) {
  let listener: ((state: RepairState) => void) | null = null;
  const acted: RepairAction[] = [];
  const fake: RepairBridge = {
    state: async () => initial,
    onState: (next) => ((listener = next), () => (listener = null)),
    act: (action) => void acted.push(action),
  };
  return { fake, acted, push: (state: RepairState) => act(() => listener?.(state)) };
}
const state = (kind: RepairKind, over: Partial<RepairState> = {}): RepairState => ({ kind, why: 'launchctl kickstart failed (1): Operation not permitted', packaged: true, attempting: false, log: null, ...over });
const shown = async (s: RepairState) => {
  const b = bridge(s);
  render(<RepairPage bridge={b.fake} />);
  await screen.findByRole('heading');
  return b;
};

describe('the repair page', () => {
  it('acts each button’s action, the first the default', async () => {
    const b = await shown(state('not-loaded', { packaged: false }));
    expect(document.activeElement?.textContent).toBe('Open Login Items…');
    for (const button of screen.getAllByRole('button')) act(() => button.click());
    expect(b.acted).toEqual(['open-login-items', 'retry', 'quit']);
  });

  it('while an attempt runs: says Starting… and disables every action; each change of state is drawn', async () => {
    const b = await shown(state('not-loaded', { packaged: false }));
    b.push(state('not-loaded', { packaged: false, attempting: true }));
    expect(screen.getByRole('status').textContent).toBe('Starting…'); // the word cut (C168)
    expect(screen.getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    b.push(state('not-started', { packaged: false, why: 'no welcome' }));
    expect(screen.getByRole('heading').textContent).toBe("MAWS's machine daemon did not start");
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getAllByRole('button').some((button) => (button as HTMLButtonElement).disabled)).toBe(false);
  });
});
