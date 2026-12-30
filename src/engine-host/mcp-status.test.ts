// `session.mcpStatus` answers the renderer without the secrets mcp_status carries (P3 Decision Log 24's residue: the
// engine reports an HTTP server's header values verbatim after env expansion; spikes/p3-connectors/findings.txt §1).
// The answer is the live probe's (spikes/p3-connectors/fixtures/engine-mcp-call.jsonl seq 5, 2.1.296), whose
// `userhttp` server carries the env-expanded `X-Probe-Header`.
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { HostOn } from '@shared/host/runtime';
import { validateCommandOutput } from '@shared/ipc/validate';
import { McpStatusResponseSchema, type McpStatusResponse } from '@shared/wire/control';
import { autoResponder, scriptedTransport } from './conformance/scripted-transport';
import { handshakeResponder, launchSpec } from './conformance/session-harness';
import { TESTED_ENGINE_VERSION } from './engine-compat';
import { registerEngineIpc } from './ipc';
import { RELAY_URL } from './launch';
import { rendererMcpStatus } from './mcp-status';

const REPO_ROOT = resolve(__dirname, '../..');
const HEADER_VALUE = 'fake-value-not-a-credential';
const PROBE_ANSWER = McpStatusResponseSchema.parse(
  (
    readFileSync(join(REPO_ROOT, 'spikes/p3-connectors/fixtures/engine-mcp-call.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { seq: number; frame: { response: { response: unknown } } })
      .find((row) => row.seq === 5)!.frame.response.response
  ),
);
const serverOf = (answer: McpStatusResponse, name: string) => answer.mcpServers.find((s) => s.name === name)!;

describe('rendererMcpStatus', () => {
  it('drops header values and every other config field the renderer does not show', () => {
    expect(JSON.stringify(PROBE_ANSWER)).toContain(HEADER_VALUE); // the engine's answer does carry it
    const answer = rendererMcpStatus(PROBE_ANSWER);
    expect(JSON.stringify(answer)).not.toContain(HEADER_VALUE);
    expect(JSON.stringify(answer)).not.toContain('X-Probe-Header');
    expect(serverOf(answer, 'userhttp').config).toEqual({ type: 'http', url: 'http://127.0.0.1:47831/mcp' });
    const stdio = serverOf(PROBE_ANSWER, 'dyntoy').config as { command: string; args: string[] };
    expect(serverOf(answer, 'dyntoy').config).toEqual({ type: 'stdio', command: stdio.command, args: stdio.args });
    const dropped = rendererMcpStatus({ mcpServers: [{ name: 's', status: 'connected', config: { type: 'stdio', command: 'x', env: { TOKEN: 'secret' }, headersHelper: '/bin/h', oauth: { clientId: 'c' } } }] });
    expect(dropped.mcpServers[0]!.config).toEqual({ type: 'stdio', command: 'x' });
  });
});

describe('session.mcpStatus through the engine host', () => {
  let userData: string;
  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), 'maws-mcp-status-'));
  });
  afterEach(async () => {
    await rm(userData, { recursive: true, force: true, maxRetries: 10 });
  });

  // A session launched over a scripted engine whose mcp_status answers what `answer` gives at each ask, ready.
  async function readySession(answer: (asked: number) => McpStatusResponse) {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>);
    let asked = 0;
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({
      mcp_status: () => ({ response: answer(++asked) }),
      mcp_authenticate: () => ({ error: 'the engine was asked' }),
      mcp_oauth_callback_url: () => ({ error: 'the engine was asked' }),
    })) });
    const ipc = registerEngineIpc(on, () => true, {
      userData, replayEnabled: false, cwd: REPO_ROOT, spawn: () => transport, log: () => {} /* the scripted engine refuses the ready context sample */, captureEnv: async () => ({ PATH: '/usr/bin' }),
      binaryProbe: async () => ({ path: '/x/claude', testedVersion: TESTED_ENGINE_VERSION, version: TESTED_ENGINE_VERSION, ok: true, error: null }),
      checkRelay: async () => ({ url: RELAY_URL, ok: true, status: 200, latencyMs: 1, checkedAt: '2026-10-16T00:00:00.000Z', error: null }),
    });
    const id = 'app-mcp-status' as AppSessionId;
    await handlers.get('session.launch')!({ spec: launchSpec({ appSessionId: id }) });
    const start = Date.now();
    while (ipc.table.get(id)?.lifecycle !== 'ready') {
      if (Date.now() - start > 3_000) throw new Error('the session never became ready');
      await new Promise((r) => setTimeout(r, 5));
    }
    const servers = () => ipc.table.get(id)!.status().mcpServers;
    return { handlers, transport, ipc, id, servers, asked: () => asked };
  }
  const listed = (answer: McpStatusResponse) => answer.mcpServers.map(({ name, status, source }) => ({ name, status, source: source ?? null }));
  const servers = (...entries: [string, string][]): McpStatusResponse => ({ mcpServers: entries.map(([name, status]) => ({ name, status, source: 'user' })) });

  it('asks once at ready, and keeps the servers a later read answered (a page’s)', async () => {
    const s = await readySession((asked) => (asked === 1 ? servers(['notes', 'connected']) : servers(['notes', 'failed'])));
    await expect.poll(s.servers).toEqual(listed(servers(['notes', 'connected'])));
    expect(s.asked()).toBe(1);
    await s.handlers.get('session.mcpStatus')!({ appSessionId: s.id });
    expect(s.servers()).toEqual(listed(servers(['notes', 'failed'])));
    s.transport.exit(0);
    await s.ipc.table.get(s.id)!.exited;
  });

  it('never authenticates, submits consent or reconnects on a successor launch or conversation', async () => {
    const { handlers, transport, ipc, id } = await readySession(() => servers(['notes', 'needs-auth']));
    const { launchId, engineSessionId } = ipc.table.get(id)!.status();
    try {
      for (const pressed of [{ launchId: 'previous', engineSessionId }, { launchId, engineSessionId: 'before-clear' }]) {
        const server = { appSessionId: id, serverName: 'notes', pressed };
        const stale = { ipcError: { issues: { refusal: 'context' } } };
        await expect(handlers.get('session.mcpAuthenticate')!({ ...server, redirectUri: null })).rejects.toMatchObject(stale);
        await expect(handlers.get('session.mcpOAuthCallback')!({ ...server, callbackUrl: 'http://localhost/callback' })).rejects.toMatchObject(stale);
        await expect(handlers.get('session.mcpReconnect')!(server)).rejects.toMatchObject(stale);
      }
      for (const subtype of ['mcp_authenticate', 'mcp_oauth_callback_url', 'mcp_reconnect']) expect(transport.requestsOf(subtype)).toHaveLength(0);
      await expect(handlers.get('session.mcpAuthenticate')!({ appSessionId: id, serverName: 'notes', pressed: { launchId, engineSessionId }, redirectUri: null })).resolves.toMatchObject({ ok: false, message: 'the engine was asked' });
    } finally {
      transport.exit(0);
      await ipc.table.get(id)!.exited;
    }
  });

  it('answers the renderer-safe status', async () => {
    const { handlers, transport, ipc, id } = await readySession(() => PROBE_ANSWER);
    const value = await handlers.get('session.mcpStatus')!({ appSessionId: id });
    const checked = validateCommandOutput('session.mcpStatus', value);
    expect(checked.ok).toBe(true);
    expect(JSON.stringify(value)).not.toContain(HEADER_VALUE);
    expect(value).toEqual(rendererMcpStatus(PROBE_ANSWER));
    transport.exit(0);
    await ipc.table.get(id)!.exited;
  });
});
