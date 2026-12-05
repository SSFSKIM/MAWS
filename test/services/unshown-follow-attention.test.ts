// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): the "turn ended with an
// error" Needs-you item of a session written outside MAWS reaches the attention service only through its follow's
// batches. Its follow sends events, so it is kept while the session's tab stays open and unshown, and a turn that fails
// on an API error, written into the transcript from outside, still raises the item.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { FsService, type InterestSource } from '../../src/engine-host/fs/service';
import { DEBOUNCE_MS, SETTLE_MS } from '../../src/engine-host/fs/watcher';
import { startAttentionService } from '../../src/services/attention/service';
import { longTranscript, LONG_DIR as DIR, LONG_SESSION as SESSION } from '../support/long-transcript';
import { StoreFixture } from '../support/store-fixture';

const APP = 'app-unshown' as AppSessionId;

let fixture: StoreFixture;
let fs: FsService | null = null;
beforeEach(async () => {
  fixture = await StoreFixture.create();
});
afterEach(async () => {
  fs?.stop();
  await fixture.dispose();
});

// One turn that fails on an API error, as the engine writes it: the prompt, the error as the assistant's message, and
// the turn's end. Synthetic content only.
function failedTurn(parent: string): string[] {
  const at = new Date().toISOString();
  const base = { sessionId: SESSION, cwd: DIR, version: '2.1.312', isSidechain: false, userType: 'external', timestamp: at };
  return [
    JSON.stringify({ ...base, type: 'user', uuid: 'u-fail', parentUuid: parent, message: { role: 'user', content: 'one more' } }),
    JSON.stringify({ ...base, type: 'assistant', uuid: 'a-fail', parentUuid: 'u-fail', isApiErrorMessage: true, message: { id: 'msg_fail', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }] } }),
    JSON.stringify({ ...base, type: 'system', subtype: 'turn_duration', uuid: 'd-fail', parentUuid: 'a-fail', durationMs: 1000 }),
  ];
}

it('an unshown tab of a session written outside MAWS keeps its follow, and a failed turn written there raises the Needs-you item', async () => {
  const path = await fixture.addTranscript(DIR, SESSION, longTranscript(3));
  const listeners = new Map<string, ((payload: unknown) => void)[]>();
  const changed: AttentionItem[][] = [];
  fs = new FsService({
    paths: fixture.paths,
    emit: (name, payload) => (listeners.get(name)?.forEach((listener) => listener(payload)), true),
    reconcileMs: 20,
    releaseMs: 150,
    followStatMs: 50,
  });
  const attention = startAttentionService({
    onEvent: (<N extends EventName>(name: N, listener: (payload: EventPayload<N>) => void) => {
      listeners.set(name, [...(listeners.get(name) ?? []), listener as (payload: unknown) => void]);
      return () => {};
    }) as never,
    onState: () => () => {},
    dispatch: (async () => ({ ok: true, value: { event: null } })) as never,
    store: { list: async () => [], replaceForSession: async () => {}, retireForSession: async () => {} },
    emit: ((name: EventName, payload: { items: AttentionItem[] }) => (name === 'attention.changed' && changed.push(payload.items), true)) as never,
    register: () => {},
    log: () => {},
  });
  await attention.ready;
  await fs.start();
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
  fs.bind([{ sessionId: SESSION, appSessionId: APP }]);
  // the tab was shown once (its first page followed it), and is now open behind another
  const shown: InterestSource = { set: () => new Set([APP]), shown: () => new Set(), onChange: () => () => {} };
  fs.watchInterest(shown);
  await fs.eventsSnapshot(APP, null);
  await new Promise((resolve) => setTimeout(resolve, 600)); // past the release time, unshown
  expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]);
  await fixture.appendLines(path, failedTurn('d3'));
  await expect.poll(() => changed.at(-1)?.map((item) => item.kind), { timeout: 3_000, interval: 25 }).toEqual(['error']);
  attention.stop();
});
