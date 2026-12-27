// The page's side of a code frame (the mod client repair's U5): what it frames, how it is let go, and each way it is
// ended. The frame here is a port a test answers on; the real one is the built app's (e2e/mod-client.spec.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameModules, FromFrame, ToFrame } from '@shared/client-frame/protocol';
import { FRAME_HELLO, MESSAGES_PER_SECOND } from '@shared/client-frame/protocol';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { CodeFrame, LOAD_MS, TURN_MS, type FrameEnd } from './host';

const TOKEN = 'ab'.repeat(16);
const URL = `maws-artifact://${TOKEN}/frame.html`;
const MODULES: FrameModules = {
  runtime: 'claude:surface-runtime',
  files: [{ key: 'surface:///board.tsx', source: 'a' }, { key: 'claude:surface-runtime', source: 'b' }],
  modules: [{ module: 'hooks/board.tsx', entry: 'surface:///board.tsx', component: 'default' }],
  limits: { nodes: 1 },
};

// A port pair answered in this thread, so fake timers hold.
class FakePort {
  other!: FakePort;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  heard: unknown[] = [];
  closed = false;
  postMessage(data: unknown) {
    this.other.heard.push(data);
    this.other.onmessage?.({ data });
  }
  close() {
    this.closed = true;
  }
}
class FakeChannel {
  port1 = new FakePort();
  port2 = new FakePort();
  constructor() {
    this.port1.other = this.port2;
    this.port2.other = this.port1;
  }
}

