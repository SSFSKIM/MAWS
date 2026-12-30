// The link's streams (P5 O7 M3, Interfaces §N, the link's half): opening under the peer's capability, credit both ways,
// 64 KiB chunks in unpadded base64url from the stream's own offset, and a stream's end with its channel, against a
// channel the test plays.
import { STREAM_CHUNK_BYTES, STREAM_CREDIT_MAX, type DeviceMessage } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { StreamTable, STREAM_OPEN_CREDIT, type StreamSink } from './streams';

function harness(peer: string[] = ['rl2.streams']) {
  const sent: DeviceMessage[] = [];
  const channel = { current: true, peer };
  const table = new StreamTable({ send: (m) => (channel.current ? (sent.push(m), true) : false), current: () => channel.current, peerCapabilities: () => (channel.current ? channel.peer : null), log: () => {} });
  const heard: Array<[string, ...unknown[]]> = [];
  const sink: StreamSink = {
    opened: (opened) => void heard.push(['opened', opened]),
    data: (offset, bytes) => void heard.push(['data', offset, Buffer.from(bytes).toString()]),
    credit: (bytes) => void heard.push(['credit', bytes]),
    closed: (reason) => void heard.push(['closed', reason]),
  };
  const of = (t: string) => sent.filter((m) => m.t === t) as Array<DeviceMessage & Record<string, unknown>>;
  return { table, sent, channel, heard, sink, of };
}

const PTY = { ptyId: 'pty-1', from: 0, inputEpoch: 'AAAAAAAAAAAAAAAAAAAAAA', inputFrom: 7 };
const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const b64 = (text: string) => Buffer.from(text).toString('base64url');

describe('opening', () => {
  it('sends `streamOpen` with a fresh 16-byte id, the act’s op and the default credit', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    expect(h.of('streamOpen')).toEqual([{ t: 'streamOpen', id: s.id, kind: 'pty', op: 'op-1', credit: STREAM_OPEN_CREDIT, pty: PTY }]);
    expect(Buffer.from(s.id, 'base64url')).toHaveLength(16);
    const t = h.table.open({ kind: 'tcp', op: 'op-2', credit: 9 * 1024 * 1024, tcp: { forward: 'f' } }, h.sink, null);
    expect(h.of('streamOpen')[1]).toEqual({ t: 'streamOpen', id: t.id, kind: 'tcp', op: 'op-2', credit: STREAM_CREDIT_MAX, tcp: { forward: 'f' } });
    expect(t.id).not.toBe(s.id);
  });

  it('closes `not-offered` at once, sending nothing, when the peer lists no `rl2.streams`', async () => {
    const h = harness([]);
    h.table.open({ kind: 'tcp', op: 'op-1', tcp: { forward: 'f' } }, h.sink, null);
    await tick();
    expect(h.heard).toEqual([['closed', 'not-offered']]);
    expect(h.sent).toEqual([]);
    expect(h.table.size).toBe(0);
  });
});

// P5 O7 M5b (Interfaces §N, the read open): a stream with no `op`, an artifact page's request or its document, sent only
// to an endpoint that listed `rl2.read-open`.
describe('the read open', () => {
  const HTTP = { url: 'maws-artifact://0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d/live/index.html', method: 'GET' as const, range: 'bytes=0-9' };

  it('closes a read open `not-offered` at once, sending nothing, when the endpoint lists `rl2.streams` but not `rl2.read-open`', async () => {
    const h = harness(['rl2.streams']);
    h.table.open({ kind: 'http', http: HTTP }, h.sink, null);
    await tick();
    expect(h.heard).toEqual([['closed', 'not-offered']]);
    expect(h.sent).toEqual([]);
    expect(h.table.size).toBe(0);
    h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null); // the act open is unchanged
    expect(h.of('streamOpen')).toHaveLength(1);
  });

  it('judges `rl2.read-open` on the channel the open goes out on', async () => {
    const h = harness(['rl2.streams', 'rl2.read-open']);
    h.channel.current = false;
    h.table.open({ kind: 'http', http: HTTP }, h.sink, null);
    h.channel.peer = ['rl2.streams']; // the next channel's peer is an older endpoint
    h.channel.current = true;
    h.table.onCurrent();
    await tick();
    expect(h.heard).toEqual([['closed', 'not-offered']]);
    expect(h.sent).toEqual([]);
  });
});

