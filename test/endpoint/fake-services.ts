// `EndpointServices` as `mawsd` will give them (O2's seam), for the endpoint's suites before O2 lands: a scratch profile
// with its state directory (0700), the machine's ref, and a log the suite reads. Nothing here touches the owner's
// profile: every directory is a fresh temporary one.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ArtifactKind } from '@shared/artifacts/entity';
import { BrowserRefused, type BrowserFeed, type BrowserFrame, type BrowserInput, type BrowserInventory, type BrowserSubscription } from '@shared/browser/screencast';
import { ENGINE_OPENING_CAPABILITY, PEER_CAPABILITIES, type DocumentsOpen } from '@shared/host/socket-protocol';
import type { NewHostEntry } from '@shared/ipc/schema/channel';
import type { MachineRef } from '@shared/machine/ref';
import { endpointLibrary, type ContentLookup } from '../../src/services/artifacts/scheme/endpoint-library';
import type { EndpointServices } from '../../src/endpoint/services';

/** `recorded`: each entry handed to the project channel's journal (P5 O8 M7b), in order. */
export type FakeServices = EndpointServices & { lines: string[]; holds: Set<string>; recorded: NewHostEntry[]; activities: { count: number }; cleanup(): void };

/** A fresh ref as `mawsd` mints one: 22 base64url characters, or `<prefix>_` and 22 under a delegation. */
export const mintRef = (prefix?: string) => `${prefix === undefined ? '' : `${prefix}_`}${randomBytes(16).toString('base64url')}` as MachineRef;

export function fakeServices(options: { ref?: MachineRef; kind?: 'unit' | 'private'; profileDir?: string } = {}): FakeServices {
  const profileDir = options.profileDir ?? fs.mkdtempSync(join(tmpdir(), 'endpoint-profile-'));
  const stateDir = join(profileDir, 'mawsd', 'endpoint');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(join(profileDir, 'mawsd'), 0o700);
  fs.chmodSync(stateDir, 0o700);
  const lines: string[] = [];
  const holds = new Set<string>();
  const activities = { count: 0 };
  const recorded: NewHostEntry[] = [];
  const none = () => () => {};
  return {
    machine: { ref: options.ref ?? mintRef(), profileDir, stateDir, kind: options.kind ?? 'private' },
    // the question sheet's C6.1: the machine's index holds none of the sessions a sheet's resolver asks it of (`sheet.session`)
    dispatch: async (owner, name) =>
      owner === 'machine' && name === 'sheet.session' ? { t: 'res', id: '0', ok: true, value: { placement: null } } : { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `the fake services dispatch nothing (${name})` } },
    onEvent: none,
    onAttachment: none,
    onFrame: none,
    documents: { open: () => false, close: () => {}, frame: () => false, onClosed: none },
    onUpstream: none,
    hold(reason) {
      const id = `${reason}#${holds.size}`;
      holds.add(id);
      return () => void holds.delete(id);
    },
    interest: { report: () => {}, drop: () => {} },
    artifacts: { fetch: async () => ({ status: 404, headers: {}, body: null }) }, // P5 O5 M2
    // P5 O7 M5c: a port that asks no device (client-port.test.ts serves the real front's instead)
    clientPort: { serve: () => ({ answer: () => {}, close: () => {} }) },
    // P5 O17 M9a: no agent browser on this machine (fakeBrowser installs one a suite drives)
    browser: {
      inventory: () => ({ epoch: 'none', tabs: [], selected: null, state: 'unavailable', reason: 'no browser here' }),
      watchInventory: (_appSessionId, changed) => (changed({ epoch: 'none', tabs: [], selected: null, state: 'unavailable', reason: 'no browser here' }), () => {}),
      open: () => Promise.reject(new BrowserRefused('unavailable', 'no browser here')),
    },
    // P5 O7 M8: an engine host of this build behind the link (a suite stands in an older one by replacing it); RW5: but
    // for its light opening, which a suite of it lists: the rest are of the stream an event at a time
    engineHostLists: (capability) => capability !== ENGINE_OPENING_CAPABILITY && (PEER_CAPABILITIES.engineHost as readonly string[]).includes(capability),
    engineHostOffers(capability) { return this.engineHostLists(capability); }, // RW10 X9: never parked, unless a suite says
    // P5 O8 M7b: the project channel's journal, which keeps what it is handed (a suite reads `recorded`)
    channel: { record: (entry) => void recorded.push(entry) },
    log: (line) => void lines.push(line),
    lines,
    holds,
    recorded,
    activities,
    activity: () => void (activities.count += 1), // P5 Decision Log 273
    cleanup: () => fs.rmSync(profileDir, { recursive: true, force: true }),
  };
}

