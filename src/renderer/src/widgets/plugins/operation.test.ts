// The operations book (E8 M2; UX wave U11g, docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §D):
// the book keeps a custom connector's add with `•••` in every value slot, so nothing it holds after the send holds one.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { preloadOf } from '../../test-support/preload-of';
import { forgetKeptOperations, usePluginOperations } from './operation';
import { requestFor, type PluginsRequest } from './present';

let fake: FakeClient;
beforeEach(() => {
  fake = fakeClient();
  window.maws = preloadOf(fake);
});
afterEach(() => {
  forgetKeptOperations();
  delete (window as { maws?: unknown }).maws;
});

const VALUES = ['value-one', 'value-two'];
const CUSTOM: PluginsRequest = {
  ...requestFor('mcp-add', { name: 'files-probe', scope: 'project', entry: { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Probe-Key', value: 'value-one' }, { name: 'X-Probe-Mode', value: 'value-two' }] } }, null),
  folder: '/work/files-lab',
};

describe('a custom connector’s add', () => {
  it('after the send, nothing the book holds contains a value: the request is kept with ••• in every slot', async () => {
    const { result } = renderHook(() => usePluginOperations());
    act(() => void result.current.run('connector:add:project:files-probe', CUSTOM, '/work/files-lab', '/engine/claude'));
    const holds = () => VALUES.some((value) => JSON.stringify([...result.current.entries]).includes(value));
    expect(holds()).toBe(false); // while the receipt is out
    await act(() => fake.reply('connectors.addJson', { opId: 'op-1' }));
    expect(holds()).toBe(false);
    expect((result.current.entries.get('connector:add:project:files-probe')!.request as PluginsRequest).input).toEqual({ name: 'files-probe', scope: 'project', entry: { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Probe-Key', value: '•••' }, { name: 'X-Probe-Mode', value: '•••' }] } });
    act(() => fake.event('plugins.operation', { opId: 'op-1', action: 'mcp-add', target: 'files-probe', phase: 'done', outcome: { ok: false, error: { code: 'cli_failed', message: 'MCP server files-probe already exists in user config', failureCode: null, shownCommand: null } } }));
    expect(holds()).toBe(false);
    expect(result.current.entries.get('connector:add:project:files-probe')!.state.phase).toBe('done');
  });
});

// UX wave U11c (docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md, §D "What the book keeps of an ended
// operation", C12): a kept book lives for the run of the app, so once an operation has ended (its `done`, or a refused
// send) the book holds its outcome and the five fields a line and its controls read, and no longer the request.
describe('an ended operation', () => {
  const done = (opId: string, outcome: unknown) => act(() => fake.event('plugins.operation', { opId, action: 'install', target: 'x', phase: 'done', outcome }));

  it('a custom add typed with a marked URL, command and argument: once ended, nothing the book holds contains a mark', async () => {
    const { result } = renderHook(() => usePluginOperations('customize:/work/quay'));
    const remote = requestFor('mcp-add', { name: 'tide-feed', scope: 'user', entry: { type: 'http', url: 'https://mark-url.example.test/mcp', headers: [] } }, null);
    const local = requestFor('mcp-add', { name: 'tide-local', scope: 'user', entry: { type: 'stdio', command: '/opt/mark-command/bin/tides', args: ['--mark-argument'], env: [] } }, null);
    const marked = () => JSON.stringify([...result.current.entries]).includes('mark-');
    act(() => {
      void result.current.run('connector:add:user:tide-feed', { ...remote, folder: null }, '/cfg', '/engine/claude');
      void result.current.run('connector:add:user:tide-local', { ...local, folder: null }, '/cfg', '/engine/claude');
    });
    await act(() => fake.reply('connectors.addJson', { opId: 'op-feed' }));
    await act(() => fake.fail('connectors.addJson', 'connectors.addJson is not a command here', 'unknown_command'));
    expect(marked()).toBe(true); // while one runs, its request is the book's (as shown: only value slots masked)
    done('op-feed', { ok: false, error: { code: 'cli_failed', message: 'MCP server tide-feed already exists in user config', failureCode: null, shownCommand: null } });
    expect(marked()).toBe(false);
    expect(result.current.entries.get('connector:add:user:tide-feed')!.request).toEqual({ action: 'mcp-add', scope: 'user', target: 'tide-feed' });
    expect(result.current.entries.get('connector:add:user:tide-local')!.request).toEqual({ action: 'mcp-add', scope: 'user', target: 'tide-local' });
  });
});
