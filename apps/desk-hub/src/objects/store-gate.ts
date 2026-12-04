// The Registry's part of the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md): what only the
// Registry can decide, since it holds the org's state and the machines' certificates. Each entry is reached through a
// Registry method of the same name and takes the identity Access admitted, so a store request makes one Registry call.
//
// M1's part: which machine a credential is (`storeMachine`), and whether a machine has left the org. A machine has left
// when the head no longer lists its ref in `machines` and no certificate for it is live (`certificateViews`: a retired,
// revoked or refused one is not). `OrgRecords.refBound` is no such test: it stays true once any certificate named the
// ref. A machine that left is served nothing from the state that drops it (every store call asks), and its copy goes a
// day later: the Registry's pass (each accepted state, each stored certificate or retirement, each sweep) writes down
// each machine it has answered a store call for that it finds gone (`store_owed`) and strikes one found back, and a day
// after one was written down, judged gone once more just before the call, it calls `Store.purge()` until the Store
// takes it. A day covers a certificate's renewal gap and a removal undone by mistake; a purge cannot be undone, so a
// judgement the head or the certificates kept moving under is no judgement: that machine waits for the next pass.
import { certificateViews } from 'org-protocol';
import type { Env } from '../env';
import type { AccessIdentity } from '../identity/access';
import type { OrgChain } from './org-chain';
import type { OrgRecords } from './org-records';
import { described } from './project';
import type { Principal, Result } from './registry';
import { storeObjectName } from './store-copy';
import { DAY_MS } from './store-times';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS store_machines (ref TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS store_owed (ref TEXT PRIMARY KEY, since INTEGER NOT NULL, due INTEGER NOT NULL);
`;
/** How soon a purge the Store did not take is asked again. */
const RETRY_MS = 60_000;
/** How many times a judgement is made again when the head or the certificates move under it. */
const ATTEMPTS = 3;

const fail = (status: number, error: string, message?: string): Result<never> => ({ ok: false, status, error, ...(message ? { message } : {}) });

export class StoreGate {
  /** The passes, one after another: two at once would judge the same rows twice. */
  private passes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly env: Env,
    private readonly chain: OrgChain,
    private readonly records: OrgRecords,
    private readonly resolve: (identity: AccessIdentity) => Principal | null,
    /** Called when the store serves a machine for the first time: the Registry's alarm then includes its recheck. */
    private readonly served: () => void,
  ) {
    storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  /**
   * The machine a store call's credential is: its org and its bound ref, as RL1's socket resolves one (`409 no-ref`,
   * `409 not-listed`), and `409 not-listed` too for a machine that left the org. A member's credential is `404
   * not-found`, as the Worker answers a machine's path for one; no one is `403` as before. `503 hub-unavailable` where the
   * org state or the certificates moved under every attempt to judge the machine.
   */
  async storeMachine(identity: AccessIdentity): Promise<Result<{ ref: string; org: string }>> {
    const principal = this.resolve(identity);
    if (!principal) return fail(403, identity.kind === 'human' ? 'not-a-member' : 'not-enrolled');
    if (principal.kind !== 'machine') return fail(404, 'not-found');
    const ref = this.records.boundRef(principal.machine.name);
    if (ref === null) return fail(409, this.records.machineKey(principal.machine.enrollment) ? 'not-listed' : 'no-ref', 'the store serves a machine the org state lists');
    // A judgement the state kept moving under is no judgement: the call is refused as for a moment, and sent again.
    const gone = await this.gone(ref);
    if (gone === null) return fail(503, 'hub-unavailable', 'the org state moved while this machine was judged: send it again');
    if (gone) return fail(409, 'not-listed', 'the org state lists this machine no more');
    if (this.sql.exec('INSERT OR IGNORE INTO store_machines (ref) VALUES (?)', ref).rowsWritten > 0) this.served();
    return { ok: true, value: { ref, org: principal.org.id } };
  }

  /**
   * Whether the machine `ref` has left the org, judged under the head and the certificates as they stand when it
   * answers (no await follows the last look); null where they moved under every attempt.
   */
  async gone(ref: string): Promise<boolean | null> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const head = this.chain.head();
      if (head === null) return true;
      if (head.state.machines.some((m) => m.ref === ref)) return false;
      const version = this.records.certsVersion();
      const live = (await certificateViews(head.state, this.records.certificates(), new Date())).some((v) => v.ref === ref && v.state === 'live');
      if (this.chain.head()?.state.version === head.state.version && this.records.certsVersion() === version) return !live;
    }
    return null;
  }

  /** The pass over the machines the store has served (see the header), after any pass already running. */
  pass(org: string): Promise<void> {
    const run = this.passes.then(() => this.passOnce(org));
    this.passes = run.catch(() => {});
    return run;
  }

  private async passOnce(org: string): Promise<void> {
    const refs = this.sql.exec<{ ref: string }>('SELECT ref FROM store_machines').toArray().map((r) => r.ref);
    if (refs.length === 0) return;
    const judged = new Map<string, boolean | null>();
    for (const ref of refs) judged.set(ref, await this.gone(ref));
    const now = Date.now();
    this.storage.transactionSync(() => {
      for (const [ref, gone] of judged) {
        if (gone === true) this.sql.exec('INSERT OR IGNORE INTO store_owed (ref, since, due) VALUES (?, ?, ?)', ref, now, now + DAY_MS);
        else if (gone === false) this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
      }
    });
    const due = this.sql.exec<{ ref: string }>('SELECT ref FROM store_owed WHERE due <= ?', now).toArray().map((r) => r.ref);
    for (const ref of due) {
      // Judged again just before the call: a purge an earlier call held may have let the machine come back meanwhile.
      const gone = await this.gone(ref);
      if (gone === false) this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
      if (gone === null) this.sql.exec('UPDATE store_owed SET due = ? WHERE ref = ?', Date.now() + RETRY_MS, ref);
      if (gone !== true) continue;
      try {
        await this.env.STORE.get(this.env.STORE.idFromName(storeObjectName(org, ref))).purge();
      } catch (error) {
        console.log(JSON.stringify({ desk: 'registry', event: 'store-purge-failed', error: described(error) }));
        this.sql.exec('UPDATE store_owed SET due = ? WHERE ref = ?', Date.now() + RETRY_MS, ref);
        continue;
      }
      this.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
        this.sql.exec('DELETE FROM store_machines WHERE ref = ?', ref);
      });
      console.log(JSON.stringify({ desk: 'registry', event: 'store-purge', ref }));
    }
  }

  /**
   * When the next pass is due: an owed purge's time, and a day from now while the store serves any machine, since a
   * certificate that ends by its date is announced by nothing (no state, no retirement); null for neither.
   */
  nextDue(now: number): number | null {
    const owed = this.sql.exec<{ due: number | null }>('SELECT MIN(due) AS due FROM store_owed').one().due;
    const serving = this.sql.exec('SELECT 1 FROM store_machines LIMIT 1').toArray().length > 0;
    const recheck = serving ? now + DAY_MS : null;
    return owed === null ? recheck : recheck === null ? owed : Math.min(owed, recheck);
  }
}
