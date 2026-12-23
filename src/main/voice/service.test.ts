import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import type { VoiceEvent, VoiceStartResult, VoiceStatus } from '@shared/ipc/schema/voice';
import type { HelperEvent, VoiceBackend } from './backend';
import { clientOf } from '../ipc/clients';
import { VoiceService } from './service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const STATUS: VoiceStatus = { helper: { state: 'ready', path: '/h' }, backend: 'helper', permission: { microphone: 'authorized', speech: 'authorized' }, systemLocale: 'ko-KR', locale: 'ko-KR', supportsOnDevice: true, locales: ['en-US', 'ko-KR'] };

// A backend whose `start` answers when the test says so, and whose sink the test drives.
function fakeBackend() {
  const starts: { captureId: string; locale: string | null; sink: (event: HelperEvent) => void; answer: (result: VoiceStartResult) => void }[] = [];
  const backend = {
    kind: 'helper' as const,
    probe: vi.fn(async () => STATUS),
    start: vi.fn((captureId: string, locale: string | null, sink: (event: HelperEvent) => void) => new Promise<VoiceStartResult>((answer) => starts.push({ captureId, locale, sink, answer }))),
    stop: vi.fn(),
    cancel: vi.fn(),
    dispose: vi.fn(),
  } satisfies VoiceBackend;
  return { backend, starts };
}

// A page and its live ClientRef, as the router hands it at each invoke: the page's end (destroyed, crashed, reloaded)
// ends the client, and the page's next invoke comes from a new one.
type Page = EventEmitter & { id: number; readonly client: ClientRef };
const sender = (id: number): Page => {
  const page = Object.assign(new EventEmitter(), { id, isDestroyed: () => false });
  return Object.defineProperty(page, 'client', { get: () => clientOf(page as never) }) as unknown as Page;
};

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const { backend, starts } = fakeBackend();
  const emitted: VoiceEvent[] = [];
  const service = new VoiceService(backend, { emit: (event) => emitted.push(event), openExternal: async () => {}, e2e: false });
  return { backend, starts, emitted, service };
}

// A capture that the backend accepted and that reported `started`.
async function listening(h: ReturnType<typeof setup>, captureId = A, from = sender(1)) {
  const answer = h.service.start({ captureId, locale: 'en-US' }, from.client);
  h.starts.at(-1)!.answer({ accepted: true });
  await expect(answer).resolves.toEqual({ accepted: true });
  h.starts.at(-1)!.sink({ type: 'permission', id: captureId, microphone: 'authorized', speech: 'authorized' });
  h.starts.at(-1)!.sink({ type: 'started', id: captureId, locale: 'en-US' });
  return { sink: h.starts.at(-1)!.sink, from };
}

