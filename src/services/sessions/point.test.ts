import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { pointFileName, UNSAID } from '@shared/sessions/point';
import { ConversationKeeper } from '../../engine-host/conversation-point';
import { sessionPoint } from './point';

const ID = 'app' as AppSessionId;
let dir: string;
let holder: SessionRecord['holder'];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-point-'));
  holder = { kind: 'none' };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const transcript = () => join(dir, 's.jsonl');
const write = (uuid: string) => appendFileSync(transcript(), `${JSON.stringify({ type: 'user', uuid })}\n`);
const point = () => sessionPoint({ userData: dir, record: () => ({ engineSessionId: 's' as SessionId, holder }), transcriptOf: () => Promise.resolve(transcript()) });

it('says of a session nothing runs what its engine host said of it at rest, and nothing where the host left it at work', async () => {
  write('a');
  const read = point();
  const before = await read(ID);
  const host = () => new ConversationKeeper({ file: join(dir, 'engine-host', 'state', pointFileName(ID)), launchId: 'L', adopted: false, resumed: true, transcript, changed: () => {}, log: () => {} });
  const one = host();
  one.note('s', true);
  await vi.waitFor(() => expect(one.point.mark).not.toBeNull());
  expect(one.point).toEqual(before);
  one.note('s', false);
  one.message('b');
  write('b');
  one.note('s', true);
  await one.end();
  expect(await read(ID)).toEqual({ name: before.name, mark: 'b' });
  expect(await read(ID)).toEqual(one.point);
  const two = host();
  two.note('s', false);
  await two.end();
  expect(await read(ID)).toEqual(UNSAID);
});

it('says nothing of a session a process has, its own engine host included', async () => {
  write('a');
  holder = { kind: 'terminal', pid: 1 };
  expect(await point()(ID)).toEqual(UNSAID);
  holder = { kind: 'self' };
  expect(await point()(ID)).toEqual(UNSAID);
});
