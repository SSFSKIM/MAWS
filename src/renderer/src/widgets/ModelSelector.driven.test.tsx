// The model menu of a session a terminal holds, over the catalog its bridge really sends (ten aliases, no names) and the
// machine's list. The menu reads as a session MAWS runs has it, checks the model the terminal runs, says the window in
// force and never the most a model can hold, and claims nothing about auto mode that nobody reported.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Catalog } from 'desk-hub/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { applyLaneAState, noteLaneAReading, resetLaneAStore } from '../stores/lane-a';
import { modelRows } from '../session/controls/lane-a';
import { MODEL, SELECTOR } from './copy';
import { modelSelector } from './ModelSelector';

// `spikes/protocol-probe/fixtures/uxwave/bg-move/others/run.json`'s catalog
const models = { options: ['default', 'sonnet', 'opus', 'haiku', 'fable', 'best', 'sonnet[1m]', 'opus[1m]', 'fable[1m]', 'opusplan'], aliases: { sonnet: 'claude-sonnet-5-6[1m]', opus: 'claude-opus-5-6[1m]', haiku: 'claude-haiku-5-5' } };
const options = modelRows({ models } as unknown as Catalog, [
  { value: 'opus', displayName: 'Opus 5.6', resolvedModel: 'claude-opus-5-6', supportsEffort: true, effectiveWindow: 400_000 },
  { value: 'sonnet', displayName: 'Sonnet 5.6', resolvedModel: 'claude-sonnet-5-6', supportsEffort: true, effectiveWindow: 400_000 },
  { value: 'haiku', displayName: 'Haiku 5.5', resolvedModel: 'claude-haiku-5-5', supportsEffort: true },
  { value: 'claude/vendor/some-model[1m]', displayName: 'Some Model (Vendor)', resolvedModel: 'claude/vendor/some-model[1m]', description: '1M context · Uses your own key', supportsEffort: true },
]);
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

const rows = () => screen.getAllByRole('menuitemradio');
it('lists a terminal session’s models by their names, the one it runs checked, with no auto-mode claim', () => {
  act(() => applyLaneAState(APP, laneAState(APP, { model: 'claude-opus-5-6' })));
  open();
  expect(rows().map((row) => row.querySelector('.font-medium')?.textContent)).toEqual(['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5', 'Some Model (Vendor)']);
  expect(rows().filter((row) => row.getAttribute('aria-checked') === 'true').map((row) => row.querySelector('.font-medium')?.textContent)).toEqual(['Opus 5.6']);
  expect(screen.queryByText(MODEL.cannotHoldAuto)).toBeNull();
  expect(screen.getByText(SELECTOR.terminalOnly)).toBeTruthy();
});

it('says the window in force: the engine’s for the model it runs, the settings’ for the others, and nothing where neither is known', () => {
  act(() => {
    applyLaneAState(APP, laneAState(APP, { model: 'claude-opus-5-6' }));
    const answer = { categories: [], totalTokens: 90_000, maxTokens: 300_000, percentage: 30, autoCompactThreshold: 267_000, isAutoCompactEnabled: true, model: 'claude-opus-5-6' };
    noteLaneAReading(APP, { answer, of: null });
  });
  open();
  expect(rows().map((row) => row.querySelector('[title^="Context window"]')?.textContent ?? null)).toEqual(['300k', '400k', null, null]);
  expect(screen.queryByText(/1M/)).toBeNull();
  expect(screen.getByText('Uses your own key')).toBeTruthy();
});