describe('voice service owns one capture and drops late events', () => {
  it('accepts one start and answers busy to a second from any sender while the first still awaits its backend', async () => {
    const h = setup();
    const first = h.service.start({ captureId: A, locale: null }, sender(1).client);
    await expect(h.service.start({ captureId: B, locale: null }, sender(1).client)).resolves.toEqual({ accepted: false, reason: 'busy', path: null });
    await expect(h.service.start({ captureId: B, locale: null }, sender(2).client)).resolves.toEqual({ accepted: false, reason: 'busy', path: null });
    expect(h.backend.start).toHaveBeenCalledOnce();
    expect(h.starts[0]).toMatchObject({ captureId: A, locale: null });
    h.starts[0]!.answer({ accepted: true });
    await expect(first).resolves.toEqual({ accepted: true });
  });

  it('forwards permission, started, partial and final for the active capture, then frees the microphone', async () => {
    const h = setup();
    const { sink } = await listening(h);
    sink({ type: 'partial', id: A, text: 'hello' });
    sink({ type: 'final', id: A, text: 'Hello.', timedOut: false });
    expect(h.emitted).toEqual([
      { kind: 'permission', captureId: A, permission: { microphone: 'authorized', speech: 'authorized' } },
      { kind: 'started', captureId: A, locale: 'en-US' },
      { kind: 'partial', captureId: A, text: 'hello' },
      { kind: 'final', captureId: A, text: 'Hello.', timedOut: false },
    ]);
    const next = h.service.start({ captureId: B, locale: null }, sender(1).client);
    expect(h.backend.start).toHaveBeenCalledTimes(2);
    h.starts[1]!.answer({ accepted: true });
    await expect(next).resolves.toEqual({ accepted: true });
  });

  it('drops a partial for another capture id, a partial after the final, and a second started', async () => {
    const h = setup();
    const { sink } = await listening(h);
    sink({ type: 'started', id: A, locale: 'en-US' });
    sink({ type: 'partial', id: B, text: 'not mine' });
    sink({ type: 'final', id: A, text: 'Hello.', timedOut: false });
    sink({ type: 'partial', id: A, text: 'late' });
    expect(h.emitted.map((event) => event.kind)).toEqual(['permission', 'started', 'final']);
  });

  it('forwards an error and clears the capture', async () => {
    const h = setup();
    const { sink } = await listening(h);
    sink({ type: 'error', id: A, code: 'recognition_failed', message: 'Retry' });
    sink({ type: 'partial', id: A, text: 'late' });
    expect(h.emitted.at(-1)).toEqual({ kind: 'error', captureId: A, code: 'recognition_failed', message: 'Retry' });
    h.service.start({ captureId: B, locale: null }, sender(1).client);
    expect(h.backend.start).toHaveBeenCalledTimes(2);
  });

  it('frees the microphone when the backend refuses the start, and answers its reason', async () => {
    const h = setup();
    const answer = h.service.start({ captureId: A, locale: null }, sender(1).client);
    h.starts[0]!.answer({ accepted: false, reason: 'helper_missing', path: '/h' });
    await expect(answer).resolves.toEqual({ accepted: false, reason: 'helper_missing', path: '/h' });
    h.service.start({ captureId: B, locale: null }, sender(1).client);
    expect(h.backend.start).toHaveBeenCalledTimes(2);
  });

  it('cancels a start still awaiting its backend: the backend hears it, the start answers cancelled and a later started is dropped', async () => {
    const h = setup();
    const from = sender(1);
    const answer = h.service.start({ captureId: A, locale: null }, from.client);
    h.service.cancel({ captureId: A }, from.client);
    expect(h.backend.cancel).toHaveBeenCalledExactlyOnceWith(A);
    h.starts[0]!.answer({ accepted: true });
    await expect(answer).resolves.toEqual({ accepted: false, reason: 'cancelled', path: null });
    h.starts[0]!.sink({ type: 'started', id: A, locale: 'en-US' });
    expect(h.emitted).toEqual([]);
  });

  it('cancels the capture whatever its phase, at once, and drops whatever its backend says afterwards', async () => {
    const h = setup();
    const { sink, from } = await listening(h);
    h.service.stop({ captureId: A }, from.client);
    h.service.cancel({ captureId: A }, from.client);
    expect(h.backend.cancel).toHaveBeenCalledExactlyOnceWith(A);
    sink({ type: 'final', id: A, text: 'Hello.', timedOut: false });
    sink({ type: 'cancelled', id: A });
    expect(h.emitted.map((event) => event.kind)).toEqual(['permission', 'started']);
  });

  it('ignores stop and cancel from another window, with a warning', async () => {
    const h = setup();
    await listening(h, A, sender(1));
    h.service.stop({ captureId: A }, sender(2).client);
    h.service.cancel({ captureId: A }, sender(2).client);
    expect(h.backend.stop).not.toHaveBeenCalled();
    expect(h.backend.cancel).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('cancels the capture when its window is destroyed, and follows each window once', async () => {
    const h = setup();
    const from = sender(1);
    const { sink } = await listening(h, A, from);
    sink({ type: 'final', id: A, text: '', timedOut: false });
    await listening(h, B, from);
    expect(from.listenerCount('destroyed')).toBe(1);
    from.emit('destroyed');
    expect(h.backend.cancel).toHaveBeenCalledExactlyOnceWith(B);
    h.service.start({ captureId: A, locale: null }, sender(2).client);
    expect(h.backend.start).toHaveBeenCalledTimes(3);
  });

  it('starts nothing for a client that has already ended, and a live client can start afterwards', async () => {
    const h = setup();
    const gone = sender(1);
    const ended = gone.client;
    gone.emit('destroyed'); // the page went before its start reached the service
    await expect(h.service.start({ captureId: A, locale: null }, ended)).resolves.toEqual({ accepted: false, reason: 'cancelled', path: null });
    expect(h.backend.start).not.toHaveBeenCalled();
    expect(h.backend.cancel).not.toHaveBeenCalled(); // nothing was started, so nothing is cancelled
    const next = h.service.start({ captureId: B, locale: null }, sender(2).client);
    h.starts.at(-1)!.answer({ accepted: true });
    await expect(next).resolves.toEqual({ accepted: true });
  });
});
