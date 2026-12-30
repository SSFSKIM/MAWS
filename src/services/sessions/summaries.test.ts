import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { commands } from '@shared/ipc/schema';
import { digest } from '../../../test/support/builders';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index';
import { summariesOf } from './summaries';

let dir: ReturnType<typeof tempDir>;
let index: Index;
beforeEach(() => {
  dir = tempDir();
  index = new Index(join(dir.path, 'index.sqlite'));
});
afterEach(() => {
  index.close();
  dir.dispose();
});

it('answers the sessions named, by either id, once each, as the reader reads them, and nothing for one it has not', () => {
  const [one, two] = [summary(), summary()].map((s) => index.sessions.upsertFromSummary(s).record);
  index.sessions.setUnread(one.appId, true);
  const model = { digest: (id: string) => (id === one.appId ? digest(id) : null) };
  const ask = (reader?: string) => summariesOf(index, model, { engines: [one.engineSessionId!, 'not-here'], sessions: [one.appId, two.appId] }, reader as never);
  const answer = ask();
  expect(commands['session.summaries'].output.safeParse(answer).success).toBe(true);
  expect(answer.sessions.map(({ record, digest: d }) => [record.appId, record.unread, d?.phase ?? null])).toEqual([[one.appId, true, 'idle'], [two.appId, false, null]]);
  expect(ask('b'.repeat(32)).sessions[0]!.record.unread).toBe(false);
  expect(summariesOf(index, model, {})).toEqual({ sessions: [] });
});

it('an engine session its record moved on from names nothing: what is said now is of another', () => {
  const { record } = index.sessions.upsertFromSummary(summary());
  const next = '00000000-0000-4000-8000-00000000beef' as SessionId;
  index.sessions.continueSession(record.engineSessionId!, next, 'registry');
  expect(index.sessions.get(record.appId)!.engineSessionId).toBe(next);
  const named = (engine: string) => summariesOf(index, { digest: () => null }, { engines: [engine] }).sessions.length;
  expect([named(record.engineSessionId!), named(next)]).toEqual([0, 1]);
});
