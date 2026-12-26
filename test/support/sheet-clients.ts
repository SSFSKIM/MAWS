// A machine's question sheets for the cases that read one record as its clients do (the question sheet's C9:
// docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M1): the real service over a scratch home, the stand-in door
// behind it, and the wire's handlers over the service. A reply crosses the IPC boundary as it does in production:
// serialized, read back and parsed by its command's own output schema (`wired`).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import type { CommandName, CommandOutput } from '@shared/ipc/schema';
import { validateCommandOutput } from '@shared/ipc/validate';
import { registerSheetRemote } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../src/services/sheet/service';
import { FAKE_SMINOS } from './sheet-records';
import { knownShell } from './known-shell';

const AT = '2026-12-06T10:00:00.000Z';

const scratch: string[] = [];
const services: SheetService[] = [];

/** Stops every service `startSheet` made and removes its scratch directories: each suite's `afterEach`. */
export function stopSheets(): void {
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
}

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-c9-'));
  scratch.push(dir);
  return dir;
};

/** A reply of `name` as its client is handed it: across the boundary, parsed by the command's output schema. */
export function wired<N extends CommandName>(name: N, reply: unknown): CommandOutput<N> {
  const parsed = validateCommandOutput(name, JSON.parse(JSON.stringify(reply)));
  if (!parsed.ok) throw new Error(`invalid output of ${name}: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.value as CommandOutput<N>;
}

/** A service over a scratch home that `seed` fills, the wire's handlers over it, and the contexts its clients ask in. */
export function startSheet(seed: (home: string) => void) {
  const home = tempDir();
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '' }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 40, debounceMs: 10, putMs: 10_000 },
  });
  services.push(service);
  seed(home);
  const handlers = new Map<string, (input: unknown, context: HandlerContext) => unknown>();
  const register = ((name: string, handler: (input: unknown, context: HandlerContext) => unknown) => void handlers.set(name, handler)) as never;
  registerSheet(service, register);
  registerSheetRemote(service, register, { bindings: { ready: () => true, of: () => null } });
  const client = { id: 'endpoint/device', onGone: () => () => {} } as unknown as HandlerContext['client'];
  const claim = (clientClass: HandlerOp['clientClass']): HandlerContext => ({ client, remote: true, op: { opId: 'op-1', opCreated: AT, member: 'member-a', device: 'device-1', fingerprint: 'fp', clientClass } });
  return { home, service, handlers, client, claim };
}
