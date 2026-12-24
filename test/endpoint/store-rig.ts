// A rig for the hosted store's engine suites: the engine as the endpoint builds it (its state directory and
// `store-synced.json` real, under an enrollment written by the test), against the hub's double (store-hub.ts) and the
// kind made for the test (store-kind.ts). A "daemon" is one engine over that state; a second one over the same state
// directory is the daemon started again after a release. The rig plays the hub link's part: a welcome, the `store-ask`
// the relay sends, and the link's end. A suite of presses gives the press check's context; with none, the org's state is
// never held, so no press is asked for.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSigningKey, keyId, NO_CERTIFICATES, type StoreReadyFrame } from 'org-protocol';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import { EndpointState } from '../../src/endpoint/state/store';
import { answeredIn, StoreEngine, syncedIn } from '../../src/endpoint/store/engine';
import type { StoreKind } from '../../src/endpoint/store/kind';
import type { StoreTiming } from '../../src/endpoint/store/timing';
import { StoreHub } from './store-hub';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls `check` every 10 ms until it holds, or fails naming `what`. */
export async function until(check: () => boolean, what: string, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(10);
  }
}

/** Fast clocks for the suites: every wait a few milliseconds, the slow pass off unless a test sets it. */
export const FAST: Partial<StoreTiming> = {
  pollMs: 60 * 60_000,
  retry: { firstMs: 40, capMs: 200 },
  orgRetry: { firstMs: 10, capMs: 40 },
  pressRetry: { firstMs: 40, capMs: 200 },
  answerRetry: { firstMs: 40, capMs: 200 },
  stallMs: 2_000,
};

/** A press check that holds no org state: no press is asked for. */
function noPresses(link: PressCheckContext['link'], readOnly: () => boolean, now: () => number): PressCheckContext {
  return {
    ref: () => ENROLLED.ref,
    org: () => null,
    link,
    readOnly,
    ranks: () => Promise.reject(new Error('no org state is held')),
    sheet: { ranks: () => Promise.reject(new Error('no org state is held')), dispatch: () => Promise.reject(new Error('no spine')), bindings: { ready: () => false, of: () => null, record: () => null }, records: { record: () => null } },
    kind: () => null,
    now,
    log: () => {},
  };
}

export type Enrollment = { org: string; hub: string; recoveryPub: string; ref: string };

/** A state directory enrolled as `enrollment` (the files the engine's `of` is read from, nothing else). */
export async function enrolledState(dir: string, enrollment: Enrollment): Promise<void> {
  const state = EndpointState.open(dir);
  const key = await generateSigningKey(true);
  const kid = await keyId(key.pub);
  state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: new Date().toISOString() });
  state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
  state.setEnrollment({ version: 1, state: 'org-listed', name: 'mini', ref: enrollment.ref, org: enrollment.org, hub: enrollment.hub, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'word' }, at: new Date().toISOString() });
  state.setOrg({ version: 1, org: enrollment.org, pinned: { roots: ['root'], recoveryPub: enrollment.recoveryPub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
}

export const ENROLLED: Enrollment = { org: 'org-store', hub: 'https://hub.test', recoveryPub: 'recovery-one', ref: 'mref-store-0000001' };

/** One engine over the state in `dir`, against `hub`, given `kinds`. */
export type DaemonOptions = {
  readOnly?: { value: boolean };
  readOrg?: () => Promise<boolean>;
  timing?: Partial<StoreTiming>;
  /** The press check's context, given the engine's `link`; none: no press is asked for. */
  check?: (link: PressCheckContext['link']) => PressCheckContext;
  /** The engine's clock (the record of answers' among it); Date.now otherwise. */
  now?: () => number;
  /** Whether sminos's link to the endpoint is whole; always, where not given. */
  linked?: () => boolean;
  /** Writes of `store-answered.json` to refuse, counted down. */
  answeredFaults?: { writes: number };
};

export function daemon(dir: string, hub: StoreHub, kinds: StoreKind[], options: DaemonOptions = {}) {
  const lines: string[] = [];
  const frames: StoreReadyFrame[] = [];
  const holds = new Set<number>();
  let holdId = 0;
  const state = { current: EndpointState.open(dir, { log: (line) => lines.push(line) }) };
  const readOnly = options.readOnly ?? { value: false };
  const now = options.now ?? (() => Date.now());
  const link: PressCheckContext['link'] = () => engine.link();
  const answered = answeredIn(() => state.current);
  const faults = options.answeredFaults;
  const written = () => {
    const enrollment = state.current.enrollment;
    return enrollment === null ? null : { hub: enrollment.hub, credentials: enrollment.credentials, ref: ENROLLED.ref };
  };
  const engine: StoreEngine = new StoreEngine({
    kinds,
    // the enrollment as written, read with no await, as the endpoint's `enrollment` and `target` are
    enrollment: () => written(),
    target: () => (state.current.enrollment?.state === 'org-listed' ? written() : null),
    http: { fetch: hub.fetch, sleep: (ms) => sleep(Math.min(ms, 10)), now: () => Date.now() },
    send: (frame) => (frames.push(frame), true),
    readOrg: options.readOrg ?? (async () => true),
    readOnly: () => readOnly.value,
    ...(options.linked === undefined ? {} : { linked: options.linked }),
    synced: syncedIn(() => state.current),
    check: options.check?.(link) ?? noPresses(link, () => readOnly.value, now),
    answered: {
      read: () => answered.read(),
      write: (next) => {
        if (faults !== undefined && faults.writes > 0) {
          faults.writes -= 1;
          throw new Error('the disk refused the write');
        }
        answered.write(next);
      },
    },
    scratch: () => state.current.subdirectory('store-presses'),
    hold: () => {
      const id = ++holdId;
      holds.add(id);
      return () => void holds.delete(id);
    },
    now,
    log: (line) => void lines.push(line),
    timing: { ...FAST, ...options.timing },
  });
  engine.start();
  return {
    engine,
    lines,
    frames,
    holds,
    readOnly,
    state,
    /** The hub link welcomed with the hub's capabilities, the relay's ask sent on it; answers the ask. */
    connect(fields: Parameters<StoreHub['ask']>[0] = {}) {
      const link = hub.connect();
      engine.welcomed(hub.welcomeCapabilities());
      const ask = hub.ask(fields);
      if (hub.keepsStore) engine.asked(ask);
      return { link, ask };
    },
    /** The link ended. */
    drop() {
      engine.ended();
    },
    /** Nothing in flight: no pass holds the daemon. */
    async idle(what = 'the passes to settle'): Promise<void> {
      await sleep(20);
      await until(() => holds.size === 0, what);
      await sleep(20);
      await until(() => holds.size === 0, what);
    },
    stop: () => engine.stop(),
    /**
     * Stopped, and the passes it left going ended: what a suite whose passes run a scripted door waits for before its
     * scratch is removed. `stop` waits for no pass (a kill leaves one going), and a pass's door is a process of its own,
     * which logs its run under the scratch.
     */
    async over(): Promise<void> {
      await engine.stop();
      await until(() => holds.size === 0, 'end of the passes the stopped daemon left going');
    },
  };
}

/**
 * A scratch directory, removed by `cleanup`. Nothing else may still write under it: a file a process adds mid-removal
 * fails the rmdir with ENOTEMPTY, and `maxRetries` does not help, since node retries the rmdir alone and never the file
 * (`daemon`'s `over` waits for a door's run).
 */
export function scratch(cleanups: Array<() => void>, prefix = 'maws-store-'): string {
  const dir = fs.mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
