import { describe, expect, it, vi } from 'vitest';
import type { StdinFrame } from '@shared/wire/frames';
import type { JournalRow } from '@shared/wire/journal';
import { loadEngineJournal } from '../../test/support/fixtures';
import { replayEngine } from './replay-transport';
import type { TransportItem } from './transport';

const at = '2026-09-28T00:00:00.000Z';
const row = (seq: number, direction: JournalRow['direction'], frame: unknown): JournalRow => ({ seq, direction, at, frame });
const prelude = loadEngineJournal('replay-handshake');

// Pulls items until the stream ends or `count` items arrived, without awaiting past a hold.
async function take(iterable: AsyncIterable<TransportItem>, count: number): Promise<TransportItem[]> {
  const out: TransportItem[] = [];
  const it = iterable[Symbol.asyncIterator]();
  while (out.length < count) {
    const next = await it.next();
    if (next.done) break;
    out.push(next.value);
  }
  return out;
}

const frameOf = (item: TransportItem) => item.frame as Record<string, unknown>;

describe('replay transport plays a fixture and advances on the adapter\'s writes', () => {
  it.each([
    [{ type: 'control_request', request_id: 'recorded', request: { subtype: 'set_model', model: 'sonnet' } }, { type: 'control_request', request_id: 'minted', request: { subtype: 'set_model', model: 'opus' } }],
    [{ type: 'control_request', request_id: 'recorded', request: { subtype: 'initialize', hooks: { changed: false } } }, { type: 'control_request', request_id: 'minted', request: { subtype: 'initialize', hooks: { changed: true } } }],
    [{ type: 'control_request', request_id: 'recorded', request: { subtype: 'get_context_usage', detail: 'summary' } }, { type: 'control_request', request_id: 'minted', request: { subtype: 'get_context_usage', detail: 'full' } }],
  ])('rejects a changed recorded control payload rather than advancing or substituting an unrecorded read', async (recorded, written) => {
    const transport = replayEngine([row(1, 'out', recorded), row(2, 'meta', { event: 'exit', code: 0, signal: null })], { prelude });
    const write = transport.write(written as StdinFrame);
    const items = await take(transport.frames, 1);
    expect(items[0]?.error?.kind).toBe('replay_mismatch');
    await expect(write).rejects.toThrow('replay mismatch');
  });

  // P3-F L242 (review): the transcript the hook writes is what makes the conversation exist (a side thread, a fork), so
  // nothing the replay plays after the first prompt, its reply or result, reaches the consumer before the hook settles
  describe('holds the replay at the first prompt until onFirstUser settles', () => {
    const journal = [
      row(1, 'out', { type: 'user', uuid: 'rec-u', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null }),
      row(2, 'in', { type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } }),
      row(3, 'in', { type: 'result', user_message_uuids: ['rec-u'] }),
      row(4, 'meta', { event: 'exit', code: 0, signal: null }),
    ];
    const first: StdinFrame = { type: 'user', uuid: 'MINT-U', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null };
    const held = () => {
      let settle!: () => void;
      const hook = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
      return { hook, settle: () => settle() };
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

    it('plays no reply or result, and settles no write, until the hook settles; then plays on as recorded', async () => {
      const seed = held();
      const transport = replayEngine(journal, { prelude, onFirstUser: seed.hook });
      let written = false;
      void transport.write(first).then(() => (written = true));
      const it = transport.frames[Symbol.asyncIterator]();
      let delivered: TransportItem | null = null;
      const next = it.next().then((r) => (delivered = r.value as TransportItem));
      await tick();
      expect(seed.hook).toHaveBeenCalledWith(first);
      expect(delivered).toBeNull();
      expect(written).toBe(false);
      seed.settle();
      await next;
      expect(written).toBe(true);
      expect(frameOf(delivered!)).toMatchObject({ type: 'assistant' });
      expect(frameOf((await it.next()).value as TransportItem)).toMatchObject({ type: 'result', user_message_uuids: ['MINT-U'] });
      expect((await it.next()).done).toBe(true);
    });
  });

  it('matches a recorded control_cancel_request for a host-minted request by the id this run minted for it, and still refuses a cancel of another id', async () => {
    // a journal the host wrote under launch AAAAAAAA, replayed under launch BBBBBBBB
    const journal = [
      row(1, 'out', { type: 'control_request', request_id: 'AAAAAAAA-3', request: { subtype: 'get_usage' } }),
      row(2, 'out', { type: 'control_cancel_request', request_id: 'AAAAAAAA-3' }),
      row(3, 'meta', { event: 'exit', code: 0, signal: null }),
    ];
    const transport = replayEngine(journal, { prelude });
    const request = transport.write({ type: 'control_request', request_id: 'BBBBBBBB-3', request: { subtype: 'get_usage' } });
    const cancel = transport.write({ type: 'control_cancel_request', request_id: 'BBBBBBBB-3' } as StdinFrame);
    expect(await take(transport.frames, 1)).toEqual([]); // no replay_mismatch: both writes matched, then the exit
    await expect(Promise.all([request, cancel])).resolves.toBeDefined();
    await expect(transport.exited).resolves.toEqual({ code: 0, signal: null });

    const other = replayEngine(journal, { prelude });
    void other.write({ type: 'control_request', request_id: 'BBBBBBBB-3', request: { subtype: 'get_usage' } });
    const wrong = other.write({ type: 'control_cancel_request', request_id: 'BBBBBBBB-4' } as StdinFrame);
    const [item] = await take(other.frames, 1);
    expect(item!.error).toMatchObject({ kind: 'replay_mismatch' });
    await expect(wrong).rejects.toThrow('replay mismatch');
  });

  it('ends the replay as a mismatch on an unrecorded write', async () => {
    const journal = [
      row(1, 'in', { type: 'system', subtype: 'status', status: null }),
      row(2, 'out', { type: 'user', uuid: 'u', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null }),
      row(3, 'in', { type: 'command_lifecycle', command_uuid: 'u', state: 'queued' }),
      row(4, 'meta', { event: 'exit', code: 0, signal: null }),
    ];
    const transport = replayEngine(journal, { prelude });
    const it = transport.frames[Symbol.asyncIterator]();
    await it.next();
    const write = transport.write({ type: 'control_request', request_id: 'M-1', request: { subtype: 'set_model', model: 'opus' } });
    const item = (await it.next()).value as TransportItem;
    expect(item.frame).toBeNull();
    expect(item.error).toMatchObject({ kind: 'replay_mismatch', replay: { expected: 'seq 2 user', got: 'control_request/set_model' } });
    await expect(write).rejects.toThrow(/replay mismatch/);
    expect((await it.next()).done).toBe(true);
    await expect(transport.exited).resolves.toEqual({ code: null, signal: null });
    await expect(transport.write({ type: 'control_request', request_id: 'M-2', request: { subtype: 'get_usage' } })).rejects.toThrow();
  });

  // the launch of pass3/p1-maws-ask-async, whose host answered the engine's MCP handshake before it asked its status:
  // cross-build's "(envelope, to the peer)" failed where the two came the other way round
  it('plays the first prompt after a launch whose reads came before the MCP answer recorded ahead of them, each answered as recorded', async () => {
    const journal = [
      row(1, 'in', { type: 'control_request', request_id: 'eng-1', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 1, method: 'tools/list' } } }),
      row(2, 'out', { type: 'control_response', response: { subtype: 'success', request_id: 'eng-1', response: {} } }),
      row(3, 'out', { type: 'control_request', request_id: 'rec-1', request: { subtype: 'get_status' } }),
      row(4, 'in', { type: 'control_response', response: { subtype: 'success', request_id: 'rec-1', response: { sections: ['recorded'] } } }),
      row(5, 'out', { type: 'control_request', request_id: 'rec-2', request: { subtype: 'get_context_usage', detail: 'summary' } }),
      row(6, 'in', { type: 'control_response', response: { subtype: 'success', request_id: 'rec-2', response: { totalTokens: 7 } } }),
      row(7, 'out', { type: 'user', uuid: 'rec-u', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null }),
      row(8, 'in', { type: 'command_lifecycle', command_uuid: 'rec-u', state: 'queued' }),
      row(9, 'meta', { event: 'exit', code: 0, signal: null }),
    ];
    const transport = replayEngine(journal, { prelude, surfaceReads: true });
    const it = transport.frames[Symbol.asyncIterator]();
    const next = async () => frameOf((await it.next()).value as TransportItem);
    await next(); // the engine's ask, not answered yet
    void transport.write({ type: 'control_request', request_id: 'M-1', request: { subtype: 'get_status' } });
    expect(await next()).toMatchObject({ response: { request_id: 'M-1', response: { sections: ['recorded'] } } });
    void transport.write({ type: 'control_request', request_id: 'M-2', request: { subtype: 'get_context_usage', detail: 'summary' } });
    expect(await next()).toMatchObject({ response: { request_id: 'M-2', response: { totalTokens: 7 } } });
    void transport.write({ type: 'control_response', response: { subtype: 'success', request_id: 'eng-1', response: {} } });
    void transport.write({ type: 'user', uuid: 'MINT-U', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null });
    expect(await next()).toMatchObject({ type: 'command_lifecycle', command_uuid: 'MINT-U' });
    expect((await it.next()).done).toBe(true);
    await expect(transport.exited).resolves.toEqual({ code: 0, signal: null });
  });

  it('an unrecorded write before the exit row ends the replay as a mismatch, not a plain close', async () => {
    const journal = [row(1, 'in', { type: 'system', subtype: 'status', status: null }), row(2, 'meta', { event: 'exit', code: 0, signal: null })];
    const transport = replayEngine(journal, { prelude });
    const it = transport.frames[Symbol.asyncIterator]();
    await it.next();
    const write = transport.write({ type: 'user', uuid: 'u', message: { role: 'user', content: 'hi' }, parent_tool_use_id: null });
    const item = (await it.next()).value as TransportItem;
    expect(item.error).toMatchObject({ kind: 'replay_mismatch', replay: { expected: 'seq 2 exit', got: 'user' } });
    await expect(write).rejects.toThrow(/replay mismatch/);
    expect((await it.next()).done).toBe(true);
    await expect(transport.exited).resolves.toEqual({ code: null, signal: null });
  });

  it('matches a can_use_tool response by request id and behavior, and a bash_command by type', async () => {
    const journal = [
      row(1, 'in', { type: 'control_request', request_id: 'eng-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: {}, tool_use_id: 't' } }),
      row(2, 'out', { type: 'control_response', response: { subtype: 'success', request_id: 'eng-1', response: { behavior: 'allow', updatedInput: {} } } }),
      row(3, 'out', { type: 'bash_command', command: 'ls', uuid: 'rec-b' }),
      row(4, 'in', { type: 'command_lifecycle', command_uuid: 'rec-b', state: 'completed' }),
      row(5, 'meta', { event: 'exit', code: 0, signal: null }),
    ];
    const transport = replayEngine(journal, { prelude });
    const it = transport.frames[Symbol.asyncIterator]();
    await it.next();
    const deny: StdinFrame = { type: 'control_response', response: { subtype: 'success', request_id: 'eng-1', response: { behavior: 'deny', message: 'no' } } };
    const rejected = transport.write(deny);
    const mismatch = (await it.next()).value as TransportItem;
    expect(mismatch.error).toMatchObject({ kind: 'replay_mismatch', replay: { got: 'control_response/eng-1/deny' } });
    await expect(rejected).rejects.toThrow();

    const again = replayEngine(journal, { prelude });
    const it2 = again.frames[Symbol.asyncIterator]();
    await it2.next();
    void again.write({ type: 'control_response', response: { subtype: 'success', request_id: 'eng-1', response: { behavior: 'allow', updatedInput: {} } } });
    void again.write({ type: 'bash_command', command: 'ls', uuid: 'MINT-B' });
    expect(frameOf((await it2.next()).value as TransportItem)).toMatchObject({ command_uuid: 'MINT-B' });
  });
});

it('a press matches its recorded one whatever name it was given, and nothing else of it may differ', async () => {
  const recorded = { subtype: 'ui_press', plugin: 'p', handle: 1, key: 'press', surface: 'desktop', client_id: 'c' };
  const written = (request: object) => {
    const transport = replayEngine([row(1, 'out', { type: 'control_request', request_id: 'recorded', request: recorded }), row(2, 'meta', { event: 'exit', code: 0, signal: null })], { prelude });
    const write = transport.write({ type: 'control_request', request_id: 'minted', request } as StdinFrame);
    return Promise.all([write.then(() => 'taken', () => 'refused'), take(transport.frames, 1)]).then(([fate]) => fate);
  };
  expect(await written({ ...recorded, press_id: 'press-9' })).toBe('taken');
  expect(await written({ ...recorded, handle: 2, press_id: 'press-9' })).toBe('refused');
  expect(await written({ ...recorded, client_message_id: 'x' })).toBe('refused');
});
