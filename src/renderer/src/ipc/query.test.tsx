import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCommand } from './query';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';

const answer = (result: unknown) => {
  window.maws = { localMachine: TEST_MACHINE, invoke: vi.fn(async () => result), on: vi.fn() } as unknown as typeof window.maws;
};

describe('useCommand', () => {
  afterEach(() => {
    delete (window as { maws?: unknown }).maws;
  });

  // P5 O6 M2 (OX2): a read names its machine; this machine's keeps the key it always had, another's is cached apart
  it('asks the machine its options name, keyed apart from the local machine’s read', async () => {
    answer({ ok: true, value: { settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const own = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const local = renderHook(() => useCommand('settings.get', undefined, undefined, { machine: TEST_MACHINE }), { wrapper: own });
    const other = renderHook(() => useCommand('settings.get', undefined, undefined, { machine: OTHER_MACHINE }), { wrapper: own });
    await waitFor(() => expect(local.result.current.isSuccess && other.result.current.isSuccess).toBe(true));
    expect(window.maws.invoke).toHaveBeenCalledWith('settings.get', undefined, TEST_MACHINE);
    expect(window.maws.invoke).toHaveBeenCalledWith('settings.get', undefined, OTHER_MACHINE);
    expect(client.getQueryCache().getAll().map((query) => query.queryKey)).toEqual([['maws', 'settings.get', undefined], ['maws', 'settings.get', undefined, { machine: OTHER_MACHINE }]]);
  });
});
