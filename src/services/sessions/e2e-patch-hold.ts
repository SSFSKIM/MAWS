// The e2e's hold on a Tools choice's intent write (board ticket 854; docs/doperpowers/plans/2026-11-23-tool-choice.md,
// the fix wave). Under `MAWS_E2E=1` with `MAWS_E2E_INTENT_PATCH_HOLD` naming a file, a `session.intent.patch` that carries
// `mawsTools` waits, before the service reads it, until that file is gone (read every 100 ms, at most
// INTENT_PATCH_HOLD_MAX_MS): the choice is still being written when the scene presses Send (e2e/sessions.spec.ts), and
// the launch it then starts must carry it. Outside MAWS_E2E, or with no file named, there is no hold. The session
// service's handlers apply it (./service-register.ts).
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SetupIntentPatch } from '@shared/sessions/intent';

const INTENT_PATCH_HOLD_MAX_MS = 120_000;
const HOLD_POLL_MS = 100;

export function intentPatchHoldFor(env: NodeJS.ProcessEnv): ((patch: SetupIntentPatch) => Promise<void>) | undefined {
  const hold = env.MAWS_E2E === '1' ? env.MAWS_E2E_INTENT_PATCH_HOLD : undefined;
  if (!hold) return undefined;
  return async (patch) => {
    if (patch.mawsTools === undefined) return;
    const until = Date.now() + INTENT_PATCH_HOLD_MAX_MS;
    while (existsSync(hold) && Date.now() < until) await sleep(HOLD_POLL_MS);
  };
}
