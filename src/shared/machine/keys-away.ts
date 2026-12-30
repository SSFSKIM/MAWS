// Keys typed into a terminal of another machine while that machine doesn't answer (RW9 F5; the owner's rule for late
// delivery: nothing goes out by itself after more than 5 s away). Main keeps them so long and refuses those after
// (src/main/lane-b/remote-pty.ts); the terminal's tab says so (src/renderer/src/tools/terminal/KeysAway.tsx).
export const KEYS_KEPT_MS = 5_000;
/** The `issues` of a `pty.write` refused because its machine has not answered for that long. */
export const KEYS_NOT_TAKEN = { keys: 'not-taken' } as const;

/** Bytes of unacknowledged input per remote terminal, including xterm's paste delimiters. */
export const REMOTE_INPUT_MAX = 4 * 1024 * 1024;
/** A whole write refused before any byte was sent. Waiting can only help with the second. */
export const KEYS_TOO_LARGE = { keys: 'too-large' } as const;
export const KEYS_FULL = { keys: 'full' } as const;

export function inputRefusal(issues: unknown) {
  const reason = typeof issues === 'object' && issues !== null && 'keys' in issues ? issues.keys : null;
  return reason === KEYS_TOO_LARGE.keys || reason === KEYS_FULL.keys ? reason : null;
}
