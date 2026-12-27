// Every happy-dom project's setup: a file ends once the modules its cases asked for by `import()` have loaded. A lazy
// component a case mounted and never waited for is still loading when the last case ends; the worker outlives the file
// (vitest.config.ts's `DOM`), and an import that lands after the file's module runner closed fails the run. A load that
// never lands does no harm, so the wait gives up after 30 s rather than fail a file whose cases passed: one outlasted a
// hook's 10 s once, for a reason not found (gate offload, Decision Log 169).
import { afterAll, expect, vi } from 'vitest';

const [later, cancel] = [setTimeout, clearTimeout]; // the real ones, whatever clock a case leaves behind

afterAll(async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const givenUp = new Promise<void>((resolve) => {
    timer = later(() => {
      process.stderr.write(`dom-settled-setup: an import() was still loading 30 s after the last case of ${expect.getState().testPath}\n`);
      resolve();
    }, 30_000);
  });
  await Promise.race([vi.dynamicImportSettled(), givenUp]);
  cancel(timer);
}, 60_000);
