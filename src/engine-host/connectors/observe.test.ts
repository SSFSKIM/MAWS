// P4-B5: route E's observation alone (`ConnectorCalls.observe`, the host's `connectors.observe`): the owner's delivery
// sheet has one live session's mcp_status read so route D's cache knows what that engine reports. A scripted engine
// answers mcp_status; nothing else is written (no probe, no tool).
import { describe, expect, it } from 'vitest';
import type { StdinFrame } from '@shared/wire/frames';
import { ControlClient } from '../rpc';
import type { EngineTransport } from '../transport';
import { ConnectorCalls } from './calls';
import { ConnectorStatusCache, connectorLaunchContext } from './provenance';

const SERVERS = [{ name: 'notion', status: 'connected', scope: 'user', source: 'user', config: { type: 'stdio', command: 'toy' }, tools: [{ name: 'notion-create-pages' }] }];

function scene() {
  const writes: StdinFrame[] = [];
  const transport: EngineTransport = {
    pid: null,
    frames: (async function* () {})(),
    stderr: (async function* () {})(),
    write: (frame) => {
      writes.push(frame);
      if (frame.type === 'control_request' && (frame.request as { subtype: string }).subtype === 'mcp_status') {
        queueMicrotask(() => client.observe({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { mcpServers: SERVERS } } } as never));
      }
      return Promise.resolve();
    },
    endInput: () => {},
    kill: () => {},
    exited: new Promise(() => {}),
  };
  const client = new ControlClient(transport, { row: (direction, frame) => ({ seq: 0, direction, at: '', frame }) }, 'L1', { warn: () => {} });
  const context = connectorLaunchContext({ appSessionId: 'app-1', launchId: 'L1', cwd: '/work/project', environment: { HOME: '/h', PATH: '/bin' }, localKey: { kind: 'directory', key: '/work/project' } });
  const session = { lifecycle: 'ready', control: client, status: () => ({ launchId: 'L1', cwd: '/work/project' }), connectorLaunchContext: () => context };
  const statusCache = new ConnectorStatusCache();
  const calls = new ConnectorCalls({ session: (id) => (id === 'app-1' ? session : undefined), store: () => null, completed: () => {}, statusCache });
  return { calls, statusCache, writes };
}
const subtypes = (writes: StdinFrame[]) => writes.map((frame) => (frame.type === 'control_request' ? (frame.request as { subtype: string }).subtype : frame.type));

describe('ConnectorCalls.observe', () => {
  it('reads the live session’s mcp_status alone and hands the whole report to the cache', async () => {
    const { calls, statusCache, writes } = scene();
    expect(await calls.observe({ appSessionId: 'app-1', launchId: 'L1', cwd: '/work/project' })).toEqual({ observed: true });
    expect(subtypes(writes)).toEqual(['mcp_status']);
    expect(statusCache.candidates('notion-create-pages')).toEqual([{ cwd: '/work/project', server: 'notion', listed: true, http: false }]);
  });
});
