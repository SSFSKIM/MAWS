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

it('says what the engine host says of a session at rest, before it ever ran it, after, and nothing while it works', async () => {
  write('a');
  const read = point();
  const before = await read(ID);
  const host = new ConversationKeeper({ file: join(dir, 'engine-host', 'state', pointFileName(ID)), launchId: 'L', adopted: false, resumed: true, transcript, changed: () => {}, log: () => {} });
  host.note('s', true);
  await vi.waitFor(() => expect(host.point.mark).not.toBeNull());
  expect(host.point).toEqual(before);
  host.note('s', false);
  expect(await read(ID)).toEqual(UNSAID);
  host.message('b');
  write('b');
  host.note('s', true);
  await host.end();
  expect(await read(ID)).toEqual({ name: before.name, mark: 'b' });
  expect(await read(ID)).toEqual(host.point);
});

it('says nothing of a session another process has', async () => {
  write('a');
  holder = { kind: 'terminal', pid: 1 };
  expect(await point()(ID)).toEqual(UNSAID);
  holder = { kind: 'self', contestedBy: { kind: 'terminal', pid: 1 } };
  expect(await point()(ID)).toEqual(UNSAID);
});