let fake: FakeClient;
let ends: FrameEnd[];
let messages: FromFrame[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MessageChannel', FakeChannel);
  fake = fakeClient({ 'layout.codeFrame': { token: TOKEN, url: URL }, 'layout.releaseFrame': undefined });
  ends = [];
  messages = [];
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = () => new CodeFrame(fake.client, MODULES, { onMessage: (message) => messages.push(message), onEnd: (end) => ends.push(end) });
const element = () => document.querySelector<HTMLIFrameElement>('iframe[data-code-frame]')!;

/** The frame loads and takes its port. Answers its side: what it was sent, and what it says. */
async function loads() {
  await vi.advanceTimersByTimeAsync(0);
  let port!: FakePort;
  vi.spyOn(element().contentWindow!, 'postMessage').mockImplementation(((hello: unknown, _to: unknown, [given]: [FakePort]) => {
    expect(hello).toBe(FRAME_HELLO);
    port = given;
  }) as never);
  element().dispatchEvent(new Event('load'));
  return { port, say: (message: FromFrame | { type: string }) => port.postMessage(JSON.stringify(message)), sent: () => port.heard.map((data) => JSON.parse(data as string) as ToFrame) };
}

describe('CodeFrame', () => {
  it('frames the address main gave in a sandbox of scripts alone, out of sight, and hands it the modules by file name', async () => {
    open();
    const frame = await loads();
    expect(fake.invoked('layout.codeFrame')).toEqual([{ files: MODULES.files }]);
    expect([element().getAttribute('sandbox'), element().getAttribute('allow'), element().getAttribute('src'), element().getAttribute('aria-hidden')]).toEqual(['allow-scripts', '', URL, 'true']);
    expect(frame.sent()).toEqual([{ type: 'load', runtime: '1.js', limits: { nodes: 1 }, modules: [{ module: 'hooks/board.tsx', file: '0.js', component: 'default' }] }]);
  });

  it('holds what it is sent until it has loaded, and knows when it was dealt with', async () => {
    const code = open();
    code.send({ type: 'render', id: 1 });
    const frame = await loads();
    expect(frame.sent()).toHaveLength(1);
    frame.say({ type: 'loaded' });
    const turn = code.send({ type: 'render', id: 2 });
    expect(frame.sent().slice(1).map(({ type }) => type)).toEqual(['render', 'ping', 'render']);
    frame.say({ type: 'pong', turn: 1 }); // for the first; the second falls under the next
    expect(code.handled(turn)).toBe(false);
    const settled = vi.fn();
    void code.settled(turn).then(settled);
    frame.say({ type: 'pong', turn: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(code.handled(turn)).toBe(true);
    expect(settled).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(TURN_MS * 3);
    expect(ends, 'an idle frame owes nothing').toEqual([]);
  });

  it('let go, it leaves no element and no address, and says nothing', async () => {
    const code = open();
    const frame = await loads();
    frame.say({ type: 'loaded' });
    code.end();
    expect(element()).toBeNull();
    expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
    expect(ends).toEqual([]);
  });

  it('let go before main answered, gives back the address it then gets', async () => {
    open().end();
    await vi.advanceTimersByTimeAsync(0);
    expect(element()).toBeNull();
    expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
  });

  type Loaded = Awaited<ReturnType<typeof loads>>;
  const failures: [string, (frame: Loaded, code: CodeFrame) => unknown, Partial<FrameEnd>][] = [
    ['it does not load in time', () => vi.advanceTimersByTimeAsync(LOAD_MS), { during: 'load' }],
    ['its code does not load', (frame) => frame.say({ type: 'failed', message: 'x is not defined' }), { during: 'load', reason: 'x is not defined' }],
    ['it stops answering', async (frame, code) => {
      frame.say({ type: 'loaded' });
      code.send({ type: 'render', id: 1 });
      await vi.advanceTimersByTimeAsync(TURN_MS);
    }, { during: 'run', reason: 'it stopped answering' }],
    ['it says what is off the protocol', (frame) => frame.port.postMessage({ type: 'loaded' }), { during: 'run' }],
    ['it says too much', (frame) => {
      for (let n = 0; n <= MESSAGES_PER_SECOND * 2; n += 1) frame.say({ type: 'schedule', id: 1 });
    }, { during: 'run', reason: 'it sent more than MAWS reads' }],
    ['it says it at too great a length', (frame) => {
      for (let n = 0; n < 40; n += 1) frame.say({ type: 'drawn', id: 1, tree: 'x'.repeat(500_000), pointer: false, key: false });
    }, { during: 'run', reason: 'it sent more than MAWS reads' }],
    ['it loads another page', () => element().dispatchEvent(new Event('load')), { during: 'run', reason: 'it left the page it was given' }],
  ];
  it.each(failures)('is ended, once and for good, when %s', async (_name, fails, end) => {
    const code = open();
    const frame = await loads();
    await fails(frame, code);
    expect(ends).toEqual([expect.objectContaining(end)]);
    expect(element()).toBeNull();
    expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
    const heard = messages.length;
    frame.say({ type: 'schedule', id: 1 });
    code.send({ type: 'render', id: 1 });
    await vi.advanceTimersByTimeAsync(LOAD_MS + TURN_MS);
    expect([messages.length, ends.length]).toEqual([heard, 1]);
  });

  it('is not blamed for a time the page itself was held', async () => {
    const code = open();
    const frame = await loads();
    frame.say({ type: 'loaded' });
    code.send({ type: 'render', id: 1 });
    vi.setSystemTime(Date.now() + 60_000); // the machine slept: its clock is past the bound before the timer runs
    await vi.advanceTimersByTimeAsync(TURN_MS);
    expect(ends).toEqual([]);
    await vi.advanceTimersByTimeAsync(TURN_MS);
    expect(ends).toHaveLength(1);
  });

  it('ends with main’s words where main gives no address', async () => {
    const refusing = fakeClient();
    new CodeFrame(refusing.client, MODULES, { onMessage: () => {}, onEnd: (end) => ends.push(end) });
    vi.useRealTimers();
    await refusing.fail('layout.codeFrame', 'too many file frames in this window');
    expect(ends).toEqual([{ during: 'load', reason: 'too many file frames in this window' }]);
  });
});
