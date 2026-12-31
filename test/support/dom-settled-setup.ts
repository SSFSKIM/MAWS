// Every happy-dom project's setup: a file ends once the modules its cases asked for by `import()` have loaded. A lazy
// component a case mounted and never waited for is still loading when the last case ends; the worker outlives the file
// (vitest.config.ts's `DOM`), and an import that lands after the file's module runner closed fails the run. The wait gives
// up after 30 s rather than fail a file whose cases passed.
//
// A load can take that long: one process transforms every module for all the workers, and with no cache to read (a
// changed manifest or lockfile) an `import()` stands in line behind the graphs of the other files, over 40 s on hosted
// Linux where alone it takes a fifth of a second. So a suite that needs a lazy chunk imports it at its head, where
// loading has no limit, and not in a hook or a case, which has one.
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
