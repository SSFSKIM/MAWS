// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §B, §F; D28, D32): the app's side of the
// connectors, composed by main's root over a scripted machine host: the window reporter's reports through main's own
// route, the one-time adoption at the machine host's first streaming, and `connectors.reset` at each streaming of the
// machine host after the first. P5 O15 M2: the app runs on `mawsd` alone, so there is no shape with no machine host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef, type HandlerContext } from '@shared/ipc/client';
import type { CommandName } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { BeforeHook } from '../ipc/router';
import { startAppConnectors, type AppConnectors } from '.';

const ART = '11111111-1111-4111-8111-111111111111';
const LOCAL = 'LocalMachineRef0000000' as MachineRef;
// P5 O7 M5c: every reset names its machine, this Mac's for the machine host's
const RESET = ['connectors.reset', { machine: LOCAL }];

let hook: BeforeHook | null;
let invoked: { name: CommandName; input: unknown; client: string }[];
let emitted: [string, unknown][];
let adopt: ReturnType<typeof vi.fn<() => Promise<{ retry: boolean }>>>;
let logged: string[];
let streams: boolean;
let streamingListeners: Set<() => void>;
let connectors: AppConnectors;

function start() {
  connectors = startAppConnectors({
    local: LOCAL,
    machine: {
      streaming: () => streams,
      onStreaming: (listener) => {
        streamingListeners.add(listener);
        return () => void streamingListeners.delete(listener);
      },
    },
    windowShown: () => ({ shown: () => true, closed: () => false, onChange: () => () => {} }),
    invoke: (async (name: CommandName, input: unknown, context: HandlerContext) => {
      invoked.push({ name, input, client: context.client.id });
      return { ok: true, value: { ok: true } };
    }) as never,
    before: (_names, given) => {
      hook = given;
      return () => {
        hook = null;
      };
    },
    emit: (name, payload) => void emitted.push([name, payload]),
    adopt,
    log: (line) => void logged.push(line),
  });
}
const stream = () => {
  streams = true;
  for (const listener of [...streamingListeners]) listener();
};
const page = endableClientRef('page:3.1');
const lease = () => hook!('connectors.open', { artifactId: ART }, page);
const reports = () => invoked.filter((entry) => entry.name === 'connectors.windowShown');

beforeEach(() => {
  vi.useFakeTimers();
  hook = null;
  invoked = [];
  emitted = [];
  adopt = vi.fn(async () => ({ adopted: 0, left: 0, stopped: false, retry: false }));
  logged = [];
  streams = false;
  streamingListeners = new Set();
});
afterEach(() => {
  connectors.stop();
  vi.useRealTimers();
});

describe('the app’s window reports', () => {
  it('report each page’s window through main’s own route under the page’s client', async () => {
    streams = true;
    start();
    expect(adopt).toHaveBeenCalledOnce();
    await lease();
    expect(reports()).toEqual([{ name: 'connectors.windowShown', input: { shown: true }, client: page.id }]);
    expect(emitted).toEqual([]);
  });
});

describe('the app’s connectors over the machine host', () => {
  it('adopts at the machine host’s first streaming alone, and tells the windows connectors.reset at each one after it', async () => {
    start();
    expect(adopt).not.toHaveBeenCalled();
    stream();
    expect(adopt).toHaveBeenCalledOnce();
    expect(emitted).toEqual([]);
    stream(); // mawsd restarted
    stream();
    expect(adopt).toHaveBeenCalledOnce();
    expect(emitted).toEqual([RESET, RESET]);
  });

  it('adopts at once when the machine host already streams, and resets at its next streaming', () => {
    streams = true;
    start();
    expect(adopt).toHaveBeenCalledOnce();
    stream();
    expect(emitted).toEqual([RESET]);
  });

  it('marks every page unreported at a reset, so a rebuilt lease’s first command reports its window first', async () => {
    start();
    stream();
    await lease();
    await lease();
    expect(reports()).toHaveLength(1);
    stream(); // mawsd restarted: it holds no report
    expect(emitted).toEqual([RESET]);
    await lease(); // the rebuilt lease's first command
    await lease();
    expect(reports()).toHaveLength(2);
  });

  // P5 O4 (whole-branch review): the updated app's first streaming can be a pre-O4 `mawsd`'s, before the build check
  // restarts it; that daemon answers `connectors.adoptGrant` unknown_command, so the pass runs again when the O4 one streams.
  it('adopts again at the next streaming when the machine could not take a record yet, besides the reset', async () => {
    adopt.mockResolvedValueOnce({ retry: true });
    start();
    stream(); // the pre-O4 mawsd
    await vi.advanceTimersByTimeAsync(0);
    expect(adopt).toHaveBeenCalledOnce();
    stream(); // the O4 mawsd the build check restarted it into
    expect(emitted).toEqual([RESET]);
    expect(adopt).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    stream(); // the pass settled: a later restart only resets
    expect(adopt).toHaveBeenCalledTimes(2);
    expect(emitted).toEqual([RESET, RESET]);
  });

  it('never adopts again after a pass the sealer stopped, or one that failed', async () => {
    adopt.mockResolvedValueOnce({ adopted: 0, left: 1, stopped: true, retry: false } as never);
    start();
    stream();
    await vi.advanceTimersByTimeAsync(0);
    stream();
    stream();
    expect(adopt).toHaveBeenCalledOnce();
    connectors.stop();
    adopt.mockReset();
    adopt.mockRejectedValueOnce(new Error('the legacy directory could not be read'));
    streamingListeners.clear();
    streams = false;
    start();
    stream();
    await vi.advanceTimersByTimeAsync(0);
    stream();
    expect(adopt).toHaveBeenCalledOnce();
  });

  it('runs a pass the machine could not complete again at once when the machine host streamed while it ran', async () => {
    let finish!: (value: { retry: boolean }) => void;
    adopt.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    start();
    stream();
    stream(); // restarted while the first pass waits (on the Keychain's prompt, say)
    expect(adopt).toHaveBeenCalledOnce(); // never two passes at once
    expect(emitted).toEqual([RESET]);
    finish({ retry: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(adopt).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    stream();
    expect(adopt).toHaveBeenCalledTimes(2);
  });
});
