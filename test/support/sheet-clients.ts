// The three clients of a machine's question sheets, over the real service and the wire's handlers, for the cases that
// read and answer one record each way (the question sheet's C9: docs/doperpowers/plans/2026-12-06-question-sheet-c9.md,
// M1 and M5). Each reply crosses the IPC boundary as it does in production: serialized, read back and parsed by its
// command's own output schema, and the parsed value is what each client is handed: this machine's window (`sheet.read`),
// a native device (`sheet.view` and `sheet.lookup`, made back into a model by `modelOfView`) and the phone (`sheet.cards`,
// whose page desk-web's part parses again in its envelope). The door is the stand-in behind a shell script that writes
// down each run's arguments.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import type { CommandName, CommandOutput } from '@shared/ipc/schema';
import { validateCommandOutput } from '@shared/ipc/validate';
import { SheetCardsBodySchema } from '@shared/sheet/cards';
import type { SheetModel, SheetQuestion } from '@shared/sheet/model';
import { modelOfView, takePage, type HeldPages, type SheetViewWhole } from '@shared/sheet/view';
import { registerSheetRemote } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../src/services/sheet/service';
import { FAKE_SMINOS } from './sheet-records';

const AT = '2026-12-06T10:00:00.000Z';
// The stand-in door behind a static shell script that writes down each run's arguments, one run a line, tab between
// them; where it writes and what it runs are its environment's, which the service hands every run of the door
const RECORDING_DOOR = '#!/bin/sh\nprintf \'%s\\t\' "$@" >> "$C9_DOOR_RUNS"\nprintf \'\\n\' >> "$C9_DOOR_RUNS"\nexec "$C9_STAND_IN" "$@"\n';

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

/** A service over a scratch home that `seed` fills, the wire's handlers over it, and the three clients' reads. */
export function startSheet(seed: (home: string) => void) {
  const home = tempDir();
  const cli = join(tempDir(), 'sminos');
  const runs = join(tempDir(), 'runs');
  writeFileSync(cli, RECORDING_DOOR);
  chmodSync(cli, 0o755);
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '', C9_DOOR_RUNS: runs, C9_STAND_IN: FAKE_SMINOS }),
    env: { MAWS_SMINOS_CLI: cli },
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
  const ask = async <N extends CommandName>(name: N, input: unknown, context: HandlerContext): Promise<CommandOutput<N>> => wired(name, await handlers.get(name)!(input, context));

  const windowRead = async (session: string) => (await ask('sheet.read', { session }, { client })).model;
  const nativeRead = async (session: string): Promise<SheetModel> => {
    let held: HeldPages = null;
    let whole: SheetViewWhole | null = null;
    for (let page = 0; whole === null; page += 1) ({ held, whole } = takePage(held, await ask('sheet.view', { session, page }, claim('native-mac'))));
    const remade = modelOfView(whole!, await ask('sheet.lookup', { session, keys: [], ids: [] }, claim('native-mac')))!;
    expect(remade.tooLarge).toEqual({ questions: new Set(), outcomes: new Set() });
    return remade.model;
  };
  const phoneRead = async (session: string): Promise<SheetQuestion[]> => {
    const shown: SheetQuestion[] = [];
    const first = await ask('sheet.cards', { session, page: 0 }, claim('web-cards'));
    for (let page = 0; page < first.page.pages; page += 1) {
      const cards = page === 0 ? first : await ask('sheet.cards', { session, page }, claim('web-cards'));
      // As desk-web's part parses a page (apps/desk-web/src/cards/sheet-part.ts), in its envelope
      const body = SheetCardsBodySchema.parse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: cards.page, unreadable: cards.unreadable, fresh: cards.fresh } })));
      if (body.sheet.state === 'page') shown.push(...body.sheet.page.items.flatMap((item) => (item.part === 'open' ? [item.question] : [])));
    }
    expect(first.unreadable).toBe(false);
    return shown;
  };
  const inbox = (session: string) =>
    readFileSync(join(home, 'sheet', session, 'inbox.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  // The arguments of every put the door was run with, in order
  const puts = () =>
    (existsSync(runs) ? readFileSync(runs, 'utf8').split('\n') : [])
      .map((run) => run.split('\t').filter(Boolean))
      .filter((args) => args[1] === 'put');
  return { home, service, handlers, client, claim, ask, windowRead, nativeRead, phoneRead, inbox, puts };
}
