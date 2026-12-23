// The hub's double (store-hub.ts) held to H0 (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1, "The
// hub's double is held to H0, not to this engine"): it answers every step of H0's transcripts (`STORE_TRANSCRIPTS`,
// `pressTranscripts`) as they are written, each on a double of its own, and every answer it gives in shape passes the
// guard of its call. A step it could not answer as written would be a disagreement between two readings of H0.
import { isStoreAnswersAnswer, isStoreBytesAnswer, isStoreListAnswer, isStorePressesAnswer, isStoreRecordsAnswer, isStoreRefused, STORE_REFUSALS, type StoredPress } from 'org-protocol';
import { StoreSigner } from '../../apps/org-protocol/test-support/store-signer.ts';
import { pressTranscripts, STORE_FIXTURES, STORE_TRANSCRIPTS, type StoreTranscript } from '../../apps/org-protocol/vectors/store.ts';
import { describe, expect, it } from 'vitest';
import { StoreHub, type StoreCall } from './store-hub';

const DAY_MS = 86_400_000;
const GUARDS: Record<StoreCall, (value: unknown) => boolean> = {
  list: isStoreListAnswer,
  records: isStoreRecordsAnswer,
  'bytes-put': isStoreBytesAnswer,
  'bytes-get': () => true,
  bytes: () => true,
  presses: isStorePressesAnswer,
  answers: isStoreAnswersAnswer,
};

/** Replays `transcript` on a fresh double whose present link is the transcript's (the highest link it names). */
async function replay(transcript: StoreTranscript, setUp: (hub: StoreHub) => void = () => {}): Promise<void> {
  const hub = new StoreHub();
  const links = transcript.steps.flatMap((step) => (typeof (step.body as { link?: unknown } | undefined)?.link === 'number' ? [(step.body as { link: number }).link] : []));
  const present = Math.max(1, ...links);
  while (hub.link < present) hub.connect();
  setUp(hub);
  for (const [i, step] of transcript.steps.entries()) {
    // the one step whose note moves the hub's clock: the press let go a week and more after it was answered
    if (/a week and more later/.test(step.note)) hub.advance(8 * DAY_MS);
    const bytes = step.call === 'bytes-put' ? { sha256: STORE_FIXTURES.file, data: new Uint8Array([1, 2, 3]) } : undefined;
    const { status, answer } = await hub.step(step.call, step.body, bytes);
    const where = `${transcript.name}, step ${i + 1} (${step.note})`;
    expect(status, where).toBe(step.status);
    expect(answer, where).toEqual(step.answer);
    if (status === 200) expect(GUARDS[step.call](answer), where).toBe(true);
    else expect(isStoreRefused(answer) && STORE_REFUSALS[answer.error] === status, where).toBe(true);
  }
}

describe('the hub’s double replays H0’s transcripts as written', () => {
  for (const transcript of STORE_TRANSCRIPTS) {
    it(transcript.name, async () => {
      await replay(transcript);
    });
  }

  it('and the two that hand a press, around one the owner’s Mac signed', async () => {
    const signer = await StoreSigner.make();
    const stored: StoredPress = { press: await signer.native(), recorded: '2026-12-03T09:00:01.000Z' };
    for (const transcript of pressTranscripts(stored, { verdict: 'applied', task: 't-0001', revision: 4 })) {
      await replay(transcript, (hub) => hub.record(stored));
    }
  });
});
