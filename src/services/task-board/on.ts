// The board's switch (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P3, §11): one for the machine, so
// the page's board and the app's (B3) are on together. `MAWS_TASK_BOARD` set to `1` or `0` in the daemon's own
// environment decides; else the login shell's, when it says `1` or `0`; else the constant, false until the live run on
// a real terminal session has seen the board work (M5), since a board registered before then would put a link in a
// terminal's line in place of a command that works. Node builtins alone, since the page server's run path imports it.

export const TASK_BOARD_DEFAULT_ON = false; // true from M5, once its live steps pass (P3)

const said = (value: string | undefined): boolean | null => (value === '1' ? true : value === '0' ? false : null);

/** Whether the board is on; the login shell is asked only when the daemon's own environment does not say. */
export async function boardOn(env: NodeJS.ProcessEnv, login: () => Promise<Record<string, string>>): Promise<boolean> {
  const own = said(env.MAWS_TASK_BOARD);
  if (own !== null) return own;
  const shell = await login().then((captured) => said(captured.MAWS_TASK_BOARD), () => null);
  return shell ?? TASK_BOARD_DEFAULT_ON;
}
