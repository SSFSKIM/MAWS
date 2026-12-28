// Code tools tests (C8c): main as a fake X2 bridge the suite scripts per command, recording every call, with `emit`
// for pushed events. Installed as `window.maws`, so the stores' `ipc` client validates both directions as in the app.
// Imported only by happy-dom suites. P5 O6 M2: main's side, so it is asked and answers with bare ids, on `TEST_MACHINE`.
import type { CommandName, EventName, EventPayload, PreloadBridge } from '@shared/ipc/schema';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';

type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; issues?: unknown } };
export type Handler = (name: CommandName, input: Record<string, unknown>, machine?: MachineRef) => Answer | Promise<Answer>;

export const ok = (value: unknown = undefined): Answer => ({ ok: true, value });
// UX wave U6b-4b (M3): with a code and issues, as the route answers (`host_unavailable`, `timeout`, `{ refusal }`)
export const fail = (message: string, code = 'internal', issues?: unknown): Answer => ({ ok: false, error: issues === undefined ? { code, message } : { code, message, issues } });

export function installFakeMain(handler: Handler) {
  const calls: { name: CommandName; input: Record<string, unknown> }[] = [];
  const targets: { name: CommandName; target: unknown }[] = []; // the machine (and session) each call names, beside `calls`
  const listeners = new Map<string, Set<(payload: unknown, machine?: MachineRef) => void>>();
  // RW6: main's records of the messages sent, none kept: a message goes on as the command it names
  const recorded = async (name: string, input: Record<string, unknown>): Promise<Answer> => {
    if (name === 'intent.begin') return ok({ id: input.id, joined: false, press: 1 });
    if (name === 'intent.start') return ok({ started: true });
    if (name === 'intent.list') return ok({ intents: [] });
    if (name !== 'intent.send') return ok(['intent.cancel', 'intent.again', 'intent.close'].includes(name) ? { won: true, press: 2 } : undefined);
    const { name: command, input: asked } = input as { name: CommandName; input: { appSessionId: string } };
    const { appSessionId } = asked;
    return ok(await bridge.invoke(command, { ...asked, appSessionId: bareOf(appSessionId) } as never, (isAddress(appSessionId) ? machineOf(appSessionId) : TEST_MACHINE) as never));
  };
  const bridge = {
    localMachine: TEST_MACHINE,
    async invoke(name: CommandName, input: Record<string, unknown>, machine?: MachineRef) {
      calls.push({ name, input });
      targets.push({ name, target: machine });
      if (name.startsWith('intent.')) return recorded(name, input);
      return handler(name, input, machine); // P5 O6 M4: the handler hears the machine a call names
    },
    on(name: string, listener: (payload: unknown, machine?: MachineRef) => void) {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener);
      return () => set.delete(listener);
    },
  } as unknown as PreloadBridge;
  window.maws = bridge;
  return {
    bridge,
    calls,
    callsOf: (name: CommandName) => calls.filter((c) => c.name === name).map((c) => c.input),
    targetsOf: (name: CommandName) => targets.filter((c) => c.name === name).map((c) => c.target), // what each call of `name` was addressed to
    // P5 O17 M10: from `machine` when it names one (main's bare ids lifted with it), else from this Mac
    emit<N extends EventName>(name: N, payload: EventPayload<N>, machine?: MachineRef) {
      listeners.get(name)?.forEach((listener) => listener(payload, machine));
    },
  };
}

// A promise and its resolver, for answers a test releases by hand.
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

// Git answers in a linked worktree for the worktree itself, never for the checkout around it, which would say it was removed.
export const answeredAt = <S extends { repoRoot: string }>(status: S, input: Record<string, unknown>): S =>
  typeof input.directory === 'string' && input.directory.includes('/.claude/worktrees/') ? { ...status, repoRoot: input.directory } : status;
