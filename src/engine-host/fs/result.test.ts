import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ResultRead } from '@shared/ipc/schema/history';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { StoreFixture } from '../../../test/support/store-fixture';
import { FsService } from './service';

const session = '11111111-1111-4111-8111-111111111111' as SessionId;
const other = '22222222-2222-4222-8222-222222222222' as SessionId;
let store: StoreFixture;
let host: FsService;
const of = { conversation: session };
const spill = { is: 'spill', toolUseId: 'tool1' };
const row = (toolUseResult: unknown, content = 'preview') => JSON.stringify({
  type: 'user', uuid: 'r1', parentUuid: 'u1', timestamp: '2026-09-28T10:01:00.000Z', toolUseResult,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool1', content }] },
});

beforeEach(async () => {
  store = await StoreFixture.create();
  store.paths.taskOutput = join(store.configHome, 'tmp');
  for (const id of [session, other]) await store.addTranscript('/work/a', id, [
    JSON.stringify({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/work/a', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'go' } }),
  ]);
  host = new FsService({ paths: store.paths, emit: () => true });
});
afterEach(async () => { host.stop(); await store.dispose(); });

async function setup(line: string) {
  await store.appendLines(store.transcriptPath(session), [line]);
  await host.start();
  await host.bind([{ appSessionId: 'app' as AppSessionId, sessionId: session }]);
}
async function read(item: object, more: object = {}) {
  for (let i = 0; i < 100; i++) {
    const result = await host.historyResult({ of, item, length: 4, offset: 0, ...more } as ResultRead);
    if (result.is !== 'reading') return result;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('did not finish indexing');
}

it('reads a spill from a tool row, never a client path, and refuses continuations of a replaced file', async () => {
  const path = await store.addSidecar(session, 'tool-results/tool1.txt', 'ab한cd');
  await setup(row({ persistedOutputPath: path }));
  const first = await read(spill);
  expect(first).toMatchObject({ is: 'part', content: 'ab', length: 2, bytes: 7 });
  if (first.is !== 'part') throw new Error('no result');
  const more = { version: first.version, offset: 2 };
  expect(await read(spill, more)).toMatchObject({ is: 'part', content: '한c', length: 4 });
  await store.rewriteFile(path, ['abcdef']);
  expect(await read(spill, more)).toEqual({ is: 'changed' });
  expect(await read({ ...spill, toolUseId: 'unknown' })).toMatchObject({ is: 'gone' });
  expect(await read(spill, { of: { conversation: other } })).toMatchObject({ is: 'gone' });
});

it.each([false, true])('rejects a row pointing at another conversation even inside the store (link: %s)', async (link) => {
  const theirs = await store.addSidecar(other, 'tool-results/tool1.txt', 'private');
  const inside = join(dirname(store.transcriptPath(session)), session, 'tool-results', 'tool1.txt');
  if (link) {
    await mkdir(dirname(inside), { recursive: true });
    await symlink(theirs, inside);
  }
  await setup(row({ persistedOutputPath: link ? inside : theirs }));
  expect(await read(spill)).toMatchObject({ is: 'gone' });
});

it('reads a running job by the task in the result, fresh at the tail, then to its end', async () => {
  const path = join(store.paths.taskOutput, '-work-a', session, 'tasks', 'task1.output');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, '123456');
  await setup(row({ backgroundTaskId: 'task1' }, `Output is being written to: ${path}.`));
  const job = { is: 'job', taskId: 'task1', toolUseId: 'tool1' };
  expect(await read(job, { tail: true })).toMatchObject({ is: 'part', content: '3456', offset: 2 });
  await store.appendBytes(path, Buffer.from('78'));
  expect(await read(job, { tail: true })).toMatchObject({ is: 'part', content: '5678', offset: 4 });
  expect(await read(job, { length: 16 })).toMatchObject({ is: 'part', content: '12345678', truncated: false });
  expect(await read({ ...job, taskId: 'other' })).toMatchObject({ is: 'gone' });
});

it('serves an oversized ended child picture only on that child and branch', async () => {
  const data = 'QUFB'.repeat(1_410_000);
  const agent = 'side' as import('@shared/graph/ids').AgentId;
  const image = JSON.stringify({ type: 'user', uuid: 'child', parentUuid: null, cwd: '/work/a', message: { role: 'user', content: [
    { type: 'text', text: 'caption' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
  ] } });
  await store.addSidecar(session, 'subagents/agent-side.jsonl', image + '\n');
  await setup(row({}));
  let first;
  do {
    first = await host.historyWindow({ of, agent, from: { end: true }, maxBytes: 8192 });
    if (first.is === 'reading') await new Promise(resolve => setTimeout(resolve, 5));
  } while (first.is === 'reading');
  expect(first).toMatchObject({ is: 'window', omitted: [{ picture: 4_230_000 }] });
  if (first.is !== 'window') throw new Error('no window');
  const item = { is: 'event', event: first.omitted![0]!.event };
  expect(await read(item, { agent, branch: 'old' })).toEqual({ is: 'changed' });
  expect(await read(item)).toMatchObject({ is: 'gone' });
  let version;
  let text = '';
  for (;;) {
    const page = await read(item, { agent, branch: first.branch, offset: Buffer.byteLength(text), version, length: 512 * 1024 });
    if (page.is !== 'part') throw new Error(page.is);
    text += page.content;
    version = page.version;
    if (!page.truncated) break;
  }
  expect(JSON.parse(text).content[1].source.data === data).toBe(true);
});

it('a live result with no disk event id can be found by the same tool use, or a prompt by its uuid', async () => {
  await setup(row({}, 'a very long answer'));
  const call = await read({ is: 'call', kind: 'tool.result', toolUseId: 'tool1' }, { length: 4096 });
  expect(call.is === 'part' && JSON.parse(call.content)).toMatchObject({ kind: 'tool.result', content: 'a very long answer' });
  const prompt = await read({ is: 'message', message: 'u1' }, { length: 4096 });
  expect(prompt.is === 'part' && JSON.parse(prompt.content)).toMatchObject({ kind: 'user.message', content: 'go' });
});