describe('data', () => {
  it('delivers the endpoint’s chunks decoded at their offsets, and refunds only what the consumer gives back', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    h.table.receive({ t: 'streamOpened', id: s.id, pty: { info: { ptyId: 'pty-1' }, ringStart: 3, nextOffset: 5 }, credit: 1024 });
    h.table.receive({ t: 'streamData', id: s.id, offset: 3, data: b64('ab') });
    expect(h.heard).toEqual([
      ['opened', { pty: { info: { ptyId: 'pty-1' }, ringStart: 3, nextOffset: 5 }, credit: 1024 }],
      ['data', 3, 'ab'],
    ]);
    expect(h.of('streamCredit')).toEqual([]);
    s.credit(2);
    s.credit(0);
    expect(h.of('streamCredit')).toEqual([{ t: 'streamCredit', id: s.id, bytes: 2 }]);
  });

  it('holds a refund given before the stream opened until it has (the endpoint is still admitting it)', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    s.credit(10);
    expect(h.of('streamCredit')).toEqual([]);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: 1 });
    expect(h.of('streamCredit')).toEqual([{ t: 'streamCredit', id: s.id, bytes: 10 }]);
  });

  it('sends in chunks of at most 64 KiB, unpadded base64url, from the stream’s own offset, within the endpoint’s credit', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    const bytes = new Uint8Array(STREAM_CHUNK_BYTES + 10).map((_, i) => i % 251);
    s.send(bytes);
    expect(h.of('streamData')).toEqual([]); // no credit before it opens
    expect(s.queued()).toBe(bytes.byteLength);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: STREAM_CHUNK_BYTES + 4 });
    const chunks = h.of('streamData');
    expect(chunks.map((m) => [m.offset, Buffer.from(m.data as string, 'base64url').byteLength])).toEqual([
      [7, STREAM_CHUNK_BYTES],
      [7 + STREAM_CHUNK_BYTES, 4],
    ]);
    expect(chunks.every((m) => !(m.data as string).includes('='))).toBe(true);
    expect(s.queued()).toBe(6);
    h.table.receive({ t: 'streamCredit', id: s.id, bytes: 100 });
    expect(h.of('streamData').at(-1)).toMatchObject({ offset: 7 + STREAM_CHUNK_BYTES + 4 });
    expect(Buffer.concat(h.of('streamData').map((m) => Buffer.from(m.data as string, 'base64url')))).toEqual(Buffer.from(bytes));
    expect(h.heard.at(-1)).toEqual(['credit', 100]);
    expect(s.queued()).toBe(0);
  });

  it('says that a refund lets what waits go before it goes: a consumer that closes the stream then sends none of it', () => {
    const h = harness();
    let late = false;
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, { ...h.sink, going: () => { h.heard.push(['going', s.queued()]); if (late) s.close(); } }, null);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: 2 });
    s.send(new TextEncoder().encode('abcdef'));
    h.table.receive({ t: 'streamCredit', id: s.id, bytes: 2 });
    expect(h.heard.slice(1)).toEqual([['going', 4], ['credit', 2]]);
    late = true;
    h.table.receive({ t: 'streamCredit', id: s.id, bytes: 2 });
    expect(h.of('streamData').map((m) => m.data)).toEqual([b64('ab'), b64('cd')]);
    expect(h.heard.slice(1)).toEqual([['going', 4], ['credit', 2], ['going', 2]]);
  });

  it('never leaves half a refunded terminal character in an endpoint that could restart', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: 4 });
    s.send(new TextEncoder().encode('abcé\r'));
    expect(h.of('streamData').map((m) => m.data)).toEqual([b64('abc')]);
    h.table.receive({ t: 'streamCredit', id: s.id, bytes: 3 });
    expect(h.of('streamData').map((m) => m.data)).toEqual([b64('abc'), b64('é\r')]);
  });

  it('holds controls until the stream opens, then sends them in order', () => {
    const h = harness();
    const s = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    s.control({ resize: { cols: 100, rows: 30 } });
    expect(h.of('streamControl')).toEqual([]);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: 1 });
    s.control({ resize: { cols: 90, rows: 20 } });
    expect(h.of('streamControl').map((m) => m.control)).toEqual([{ resize: { cols: 100, rows: 30 } }, { resize: { cols: 90, rows: 20 } }]);
  });
});

