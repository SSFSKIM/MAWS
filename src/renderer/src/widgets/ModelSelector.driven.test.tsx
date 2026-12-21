// The model menu of a session a terminal holds, over the catalog its bridge really sends: ten aliases, no display names
// and no capabilities. The menu reads as names, and claims nothing about auto mode that nobody reported.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { Catalog } from 'desk-hub/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../test/support/machine';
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

afterEach(cleanup);

it('lists a terminal session’s models by name, with no auto-mode claim', () => {
  const Selector = modelSelector('model');
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Selector appSessionId={at('app-terminal') as AppSessionId} args="" close={() => {}} />
    </QueryClientProvider>,
  );
  const names = screen.getAllByRole('menuitemradio').map((row) => row.querySelector('.font-medium')?.textContent);
  expect(names).toEqual(['Sonnet', 'Opus', 'Haiku', 'Fable', 'Best', 'Sonnet (1M context)', 'Opus (1M context)', 'Fable (1M context)', 'Opus for planning']);
  expect(screen.getByText('Opus in plan mode, Sonnet otherwise')).toBeTruthy();
  expect(screen.queryByText(MODEL.cannotHoldAuto)).toBeNull();
  expect(screen.getByText(SELECTOR.terminalOnly)).toBeTruthy();
});
