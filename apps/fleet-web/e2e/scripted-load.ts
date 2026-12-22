// Loads e2e/scripted.ts through Vite's runner, as rig.ts loads the hub, with the `@shared` alias the pins and the sheet's
// store module import by: Playwright's own transform loads neither them nor the hub's test support.
import { resolve } from 'node:path';
import { runnerImport } from 'vite';

export async function loadScripted(): Promise<typeof import('./scripted')> {
  const { module } = await runnerImport<typeof import('./scripted')>(resolve(import.meta.dirname, 'scripted.ts'), {
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@shared': resolve(import.meta.dirname, '../../../src/shared'), '@artifacts': resolve(import.meta.dirname, '../../../src/artifacts') } },
  });
  return module;
}
