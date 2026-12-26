// Answers and decisions (P5 O9 M2, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §D): a card's
// `RequestAnswer` mapped to the bridge's decision body (`POST /requests/<id>/decision`) from its typed fields, or refused
// when lane A can't carry it. The mapping is lane A's own, shared with the remote adapter (@shared/lane-a/answers).
// A direct DX5 client gets none of the checks sminos's daemon makes on a remote RPC, and the child hands any rule list to
// the engine, so the driver makes the daemon's checks itself: a scope only from the request's own one suggestion (the
// shared mapping's rule), checked by its SHA-256 against the one the window showed, as `sminos_rpc.py` checks a remote one's.
import type { RequestAnswer } from '@shared/engine/answers';
import { answerIntent, shownSha256, type Controls } from '@shared/lane-a/answers';
import { REQUEST_CHANGED_WORDS } from '@shared/lane-a/presented';

type Raised = Record<string, unknown>;
export type Decision = { ok: true; body: Record<string, unknown> } | { ok: false; code: 'unsupported' | 'request-changed' | 'bad-args'; message: string };

// `current` is the request as the bridge holds it now (its `GET /requests/<id>`); `shown` the hash of the one suggestion
// the window showed (`laneA.answer`'s `presented`; null: none).
export async function decisionFor({ current, shown, answer, controls }: { current: Raised; shown: string | null; answer: RequestAnswer; controls: Controls }): Promise<Decision> {
  const read = answerIntent({ raised: current, answer, controls });
  if (!read.ok) return read;
  const { intent } = read;
  switch (intent.kind) {
    case 'allow':
      return { ok: true, body: { behavior: 'allow' } }; // a plan's too: the child carries the raw input
    case 'deny':
      return { ok: true, body: { behavior: 'deny', ...(intent.message !== undefined && { message: intent.message }) } };
    case 'answers':
      return { ok: true, body: { behavior: 'allow', updatedInput: { answers: intent.answers } } };
    case 'dismiss':
      return { ok: true, body: { behavior: 'dismiss' } }; // U1a §G: sminos 1.47.0's, carrying nothing but who made it
    case 'allow-scoped':
      if (shown === null || shown !== (await shownSha256(intent.suggestion))) return { ok: false, code: 'request-changed', message: REQUEST_CHANGED_WORDS() };
      return { ok: true, body: { behavior: 'allow', updatedPermissions: [{ ...intent.suggestion, destination: intent.destination }] } };
  }
}
