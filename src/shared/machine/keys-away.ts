// Keys typed into a terminal of another machine while that machine doesn't answer (RW9 F5; the owner's rule for late
// delivery: nothing goes out by itself after more than 5 s away). Main keeps them so long and refuses those after
// (src/main/lane-b/remote-pty.ts); the terminal's tab says so (src/renderer/src/tools/terminal/KeysAway.tsx).
export const KEYS_KEPT_MS = 5_000;
/** The `issues` of a `pty.write` refused because its machine has not answered for that long. */
export const KEYS_NOT_TAKEN = { keys: 'not-taken' } as const;
export const keysNotTaken = (issues: unknown): boolean => (issues as { keys?: unknown } | null | undefined)?.keys === KEYS_NOT_TAKEN.keys;