// b3's review (2026-11-02): the endpoint sends only within the credit this side granted (at the open, plus each refund);
// a chunk past it is the endpoint's fault, and the stream closes `malformed` before the chunk reaches the consumer.
describe('the credit this side granted', () => {
  it('closes `malformed` on a chunk past the credit outstanding, delivering none of it', () => {
    const h = harness(['rl2.streams', 'rl2.read-open']);
    const s = h.table.open({ kind: 'http', credit: 8, http: { url: 'maws-artifact://0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d/live/a', method: 'GET' } }, h.sink, null);
    h.table.receive({ t: 'streamOpened', id: s.id, credit: 1, http: { status: 200, headers: {} } });
    h.table.receive({ t: 'streamData', id: s.id, offset: 0, data: b64('abcdef') });
    s.credit(2); // the consumer took two: four plus two outstanding
    h.table.receive({ t: 'streamData', id: s.id, offset: 6, data: b64('ghij') });
    expect(h.heard.filter(([kind]) => kind === 'data')).toEqual([['data', 0, 'abcdef'], ['data', 6, 'ghij']]);
    h.table.receive({ t: 'streamData', id: s.id, offset: 10, data: b64('k') }); // none left
    expect(h.heard.at(-1)).toEqual(['closed', 'malformed']);
    expect(h.heard.filter(([kind]) => kind === 'data')).toHaveLength(2);
    expect(h.of('streamClose')).toEqual([{ t: 'streamClose', id: s.id, reason: 'malformed' }]);
    expect(h.table.size).toBe(0);
  });
});

describe('ends', () => {
  it('ends every stream sent on a channel with that channel (`carrier`), and keeps one not yet sent', () => {
    const h = harness();
    const a = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    h.table.receive({ t: 'streamOpened', id: a.id, credit: 1 });
    h.table.open({ kind: 'tcp', op: 'op-2', tcp: { forward: 'f' } }, h.sink, null);
    h.channel.current = false;
    const waiting = h.table.open({ kind: 'tcp', op: 'op-3', tcp: { forward: 'f' } }, h.sink, null);
    h.heard.length = 0;
    h.table.onLost();
    expect(h.heard).toEqual([['closed', 'carrier'], ['closed', 'carrier']]);
    expect(h.table.size).toBe(1);
    // what the old channel's endpoint says of them later is not theirs
    h.table.receive({ t: 'streamData', id: a.id, offset: 0, data: b64('x') });
    expect(h.heard).toHaveLength(2);
    h.channel.current = true;
    h.table.onCurrent();
    expect(h.of('streamOpen').at(-1)?.id).toBe(waiting.id);
  });

  it('hears the endpoint’s close, and sends its own once, which nothing answers', () => {
    const h = harness();
    const a = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    h.table.receive({ t: 'streamOpened', id: a.id, credit: 1 });
    h.table.receive({ t: 'streamClose', id: a.id, reason: 'behind' });
    expect(h.heard.at(-1)).toEqual(['closed', 'behind']);
    const b = h.table.open({ kind: 'pty', op: 'op-1', pty: PTY }, h.sink, null);
    b.close();
    b.close();
    expect(h.of('streamClose')).toEqual([{ t: 'streamClose', id: b.id, reason: 'closed' }]);
    expect(h.heard.at(-1)).toEqual(['closed', 'behind']); // the consumer closed it: it hears nothing
    b.send(Buffer.from('late'));
    expect(h.of('streamData')).toEqual([]);
  });
});

// P5 O17 M9a (O17's Interfaces §K): the `browser.screencast` read open, sent only to an endpoint that listed
// `rl2.browser-screencast` beside `rl2.streams` and `rl2.read-open`.
describe('the browser screencast', () => {
  const BROWSER = { appSessionId: 'app-1', epoch: 'e1', tabId: 'b_000000000001', control: { op: 'op-0000000000000001' } };
  const ALL = ['rl2.streams', 'rl2.read-open', 'rl2.browser-screencast'];

  it('closes it `not-offered` at once, sending nothing, when the endpoint lists the read open but not `rl2.browser-screencast`, judged on the channel it goes out on', async () => {
    const h = harness(['rl2.streams', 'rl2.read-open']);
    h.table.open({ kind: 'browser.screencast', browser: BROWSER }, h.sink, null);
    await tick();
    expect(h.heard).toEqual([['closed', 'not-offered']]);
    h.channel.current = false;
    h.heard.length = 0;
    h.table.open({ kind: 'browser.screencast', browser: BROWSER }, h.sink, null);
    h.channel.current = true;
    h.channel.peer = ALL;
    h.table.onCurrent();
    expect(h.of('streamOpen')).toHaveLength(1);
    expect(h.heard).toEqual([]);
  });
});