/**
 * P5 O7 M5b: a real `artifacts.fetch` over a scratch store, in place of the fake's 404: the artifact endpoint's own library
 * (endpoint-library.ts, the scheme's handler: its headers, ranges, the bridge script in an `html` page) over an
 * `artifacts.content` that answers the files `put` here, under the profile. A path never put, or a revision but 1 or
 * `live`, is the store's not-found. `fetches` counts the requests the handler answered.
 */
export function scratchArtifacts(
  services: FakeServices,
  options: {
    /**
     * P5 O7 M5b: a retention sweep landing between a lookup's answer and the handler's open of the file (the window E3's
     * holds close): asked of each file the lookup answers, true collects it, so the open finds nothing (the store's 404).
     */
    sweep?: (artifactId: string, path: string) => boolean;
  } = {},
): { put(artifactId: string, path: string, content: string | Uint8Array, kind?: ArtifactKind): void; fetches: () => number } {
  const root = join(services.machine.profileDir, 'scratch-artifacts');
  const files = new Map<string, { disk: string; kind: ArtifactKind; size: number; sha256: string }>();
  const content: ContentLookup = async ({ artifactId, revision, path }) => {
    const file = files.get(`${artifactId}\n${path ?? ''}`);
    if (file === undefined || (revision !== undefined && revision !== 1)) return { ok: false, error: { code: 'internal', message: 'not found' } };
    if (options.sweep?.(artifactId, path!)) {
      fs.rmSync(file.disk, { force: true });
      files.delete(`${artifactId}\n${path ?? ''}`);
    }
    return { ok: true, value: { revision: 1, kind: file.kind, name: basename(path!), size: file.size, sha256: file.sha256, path: file.disk } };
  };
  let fetches = 0;
  services.artifacts = endpointLibrary(content, () => void fetches++);
  return {
    put(artifactId, path, data, kind = path.endsWith('.html') ? 'html' : 'file') {
      const disk = join(root, artifactId, ...path.split('/'));
      fs.mkdirSync(join(disk, '..'), { recursive: true });
      fs.writeFileSync(disk, data);
      const bytes = fs.readFileSync(disk);
      files.set(`${artifactId}\n${path}`, { disk, kind, size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
    },
    fetches: () => fetches,
  };
}

/** P5 O7 M5b: one endpoint document channel as the fake host port holds it. */
export type FakeDocumentChannel = { open: DocumentsOpen; received: Uint8Array[]; ended: 'endpoint' | 'host' | 'reset' | 'upstream' | null };

/**
 * P5 O7 M5b: `documents` over a fake host port, in place of the fake's stub (which opens nothing): the endpoint's document
 * channels as `mawsd` relays them to the engine host (daemon.ts' `EndpointChannel`). Each open is kept with the frames the
 * endpoint wrote to it (`received`) and how it ended; `send` is a host frame on a channel, through `onFrame` as `mawsd`
 * hands it (`{owner: 'engine-host', channel, bytes}`), and `end` the host's or the link's end of one (`onClosed`).
 * `refuse` makes the next opens answer false (no engine-host link). Installed before the endpoint starts.
 */
export function fakeDocuments(services: FakeServices): {
  channels: Map<number, FakeDocumentChannel>;
  /** The channel the endpoint opened last. */
  last(): FakeDocumentChannel & { channel: number };
  send(channel: number, bytes: Uint8Array): void;
  end(channel: number, reason: 'host' | 'reset' | 'upstream'): void;
  refuse: boolean;
} {
  const channels = new Map<number, FakeDocumentChannel>();
  const frames = new Set<Parameters<FakeServices['onFrame']>[0]>();
  const closed = new Set<(channel: number, reason: 'host' | 'reset' | 'upstream') => void>();
  const others = services.onFrame;
  services.onFrame = (listener) => {
    const off = others(listener);
    frames.add(listener);
    return () => {
      off();
      frames.delete(listener);
    };
  };
  const fake = {
    channels,
    refuse: false,
    last() {
      const [channel, held] = [...channels].at(-1)!;
      return { channel, ...held };
    },
    send(channel: number, bytes: Uint8Array) {
      if (channels.get(channel)?.ended !== null) return;
      for (const listener of [...frames]) listener({ owner: 'engine-host', channel, bytes });
    },
    end(channel: number, reason: 'host' | 'reset' | 'upstream') {
      const held = channels.get(channel);
      if (held === undefined || held.ended !== null) return;
      held.ended = reason;
      for (const listener of [...closed]) listener(channel, reason);
    },
  };
  services.documents = {
    open(message) {
      if (fake.refuse || message.channel < 2 ** 31 || channels.get(message.channel)?.ended === null) return false;
      channels.set(message.channel, { open: message, received: [], ended: null });
      return true;
    },
    close(channel) {
      const held = channels.get(channel);
      if (held !== undefined && held.ended === null) held.ended = 'endpoint';
    },
    frame(channel, bytes) {
      const held = channels.get(channel);
      if (held === undefined || held.ended !== null) return false;
      held.received.push(bytes.slice());
      return true;
    },
    onClosed: (listener) => (closed.add(listener), () => void closed.delete(listener)),
  };
  return fake;
}

/**
 * P5 O7 M5b: the engine host's E3 asset holds as the endpoint reaches them (`artifacts.holdAssets`, `artifacts.releaseAssets`
 * through `dispatch`), in front of whatever answers the rest. `held(artifactId, ref)` says whether a hold names it now;
 * `refuse` answers a hold as an older host would (no such command). Installed after the endpoint starts (its dispatch is
 * read at each call). P5 O7 M5c: `until`, while set, holds each hold's answer until it settles; `asked` counts the holds
 * asked, `releaseAsked` the releases.
 */
export function fakeAssetHolds(services: FakeServices): {
  held(artifactId: string, ref: string): boolean;
  taken: () => number;
  released: () => number;
  asked: () => number;
  releaseAsked: () => number;
  refuse: boolean;
  until: Promise<void> | null;
} {
  const holds = new Map<string, { artifactId: string; refs: string[] }>();
  let [taken, released, asked, releaseAsked] = [0, 0, 0, 0];
  const others = services.dispatch;
  const fake = {
    refuse: false,
    until: null as Promise<void> | null,
    held: (artifactId: string, ref: string) => [...holds.values()].some((hold) => hold.artifactId === artifactId && hold.refs.includes(ref)),
    taken: () => taken,
    released: () => released,
    asked: () => asked,
    releaseAsked: () => releaseAsked,
  };
  services.dispatch = async (owner, name, input, client) => {
    if (owner !== 'engine-host' || (name !== 'artifacts.holdAssets' && name !== 'artifacts.releaseAssets')) return others(owner, name, input, client);
    if (fake.refuse) return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `${name} is not a command of this host` } };
    if (name === 'artifacts.holdAssets') {
      asked++;
      if (fake.until !== null) await fake.until;
      const { artifactId, refs } = input as { artifactId: string; refs: string[] };
      const assetHoldId = randomUUID();
      holds.set(assetHoldId, { artifactId, refs });
      taken++;
      return { t: 'res', id: '0', ok: true, value: { assetHoldId } };
    }
    releaseAsked++;
    const released_ = holds.delete((input as { assetHoldId: string }).assetHoldId);
    if (released_) released++;
    return { t: 'res', id: '0', ok: true, value: { released: released_ } };
  };
  return fake;
}

