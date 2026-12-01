// The live runs' waits (apps/sheet-page/e2e/live.ts re-exports them) and the Task Board's live run's stop fence
// (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5): once the run is stopping, a step's wait (`until`)
// throws at its next look and every start refuses (`refuseOnceHalted`), so a step its stop left running settles; the
// teardown's own waits (`settle`) never read the fence, since it is latched by the time the teardown runs. The sheet's
// live run never sets the fence.

let halted: () => string | null = () => null;

/** The run's stop: a reason once the run is stopping, null while it is not. Latched by the run for the rest of its worker. */
export function haltWaitsWhen(check: () => string | null): void {
  halted = check;
}

/** A start refused once the run is stopping: nothing new runs while its teardown ends what did. */
export function refuseOnceHalted(what: string): void {
  const stop = halted();
  if (stop !== null) throw new Error(`${what} not started: ${stop}`);
}

type Check<T> = () => T | null | undefined | false | Promise<T | null | undefined | false>;

async function poll<T>(what: string, ms: number, check: Check<T>, detail: (() => string) | undefined, fenced: boolean): Promise<T> {
  for (const end = Date.now() + ms; ; await new Promise((wake) => setTimeout(wake, 250))) {
    const stop = fenced ? halted() : null;
    if (stop !== null) throw new Error(`stopped waiting for ${what}: ${stop}`);
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${detail ? `\n${detail()}` : ''}`);
  }
}

/** A step's wait, polled every 250 ms for at most `ms`: it stops at its next look once the run is stopping. */
export const until = <T>(what: string, ms: number, check: Check<T>, detail?: () => string): Promise<T> => poll(what, ms, check, detail, true);

/** A teardown's wait, polled every 250 ms for at most `ms`: bounded, and blind to the run's stop, which is latched by then. */
export const settle = <T>(what: string, ms: number, check: Check<T>, detail?: () => string): Promise<T> => poll(what, ms, check, detail, false);
