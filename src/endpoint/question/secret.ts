// The secret a private count's notice ids are keyed under (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// QS8): 32 random bytes in the endpoint's state directory (`question-secret.json`), made at first need under the
// enrollment held and kept by `store-synced.json`'s rules (state/store.ts). Where it cannot be written it is kept in
// memory for this process and said once: losing it costs one more push for each private sheet with a question waiting.
import { randomBytes } from 'node:crypto';
import type { EndpointState, StoreOf } from '../state/store';

export function secretIn(state: () => EndpointState | null, log: (line: string) => void): () => Uint8Array | null {
  let memory: { of: string; secret: Uint8Array } | null = null;
  let said = false;
  return () => {
    const open = state();
    const of: StoreOf | null = open?.storeOf() ?? null;
    if (open === null || of === null) return null;
    const kept = open.questionSecret(of);
    if (kept !== null) return kept;
    const name = JSON.stringify([of.org, of.hub, of.recoveryPub, of.ref]);
    if (memory?.of === name) return memory.secret;
    const secret = Uint8Array.from(randomBytes(32));
    try {
      open.setQuestionSecret(of, secret);
    } catch (error) {
      if (!said) log(`endpoint: question-secret.json could not be written (${(error as Error).message}); the secret is kept in memory`);
      said = true;
      memory = { of: name, secret };
    }
    return secret;
  };
}
