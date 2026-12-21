// The model menu of a session a terminal holds, over the catalog its bridge really sends: ten aliases, no display names
// and no capabilities. The menu reads as names, and claims nothing about auto mode that nobody reported.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Catalog } from 'desk-hub/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { modelRows } from '../session/controls/lane-a';
import { MODEL, SELECTOR } from './copy';
import { modelSelector } from './ModelSelector';

// `spikes/protocol-probe/fixtures/uxwave/bg-move/others/run.json`'s catalog
const models = { options: ['default', 'sonnet', 'opus', 'haiku', 'fable', 'best', 'sonnet[1m]', 'opus[1m]', 'fable[1m]', 'opusplan'], aliases: { sonnet: null, opus: null, haiku: null } };
const options = modelRows({ models } as unknown as Catalog);
vi.mock('../session/controls/controls-for', () => ({
  useSessionControls: () => ({
    turn: () => ({ running: false }),
    bindings: () => ({ model: { value: { model: null, effort: null }, options, disabled: null, set: () => Promise.resolve({ ok: true }) } }),
  }),
}));

const APP = at('app-terminal') as AppSessionId;
function open() {
  const Selector = modelSelector('model');
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Selector appSessionId={APP} args="" close={() => {}} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  resetLaneAStore();
});

it('shows the effort the terminal runs at, with nothing to reset while MAWS has set none', () => {
  act(() => applyLaneAState(APP, laneAState(APP, { model: 'claude-opus-5-5[1m]', effort: 'high' })));
  open();
  expect(document.querySelector('[data-effort-title]')?.textContent).toBe('High');
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toMatch(/^High/);
  expect((screen.getByRole('button', { name: SELECTOR.reset }) as HTMLButtonElement).disabled).toBe(true);
});

it('lists a terminal session’s models by name, with no auto-mode claim', () => {
  open();
  const names = screen.getAllByRole('menuitemradio').map((row) => row.querySelector('.font-medium')?.textContent);
  expect(names).toEqual(['Sonnet', 'Opus', 'Haiku', 'Fable', 'Best', 'Sonnet (1M context)', 'Opus (1M context)', 'Fable (1M context)', 'Opus for planning']);
  expect(screen.getByText('Opus in plan mode, Sonnet otherwise')).toBeTruthy();
  expect(screen.queryByText(MODEL.cannotHoldAuto)).toBeNull();
  expect(screen.getByText(SELECTOR.terminalOnly)).toBeTruthy();
});
