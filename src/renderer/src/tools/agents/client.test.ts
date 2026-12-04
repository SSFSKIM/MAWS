import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId, TaskId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { agentWorkClient, createAgentWorkClient, setAgentWorkClient } from './client';

const A = 'A' as AppSessionId;

describe('agent-work client', () => {
  afterEach(() => setAgentWorkClient(null));

  it('reaches each X2 command with its input and answers the value', async () => {
    const fake = fakeClient({
      'fs.subagents': { agents: [] },
      'fs.workflows': { runs: [] },
      'fs.tasks': { tasks: [] },
      'fs.readSpill': { content: 'x', bytes: 1, offset: 0, length: 1, truncated: false },
      'session.events': { events: [], lastSeq: 7, complete: true },
      'session.steer': { messageUuid: 'u1' },
      'session.stopTask': undefined,
    });
    const client = createAgentWorkClient(fake.client);
    expect(await client.subagents(A)).toEqual([]);
    expect(await client.workflows(A)).toEqual([]);
    expect(await client.tasks(TEST_MACHINE, 'list-1', A)).toEqual([]);
    expect(await client.tasks(TEST_MACHINE, 'list-2', null)).toEqual([]); // no session known: the list alone
    expect(await client.readSpill(TEST_MACHINE, { path: '/p', offset: 0, length: 4 })).toMatchObject({ content: 'x', length: 1 });
    expect(await client.events(A, 3)).toEqual({ events: [], lastSeq: 7, complete: true });
    expect(await client.steer(A, 'hello', 'next')).toEqual({ messageUuid: 'u1' });
    await client.stopTask(A, 't1' as TaskId);
    expect(fake.invoked('fs.subagents')).toEqual([{ appSessionId: 'A' }]);
    expect(fake.invoked('fs.tasks'), 'P5 O7 M8: the session whose list it is, which a remote read must name').toEqual([{ listId: 'list-1', appSessionId: 'A' }, { listId: 'list-2' }]);
    expect(fake.invoked('session.events')).toEqual([{ appSessionId: 'A', afterSeq: 3, limit: null }]);
    expect(fake.invoked('session.steer')).toEqual([{ appSessionId: 'A', content: 'hello', priority: 'next' }]);
    expect(fake.invoked('session.stopTask')).toEqual([{ appSessionId: 'A', taskId: 't1' }]);
  });

  it('throws the X2 error’s message', async () => {
    const fake = fakeClient();
    const client = createAgentWorkClient(fake.client);
    const answer = expect(client.steer(A, 'x', 'next')).rejects.toThrow('the session is not ready');
    await fake.fail('session.steer', 'the session is not ready');
    await answer;
  });

  it('passes the events through and unsubscribes', () => {
    const fake = fakeClient();
    const client = createAgentWorkClient(fake.client);
    const seen: unknown[] = [];
    const off = client.onTasksChanged((p) => seen.push(p));
    client.onEventBatch('A' as AppSessionId, (p) => seen.push(p.appSessionId));
    fake.event('fs.tasksChanged', { listId: 'l' });
    fake.event('session.eventBatch', { appSessionId: 'B', events: [] }); // another session's: not this listener's
    fake.event('session.eventBatch', { appSessionId: 'A', events: [] });
    off();
    fake.event('fs.tasksChanged', { listId: 'm' });
    expect(seen).toEqual([{ listId: 'l' }, 'A']);
  });

  // E7 (Design §7): the project's durable cron file, read with its hash and watched by its directory, never written.
  it('reads a session file with files.read, watches and unwatches a directory, and passes files.changed through', async () => {
    const read = { encoding: 'utf8', content: '{}', bytes: 2, offset: 0, length: 2, truncated: false, mime: 'application/json', hash: 'a'.repeat(64), utf8: true };
    const roots = { root: null, path: '', truncated: false, entries: [{ name: 'r', path: '/private/r', kind: 'dir', size: 1, mtimeMs: 1, target: null }] };
    const fake = fakeClient({ 'files.read': read, 'files.watch': undefined, 'files.unwatch': undefined, 'files.list': roots });
    expect(await createAgentWorkClient(fake.client).listRoots(A)).toEqual(['/private/r']);
    expect(fake.invoked('files.list')).toEqual([{ appSessionId: 'A' }]);
    const client = createAgentWorkClient(fake.client);
    expect(await client.readFile({ appSessionId: A, path: '/r/.claude/scheduled_tasks.json', hash: true })).toEqual(read);
    await client.watchDir(A, '/r/.claude');
    await client.unwatchDir(A, '/r/.claude');
    expect(fake.invoked('files.read')).toEqual([{ appSessionId: 'A', path: '/r/.claude/scheduled_tasks.json', hash: true }]);
    expect(fake.invoked('files.watch')).toEqual([{ appSessionId: 'A', path: '/r/.claude' }]);
    expect(fake.invoked('files.unwatch')).toEqual([{ appSessionId: 'A', path: '/r/.claude' }]);
    const seen: unknown[] = [];
    const off = client.onFilesChanged((p) => seen.push(p));
    fake.event('files.changed', { appSessionId: 'A', path: '/r/.claude/scheduled_tasks.json', kind: 'changed' });
    off();
    fake.event('files.changed', { appSessionId: 'A', path: '/r/x', kind: 'changed' });
    expect(seen).toEqual([{ appSessionId: 'A', path: '/r/.claude/scheduled_tasks.json', kind: 'changed' }]);
  });

  it('is replaceable by the harness and the tests, and null restores the bridge’s', () => {
    const product = agentWorkClient();
    expect(agentWorkClient()).toBe(product);
    const fake = createAgentWorkClient(fakeClient().client);
    setAgentWorkClient(fake);
    expect(agentWorkClient()).toBe(fake);
    setAgentWorkClient(null);
    expect(agentWorkClient()).toBe(product);
  });
});
