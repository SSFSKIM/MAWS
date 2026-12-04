// UX wave U3b, landing 2 (acceptance 26; the ruling of 2026-12-04): whether find's pass is running anywhere in the
// window. Find's controller holds it around its pass loop; the idle warm-up of the code highlighter (./warm-up.ts) skips
// its step while it is held, so warming never adds to a pass's tasks.
let held = 0;

/** Marks a pass as running until the returned function is called (once; a second call does nothing). */
export function holdFindBusy(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
  };
}

/** Whether any pass holds the flag. */
export const findBusy = (): boolean => held > 0;
