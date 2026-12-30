import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { withOlderRows } from './older-rows';

const at = (minute: number) => `2026-12-30T10:0${minute}:00.000Z`;
const of = (seq: number) => ({ id: `app:L1:${seq}:0`, seq, at: at(seq) }) as unknown as SessionEvent;
const row = (minute: number) => ({ id: `app:side:${minute}`, seq: null, at: at(minute) }) as unknown as SessionEvent;
const page = (seqs: number[], from: number, beginning = false) => ({ ok: true, value: { page: { from: { seq: from, idx: 0 }, events: seqs.map(of), light: [], lightThrough: null, beginning, short: {} } } }) as unknown as CommandResult<CommandName>;
const minutes = async (answer: CommandResult<CommandName>, rows: SessionEvent[] | null) => {
  const got = await withOlderRows(Promise.resolve(answer), Promise.resolve(rows));
  return got.ok ? (got.value as CommandOutput<'session.earlier'>).page?.rows?.map((each) => new Date(each.at).getUTCMinutes()) : got.error.code;
};

describe('the app’s rows of an older page', () => {
  it('are those from its first event on, whatever a witness of it says', async () => {
    expect(await minutes(page([1, 4, 5], 4), [row(1), row(3), row(4), row(9)])).toEqual([4, 9]);
  });
  it('are all there are at the launch’s beginning', async () => {
    expect(await minutes(page([4, 5], 4, true), [row(1), row(9)])).toEqual([1, 9]);
  });
  it('keeps the last page retryable until the side threads have been read, even on a rejected read', async () => {
    const last = page([1], 1, true);
    expect(await minutes(last, null)).toBe('host_unavailable');
    expect(await withOlderRows(Promise.resolve(last), Promise.reject(new Error('link')))).toMatchObject({ ok: false });
    expect(await minutes(last, [])).toBeUndefined(); // successfully read an empty list
  });
  it('are left out where they can’t be read, and of a page that isn’t there', async () => {
    expect(await minutes(page([4], 4), null)).toBeUndefined();
    expect(await minutes({ ok: true, value: { page: null } } as CommandResult<CommandName>, [row(1)])).toBeUndefined();
    expect(await minutes({ ok: false, error: { code: 'timeout', message: '' } }, [row(1)])).toBe('timeout');
  });
});
