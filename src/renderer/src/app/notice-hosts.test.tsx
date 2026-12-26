import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { banner, toast, useNotices } from '../stores/notices';
import { TOAST_DURATION_MS, ToastHost } from './ToastHost';

beforeEach(() => useNotices.setState({ notices: [] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('toast host', () => {
  it('shows toasts at the shell’s corner with their actions, and a toast goes after six seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const open = vi.fn();
    render(<ToastHost />);
    act(() => {
      toast({ id: 'attention:1', level: 'warning', text: 'Charter + research needs you · Read docs/charter.md', actions: [{ label: 'Open session', run: open }], dismissible: true });
      banner({ level: 'info', text: 'a banner', actions: [], dismissible: true });
    });
    expect(screen.getByText('Charter + research needs you · Read docs/charter.md')).toBeTruthy();
    expect(screen.queryByText('a banner')).toBeNull();
    act(() => screen.getByRole('button', { name: 'Open session' }).click());
    expect(open).toHaveBeenCalledOnce();
    expect(useNotices.getState().notices.map((n) => n.kind)).toEqual(['banner']); // acting on a toast dismisses it
    act(() => toast({ level: 'info', text: 'goes by itself', actions: [], dismissible: true }));
    await act(async () => vi.advanceTimersByTime(TOAST_DURATION_MS + 500));
    expect(useNotices.getState().notices.map((n) => n.kind)).toEqual(['banner']);
  });
});
