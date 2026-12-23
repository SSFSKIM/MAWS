// `/complete` and `/snooze [time]` in the composer: the act once, nothing drawn; and what changes nothing says so.
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { applyArchive, applyComplete, ArchiveWidget, applySnooze, CompleteWidget, NOTHING_CHANGED, SnoozeWidget } from './TriageWidgets';

const acts = vi.hoisted(() => ({ archive: vi.fn(), complete: vi.fn(), snooze: vi.fn() }));
vi.mock('../triage/acts', () => acts);

const ID = at('one' as AppSessionId);
const told = () => useNotices.getState().notices.map((notice) => notice.text);
beforeEach(() => {
  resetShellStores();
  useNotices.setState({ notices: [] });
  useSessions.setState({ records: new Map([[ID, record(ID)]]) });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('picked, or typed bare', () => {
  it.each([[CompleteWidget, () => expect(acts.complete).toHaveBeenCalledExactlyOnceWith(ID)], [SnoozeWidget, () => expect(acts.snooze).toHaveBeenCalledExactlyOnceWith(ID, null)], [ArchiveWidget, () => expect(acts.archive).toHaveBeenCalledExactlyOnceWith(ID)]])('acts once and closes', (Widget, acted) => {
    const close = vi.fn();
    const { rerender, container } = render(<Widget appSessionId={ID} args="" close={close} />);
    rerender(<Widget appSessionId={ID} args="" close={close} />);
    acted();
    expect(close).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe('');
  });
});

describe('typed with words', () => {
  it('snoozes until the time said', async () => {
    const before = Date.now();
    await expect(applySnooze(ID, '2h')).resolves.toBe(true);
    const until = acts.snooze.mock.calls[0]![1] as number;
    expect(until - before).toBeGreaterThanOrEqual(7_200_000);
    expect(until - before).toBeLessThan(7_260_000);
  });

  it('changes nothing for a time it cannot read, and gives examples', async () => {
    await expect(applySnooze(ID, 'someday')).resolves.toBe(true);
    expect(acts.snooze).not.toHaveBeenCalled();
    expect(told()).toEqual([NOTHING_CHANGED.time('someday')]);
  });

  it('completes nothing when words follow', async () => {
    await applyComplete(ID, 'the tests first');
    expect(acts.complete).not.toHaveBeenCalled();
    expect(told()).toEqual([NOTHING_CHANGED.completeTakesNothing]);
  });

  it('archives nothing when words follow', async () => {
    await applyArchive(ID, 'the old notes');
    expect(acts.archive).not.toHaveBeenCalled();
    expect(told()).toEqual([NOTHING_CHANGED.archiveTakesNothing]);
  });

  it('applies nothing once the editor stopped waiting', async () => {
    await expect(applyComplete(ID, '', AbortSignal.abort())).resolves.toBe(false);
    expect(acts.complete).not.toHaveBeenCalled();
  });
});

it('says that a chat not started yet has nothing to put away', () => {
  render(<CompleteWidget appSessionId={at('unstarted' as AppSessionId)} args="" close={() => {}} />);
  expect(acts.complete).not.toHaveBeenCalled();
  expect(told()).toEqual([NOTHING_CHANGED.notStarted]);
});