/** P5 O17 M9a: one viewer's subscription the fake browser opened, which a suite drives as the producer would. */
export type FakeView = {
  input: { appSessionId: string; epoch: string; tabId: string; control: boolean };
  acks: number[];
  inputs: Array<[number, BrowserInput]>;
  /** The next input's rejection, the subscription left as it is (an engine-side failure, or a refusal the producer does not also end it with). */
  failInput: Error | null;
  /** Closed by its viewer (the endpoint), or ended by the producer. */
  closed: boolean;
  /** A frame of the tab to the viewer: `seq`, a JPEG of `jpegBytes`. */
  frame(seq: number, jpegBytes?: number): BrowserFrame;
  /** The producer ends the subscription with its own word (`browserEngine.ended`'s, a route's period end's). */
  end(reason: string): void;
};

/**
 * P5 O17 M9a: `EndpointServices.browser` as `mawsd`'s feed seam gives it (§G), over inventories the suite sets per session:
 * `open` refuses as the real feed does (another epoch `engine_changed`, an unavailable reading `unavailable`, a tab the
 * inventory doesn't hold `tab_closed`, a second controlling viewer of a tab `control_busy`); `refuse` refuses the next
 * open with its word; `opening`, while set, holds each open's answer until it settles; `framed`, a frame sent in the step
 * an open is answered, before the opener has run (the producer's first paint). Installed before or after the endpoint
 * starts (its services are read at each use).
 */
