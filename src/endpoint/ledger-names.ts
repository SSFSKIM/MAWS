// The names of this machine's operation ledgers, told to the devices that read them (RW6; docs/doperpowers/specs/
// 2026-12-27-rw6-operations-design.md, "What the machine's word is worth"; `rl2.ledger-names`). Each executing side's
// ledger has a name made with its file, so a ledger that was lost and begun again is told from the one that may hold an
// act: a device notes the name its act went under, and a `not-received` from another proves nothing to it. So a device is
// told before its act goes: what is known as its channel is admitted, and each name as it is heard or changes, all in one
// message, `ledgers`; a `not-received` names the ledger that says it (queries.ts).
//
// Where each name comes from: the endpoint's own ledger; sminos's hello (rl10/link.ts), `null` from one that names none;
// the engine host's and the services' answer to a query of an operation nobody sent, asked as the first device that reads
// names is admitted, and the engine host's again as its link comes up while one is here. The pty host is not asked, since that would wake a
// parked one: its name is heard with its first answer to a query. Nor is an engine host that rests, once its name was
// heard: the name is kept, and what was kept is told. Should its ledger have been lost since, the host names another as
// it comes up, before any act there: one noted under the kept name then reads as unknown, never as not received.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Executor, LedgersMessage } from 'org-protocol';
import { closedLedgerOf } from './actions';
import type { RemoteChannel } from './channels';
import type { EndpointServices } from './services';
import { readPrivateText, removeFile, writeAtomic } from './state/files';

export const LEDGER_NAMES = 'rl2.ledger-names';

const ASK_AGAIN_MS = 5_000;
const KEPT = 'ledger-names.json';
const QUERY = { 'engine-host': 'host.opQuery', machine: 'machine.opQuery' } as const;

/** A ledger's name as an executing side says it, or null for anything else. */
export const ledgerName = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null);

export class LedgerNames {
  readonly #names = new Map<Executor, string | null>();
  readonly #channels = new Set<RemoteChannel>();

  #retry: ReturnType<typeof setTimeout> | null = null;

  /**
   * `dir`: the endpoint's state directory. `engineLinked`: the engine host runs, so asking it wakes nothing.
   * `engineHostDoubted`: the last engine host said that its ledger is closed, and the one that is linked now hasn't said that its own isn't.
   */
  constructor(private readonly ctx: { dispatch: EndpointServices['dispatch']; dir(): string; engineLinked(): boolean; engineHostLedger?(closed: string | null): void; engineHostDoubted?(): boolean; retryMs?: number; log(line: string): void }) {}

  /** A channel whose device and endpoint both list the capability: told what is known, and what changes while it is open. */
  admit(channel: RemoteChannel): void {
    if (!this.#names.has('engine-host') && !this.ctx.engineLinked()) {
      const kept = this.#kept();
      if (kept !== null) this.#names.set('engine-host', kept);
    }
    this.#channels.add(channel);
    channel.onClose(() => void this.#channels.delete(channel));
    if (this.#names.size > 0) channel.send(this.#message(this.#names));
    for (const owner of ['engine-host', 'machine'] as const) if (!this.#names.has(owner)) this.#ask(owner);
  }

  /** The engine host's link came up. */
  relinked(): void {
    if (this.#channels.size > 0 || this.#names.has('engine-host') || this.ctx.engineHostDoubted?.() === true) this.#ask('engine-host');
  }

  stop(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
  }

  /** What an executing side called its ledger now (null: it names none). */
  heard(executor: Executor, name: string | null): void {
    if (this.#names.get(executor) === name) return;
    this.#names.set(executor, name);
    if (executor === 'engine-host') this.#keep(name);
    for (const channel of [...this.#channels]) channel.send(this.#message([[executor, name]]));
  }

  /** The owner's ledger asked for its name; one that doesn't answer leaves what was known. */
  #ask(owner: keyof typeof QUERY): void {
    const nobodys = { opId: randomBytes(16).toString('base64url'), opCreated: new Date().toISOString(), tombstoneIfAbsent: false };
    void this.ctx.dispatch(owner, QUERY[owner], nobodys).then(
      (answer) => {
        if (!answer.ok) return this.#again(owner);
        // RW11 H1: whether the ledger is closed is the machine's to say, and it shouldn't take a session's act to learn it
        if (owner === 'engine-host') this.ctx.engineHostLedger?.(closedLedgerOf(answer.value));
        this.heard(owner, ledgerName((answer.value as { ledgerName?: unknown } | null)?.ledgerName));
      },
      (error: unknown) => this.ctx.log(`endpoint: the ${owner}'s ledger was not asked its name: ${(error as Error).message}`),
    );
  }

  /** RW11 H5: a machine says that its chats' part can't write until the part says that it can, so a word that didn't come is asked for again. */
  #again(owner: keyof typeof QUERY): void {
    if (owner !== 'engine-host' || this.#retry !== null || this.ctx.engineHostDoubted?.() !== true) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      if (this.ctx.engineHostDoubted?.() === true) this.#ask(owner); // only one that is linked: a question wakes one that rests
    }, this.ctx.retryMs ?? ASK_AGAIN_MS);
    this.#retry.unref?.();
  }

  #kept(): string | null {
    try {
      return ledgerName((JSON.parse(readPrivateText(join(this.ctx.dir(), KEPT)) ?? '{}') as Record<string, unknown> | null)?.['engine-host']);
    } catch (error) {
      this.ctx.log(`endpoint: the engine host's ledger's kept name was not read, and is asked anew: ${(error as Error).message}`);
      return null;
    }
  }

  #keep(name: string | null): void {
    try {
      if (name === null) removeFile(this.ctx.dir(), KEPT);
      else if (name !== this.#kept()) writeAtomic(this.ctx.dir(), KEPT, `${JSON.stringify({ 'engine-host': name })}\n`);
    } catch (error) {
      this.ctx.log(`endpoint: the engine host's ledger's name was not kept: ${(error as Error).message}`);
    }
  }

  #message(names: Iterable<[Executor, string | null]>): LedgersMessage {
    return { t: 'ledgers', names: Object.fromEntries(names) };
  }
}
