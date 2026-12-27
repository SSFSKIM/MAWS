// Every happy-dom project's setup: a file ends once the modules its cases asked for by `import()` have loaded. A lazy
// component a case mounted and never waited for is still loading when the last case ends; the worker outlives the file
// (vitest.config.ts's `DOM`), and an import that lands after the file's module runner closed fails the run. With no
// restored module cache such a load can wait on every other worker's transforms, once past the 10 s a hook has.
import { afterAll, vi } from 'vitest';

afterAll(() => vi.dynamicImportSettled(), 60_000);