export function fakeBrowser(services: FakeServices): {
  set(appSessionId: string, inventory: Partial<BrowserInventory>): BrowserInventory;
  inventory(appSessionId: string): BrowserInventory;
  views: FakeView[];
  watchers(appSessionId: string): number;
  refuse: string | null;
  opening: Promise<void> | null;
  framed: boolean;
} {
  const inventories = new Map<string, BrowserInventory>();
  const watching = new Map<string, Set<(inventory: BrowserInventory) => void>>();
  const blank = (): BrowserInventory => ({ epoch: 'none', tabs: [], selected: null, state: 'unavailable', reason: 'no browser on this session' });
  const fake = {
    views: [] as FakeView[],
    refuse: null as string | null,
    opening: null as Promise<void> | null,
    framed: false,
    inventory: (appSessionId: string) => inventories.get(appSessionId) ?? blank(),
    set(appSessionId: string, fields: Partial<BrowserInventory>): BrowserInventory {
      const next: BrowserInventory = { ...fake.inventory(appSessionId), state: 'ready', ...fields };
      if (next.state === 'ready') delete next.reason;
      inventories.set(appSessionId, next);
      for (const changed of [...(watching.get(appSessionId) ?? [])]) changed(next);
      return next;
    },
    watchers: (appSessionId: string) => watching.get(appSessionId)?.size ?? 0,
  };
  const feed: BrowserFeed = {
    inventory: (appSessionId) => fake.inventory(appSessionId),
    watchInventory(appSessionId, changed) {
      let set = watching.get(appSessionId);
      if (set === undefined) watching.set(appSessionId, (set = new Set()));
      set.add(changed);
      changed(fake.inventory(appSessionId));
      return () => void set.delete(changed);
    },
    async open(input, sink) {
      if (fake.opening !== null) await fake.opening;
      const refused = fake.refuse;
      fake.refuse = null;
      if (refused !== null) throw new BrowserRefused(refused);
      const inventory = fake.inventory(input.appSessionId);
      if (inventory.epoch !== input.epoch) throw new BrowserRefused('engine_changed');
      if (inventory.state !== 'ready') throw new BrowserRefused('unavailable', inventory.reason);
      if (!inventory.tabs.some((tab) => tab.tabId === input.tabId)) throw new BrowserRefused('tab_closed');
      if (input.control && fake.views.some((v) => !v.closed && v.input.control && v.input.appSessionId === input.appSessionId && v.input.tabId === input.tabId)) throw new BrowserRefused('control_busy');
      const view: FakeView = {
        input: { ...input },
        acks: [],
        inputs: [],
        failInput: null,
        closed: false,
        frame(seq, jpegBytes = 64) {
          const frame: BrowserFrame = { epoch: input.epoch, tabId: input.tabId, seq, capturedAt: seq * 100, width: 640, height: 400, viewport: { width: 1280, height: 800 }, jpeg: Uint8Array.from({ length: jpegBytes }, (_, i) => (i + seq) & 0xff) };
          if (!view.closed) sink.frame(frame);
          return frame;
        },
        end(reason) {
          if (view.closed) return;
          view.closed = true;
          sink.closed(reason);
        },
      };
      fake.views.push(view);
      const subscription: BrowserSubscription = {
        ack: (seq) => void (view.closed || view.acks.push(seq)),
        input: async (seq, event) => {
          if (view.closed) throw new BrowserRefused('closed');
          if (!view.input.control) throw new BrowserRefused('read_only');
          const failed = view.failInput;
          view.failInput = null;
          if (failed !== null) throw failed;
          view.inputs.push([seq, event]);
        },
        close: () => void (view.closed = true),
      };
      if (fake.framed) queueMicrotask(() => view.frame(1));
      return subscription;
    },
  };
  services.browser = feed;
  return fake;
}
