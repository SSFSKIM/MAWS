// P3-H H3b: the engine host's `connectors.*` surface over the real store and a scripted engine, called as the runtime
// calls a handler (input validated, output checked against the registry): the grant store's commands, the events
// carrying nothing but ids and tools.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HostCommandError, type HostEmit, type HostOn } from '@shared/host/runtime';
import type { CommandName, CommandOutput, EventName } from '@shared/ipc/schema';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import { openDocuments, type Documents } from '../documents';
import { ControlClient } from '../rpc';
import type { EngineTransport } from '../transport';
import { registerConnectors } from './register';

const SESSION = 'app-1';
const SERVERS = [
  {
    name: 'fixture',
    status: 'connected',
    scope: 'project',
    config: { type: 'http', url: 'http://127.0.0.1:47831/mcp', headers: { Authorization: 'Bearer sentinel-header' } },
    tools: [{ name: 'rows', annotations: { readOnly: true } }],
  },
];

let dir: string;
let documents: Documents;
let handlers: Map<string, (input: unknown) => Promise<unknown>>;
let emitted: { name: EventName; payload: unknown }[];
let surface: { close(): void };

function scriptedClient(): ControlClient {
  const transport: EngineTransport = {
    pid: null,
    frames: (async function* () {})(),
    stderr: (async function* () {})(),
    write: (frame) => {
      if (frame.type === 'control_request') {
        const { subtype } = frame.request as { subtype: string };
        const response = subtype === 'mcp_status' ? { mcpServers: SERVERS } : subtype === 'mcp_call' ? { content: 'rows 107' } : null; // mcp_call: the compatibility probe's
        if (response) queueMicrotask(() => client.observe({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } } as never));
      }
      return Promise.resolve();
    },
    endInput: () => {},
    kill: () => {},
    exited: new Promise(() => {}),
  };
  const client = new ControlClient(transport, { row: (direction, frame) => ({ seq: 0, direction, at: '', frame }) }, 'L1', { warn: () => {} });
  return client;
}

function register(): void {
  handlers = new Map();
  emitted = [];
  const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>);
  const emit: HostEmit = (name, payload) => {
    expect(validateEventPayload(name, payload).ok, name).toBe(true);
    emitted.push({ name, payload });
    return true;
  };
  const control = scriptedClient();
  const session = { lifecycle: 'ready' as const, control, status: () => ({ launchId: 'L1', cwd: '/work/project' }) };
  surface = registerConnectors(on, emit, { onGone: () => () => {} }, { sessions: { get: (id) => (id === SESSION ? (session as never) : undefined) }, store: documents.store });
}

async function call<N extends CommandName>(name: N, input: unknown): Promise<CommandOutput<N>> {
  const checked = validateCommandInput(name, input);
  if (!checked.ok) throw new Error(`invalid input for ${name}: ${JSON.stringify(checked.error)}`);
  const value = await handlers.get(name)!(checked.value);
  const output = validateCommandOutput(name, value);
  if (!output.ok) throw new Error(`invalid output of ${name}: ${JSON.stringify(output.error.issues).slice(0, 400)}`);
  return output.value as CommandOutput<N>;
}
const events = (name: EventName) => emitted.filter((event) => event.name === name).map((event) => event.payload);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-connectors-ipc-'));
  documents = openDocuments(dir, () => {})!;
  register();
});
afterEach(() => {
  surface.close();
  documents.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the engine host’s connectors surface (P3-H H3b)', () => {
  it('grants, lists, checks and revokes through the store, announcing each committed change by tool alone', async () => {
    const artifact = await documents.store.create({ kind: 'html', title: 'Live page', content: { bytes: new TextEncoder().encode('<p>a</p>') } }, { kind: 'human' });
    const resolved = await call('connectors.resolve', { appSessionId: SESSION, launchId: 'L1', cwd: '/work/project', server: 'fixture', tool: 'rows' });
    expect(resolved).toMatchObject({ ready: true, readOnly: true });
    expect(JSON.stringify(resolved)).not.toContain('sentinel-header');
    const fingerprint = (resolved as { fingerprint: string }).fingerprint;
    const { grant } = await call('connectors.grant', { artifactId: artifact.id, grant: { server: 'fixture', tool: 'rows', fingerprint, mode: 'read' } });
    expect(grant).toMatchObject({ server: 'fixture', tool: 'rows', mode: 'read' });
    expect(await call('connectors.grants', { artifactId: artifact.id })).toEqual({ grants: [grant] });
    expect(await call('connectors.check', { artifactId: artifact.id, call: { server: 'fixture', tool: 'rows', fingerprint } })).toEqual({ granted: true, mode: 'read' });
    expect(await call('connectors.revoke', { artifactId: artifact.id, server: 'fixture', tool: 'rows' })).toEqual({ revoked: true });
    expect(events('connectors.grantChanged')).toEqual([
      { artifactId: artifact.id, server: 'fixture', tool: 'rows', change: 'granted' },
      { artifactId: artifact.id, server: 'fixture', tool: 'rows', change: 'revoked' },
    ]);
    // a store refusal reaches main typed
    const missing = await call('connectors.grants', { artifactId: '00000000-0000-4000-8000-0000000000ff' }).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(HostCommandError);
    expect((missing as HostCommandError).ipcError).toMatchObject({ code: 'invalid_input', issues: { reason: 'notFound' } });
  });
});
