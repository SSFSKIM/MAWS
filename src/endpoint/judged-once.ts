/**
 * The once-more rule every press target's standing holds to at a hand-over (the hosted store's Z6; the question
 * sheet's C6.1 §P4 rule 2, where it began): `judge` is called in the step of the hand-over with the prepared standing,
 * and answers what goes, or null for `moved`; on null the standing is prepared again and `judge` called once more, and a
 * second null, or a preparation that fails with the standing's own `Unavailable` error, is `unavailable()`. Any other
 * failure of the preparation is thrown. What it answers is either what goes now, or a promise of the next step, so the
 * hand-over itself stays in the step `judge` ran in.
 *
 * One copy for every standing (sheet-standing.ts, channel-standing.ts, and each target added after them), so a change
 * to the rule reaches all of them.
 */
export function judgedOnce<S, T>(
  standing: S,
  prepare: () => Promise<S>,
  judge: (standing: S) => T | null,
  unavailable: () => T,
  Unavailable: abstract new (...args: never[]) => Error,
): () => T | Promise<() => T> {
  return () => {
    const first = judge(standing);
    if (first !== null) return first;
    return prepare().then(
      (again) => () => judge(again) ?? unavailable(),
      (error: unknown) => {
        if (!(error instanceof Unavailable)) throw error;
        return () => unavailable();
      },
    );
  };
}
