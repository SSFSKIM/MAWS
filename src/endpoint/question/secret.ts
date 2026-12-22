// The secret a private count's notice ids are keyed under (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// QS8): 32 random bytes in the endpoint's state directory (`question-secret.json`), made at first need under the
// enrollment held and kept by `store-synced.json`'s rules (state/store.ts). Where it cannot be written it is kept in
// memory for this process and said once: losing it costs one more push for each private sheet with a question waiting.
import { randomBytes } from 'node:crypto';
import type { EndpointState, StoreOf } from '../state/store';

/** QS8's secret under the enrollment held now; null from either: no enrollment is held. */
export type QuestionSecret = {
  /** The secret, made at first need. */
  make(): Uint8Array | null;
  /** The secret as held now (the file, else the one kept in memory), never made: what the stamp fingerprints. */
  held(): Uint8Array | null;
};

export function secretIn(state: () => EndpointState | null, log: (line: string) => void): QuestionSecret {
  let memory: { of: string; secret: Uint8Array } | null = null;
  let said = false;
  const at = (): { open: EndpointState; of: StoreOf; name: string; kept: Uint8Array | null } | null => {
    const open = state();
    const of: StoreOf | null = open?.storeOf() ?? null;
    if (open === null || of === null) return null;
    return { open, of, name: JSON.stringify([of.org, of.hub, of.recoveryPub, of.ref]), kept: open.questionSecret(of) };
  };
  return {
    make() {
      const now = at();
      if (now === null) return null;
      if (now.kept !== null) return now.kept;
      if (memory?.of === now.name) return memory.secret;
      const secret = Uint8Array.from(randomBytes(32));
      try {
        now.open.setQuestionSecret(now.of, secret);
      } catch (error) {
        if (!said) log(`endpoint: question-secret.json could not be written (${(error as Error).message}); the secret is kept in memory`);
        said = true;
        memory = { of: now.name, secret };
      }
      return secret;
    },
    held() {
      const now = at();
      if (now === null) return null;
      return now.kept ?? (memory?.of === now.name ? memory.secret : null);
    },
  };
}
