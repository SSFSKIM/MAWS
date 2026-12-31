// The router's path to an RL2 machine (P5 O7 M1, "The router's path", Interfaces §F).
import { describe, expect, it } from 'vitest';
import type { CommandName } from '@shared/ipc/schema';
import { dispatchOverLink } from './dispatch';
import type { CallResult } from './link';

function link(answer: CallResult) {
  const calls: Array<[string, unknown, ...unknown[]]> = [];
  return { calls, name: 'mini', call: async (name: string, input: unknown, ...options: unknown[]) => (calls.push([name, input, ...options]), answer) };
}

const STATUS = 'session.status' as CommandName;

describe('dispatch over an RL2 link', () => {
  it('sends a `list` or `view` command as a call and checks its output', async () => {
    const ping = { pid: 7, uptimeMs: 1, hostVersion: 'v' };
    const good = link({ ok: true, output: ping });
    expect(await dispatchOverLink(good, 'engine.ping' as CommandName, undefined)).toEqual({ ok: true, value: ping });
    expect(good.calls).toEqual([['engine.ping', undefined]]);
    const bad = await dispatchOverLink(link({ ok: true, output: 'not a status' }), STATUS, { appSessionId: 'a' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  // JSON has no undefined: the endpoint answers a void command's output as null (calls.ts), which is the void it ran.
  it('reads a null output as the undefined of a command whose output takes no null', async () => {
    expect(await dispatchOverLink(link({ ok: true, output: null }), 'files.watch' as CommandName, { appSessionId: 'a', path: '/r' })).toEqual({ ok: true, value: undefined });
    expect(await dispatchOverLink(link({ ok: true, output: null }), 'engine.ping' as CommandName, undefined)).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  it('a palette query belongs to one channel: no backlog of superseded text is replayed on reconnect', async () => {
    const peer = link({ ok: false, error: { code: 'offline' } });
    await dispatchOverLink(peer, 'session.search', { query: 'build' });
    await dispatchOverLink(peer, 'library.list', { filter: { query: 'build' } });
    expect(peer.calls.map((call) => call[2])).toEqual([{ oneChannel: true }, { oneChannel: true }]);
  });

  it('maps each refusal (§F)', async () => {
    const mapped = async (code: string) => (await dispatchOverLink(link({ ok: false, error: { code, message: 'm' } }), STATUS, { appSessionId: 'a' })) as { ok: false; error: unknown };
    expect((await mapped('offline')).error).toMatchObject({ code: 'host_unavailable' });
    expect((await mapped('unavailable')).error).toMatchObject({ code: 'host_unavailable', issues: { answered: true } });
    expect((await mapped('timeout')).error).toMatchObject({ code: 'timeout' });
    expect((await mapped('invalid_input')).error).toMatchObject({ code: 'invalid_input' });
    expect((await mapped('grade')).error).toEqual({ code: 'internal', message: 'session.status: refused grade by machine mini', issues: { refusal: 'grade' } });
  });
});
