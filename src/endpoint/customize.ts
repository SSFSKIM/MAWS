// A list of changes to this machine's setup, sent by one of its member owners from another machine (RW10 G11, P2; behind
// `rl2.machine-customize`; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md, "One act"; the contract,
// src/shared/customized/act.ts). The engine host does one item at a time (src/engine-host/customization/apply.ts), and
// this keeps the list, whose right it is, and what came of each.
//
// - One list at a time on a machine. Another one is told `busy`, and nothing of whose the first is.
// - Whether it is still the asker's to do is read again before each item, every second while one is at work (which is ended
//   then), and before anything of it is told.
// - The ledger knows one claim and one end for the whole list. So that an end in the middle loses nothing that was told,
//   each item is written down before it is begun, and its end before the next: in a file of the operation's own beside the
//   ledger. It holds places in the list, times and words of `act.ts`'s closed lists, and no name of a thing. Its own name
//   is a digest of the operation's id, which comes from another machine and never becomes a path. An item whose beginning
//   can't be written isn't begun. The next start gives the ledger what the file says, and nothing resumes a list.
// - Nothing here waits for a chat, or tells of one: the chats are reloaded after the list on the machine's own time.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { ENDS, EndSchema, MACHINE_CUSTOMIZE_ACT, WHY_REFUSED, type CustomizeArgs, type Customizing, type CustomizingInput, type End, type WhyRefused } from '@shared/customized/act';
import { isConnectorItem, type Visit } from '@shared/customized/act-connectors';
import { isFileItem, KEPT, type Kept } from '@shared/customized/act-files';
import { isMawsItem, isSettingItem } from '@shared/customized/act-settings';
import { ledgerFile, syncDirectory, writeAll } from '@shared/host/ledger-file';
import type { OpLedger } from '@shared/host/op-ledger';
import { ENGINE_CUSTOMIZE_CAPABILITY, ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY, ENGINE_CUSTOMIZE_FILES_CAPABILITY, ENGINE_CUSTOMIZE_SETTINGS_CAPABILITY } from '@shared/host/socket-protocol';
import type { SessionRanks } from './authorize';
import { CustomizeFiles } from './customize-files';
import type { EffectResult } from './endpoint-actions';
import type { EndpointServices } from './services';

export interface CustomizeContext {
  /** The folder of the endpoint's ledger. */
  dir(): string;
  dispatch: EndpointServices['dispatch'];
  engineHostOffers(capability: string): boolean;
  /** The member's rights and standing now. */
  ranks(member: string): Promise<SessionRanks>;
  /** Why no act is taken from anyone now, as every act is refused for it. */
  closed(): 'read-only' | 'state-too-old' | null;
  now(): number;
  log(line: string): void;
  watchMs?: number; // tests
}
export type CustomizingResult = { ok: true; output: Customizing } | { ok: false; code: string };
type Step = () => CustomizingResult | Promise<Step>;
type Work = { opId: string; member: string; signIns: ReadonlySet<number> /* the places of those that wait for a browser */; ends: End[]; at: number | null; stopped: boolean };

const FOLDER = 'customize';
const FILE = /^[\w-]{43}\.jsonl$/;
/** How often the right is read again while an item is at work: it can wait minutes there for its turn. */
const WATCH_MS = 1_000;
const NONE: Customizing = { known: false, ends: [], at: null };
type No = 'owners-only' | 'grade' | 'read-only' | 'state-too-old';
const taken = (no: No): End => ({ is: 'refused', why: no === 'owners-only' || no === 'grade' ? 'right' : 'read-only' });
const refused = (code: string): EffectResult => ({ ok: false, error: { code } });

export class Customizer {
  #work: Work | null = null;
  /** What was sent for a list of skills and instructions before it (P4). */
  readonly files: CustomizeFiles;

  constructor(private readonly ctx: CustomizeContext) {
    this.files = new CustomizeFiles(() => ctx.dir());
  }

  running(): boolean {
    return this.#work !== null;
  }

  /** At the start: what the last process left in the middle is told to the ledger as far as it is known, and what no operation of the ledger still needs goes. */
  settle(ledger: OpLedger): void {
    try {
      this.files.sweep();
    } catch (error) {
      this.ctx.log(`endpoint: what was sent for a list of changes could not be put away: ${(error as Error).message}`);
    }
    if (!ledger.readable) return; // it can't say which are left
    for (const { opId, claim } of ledger.orphans()) {
      if (claim.name !== MACHINE_CUSTOMIZE_ACT) continue;
      const ends = this.#read(opId);
      if (ends !== null && !ledger.finish(opId, { ok: true, value: { ends } })) return;
    }
    const dir = join(this.ctx.dir(), FOLDER);
    try {
      for (const name of fs.readdirSync(dir)) if (FILE.test(name)) fs.rmSync(join(dir, name), { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.ctx.log(`endpoint: what is left of lists of changes could not be put away: ${(error as Error).message}`);
    }
  }

  /** Whether the machine's setup is the member's to hear of, asked in the step it is told: null once what it was read on moved. */
  async standing(member: string): Promise<() => boolean | null> {
    const ranks = await this.ctx.ranks(member);
    return () => (ranks.current() ? this.#owns(ranks) : null);
  }

  async run(opId: string, member: string, { key, folder, items }: CustomizeArgs, device = ''): Promise<EffectResult> {
    if (this.#work !== null) return refused('busy');
    const offers = (capability: string): boolean => this.ctx.engineHostOffers(capability);
    if (!offers(ENGINE_CUSTOMIZE_CAPABILITY) || (items.some(isSettingItem) && (!offers(ENGINE_CUSTOMIZE_SETTINGS_CAPABILITY) || !offers(ENGINE_CUSTOMIZE_FILES_CAPABILITY))) || (items.some(isConnectorItem) && !offers(ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY)) || (items.some(isFileItem) && !offers(ENGINE_CUSTOMIZE_FILES_CAPABILITY))) return refused('not-offered');
    const bundles = this.files.of({ member, device }, items);
    if (bundles === null) return refused('files');
    const work: Work = { opId, member, signIns: new Set(items.flatMap((item, at) => (item.do === 'connector-signin' ? [at] : []))), ends: [], at: null, stopped: false };
    this.#work = work;
    let begun = false;
    let gone: No | null = null; // seen once, it stays so for the rest of the list, also where the right comes back
    try {
      for (const [at, item] of items.entries()) {
        const no: No | null = work.stopped ? null : (gone ?? (await this.#refusal(member)));
        if (at === 0 && no !== null) return refused(no);
        const rest: End | null = work.stopped ? { is: 'not-begun' }
          : no !== null ? taken(no)
            : (at === 0 && !this.#write(opId, { items: items.length })) || !this.#write(opId, { at, t: this.ctx.now() }) ? { is: 'refused', why: 'unwritten' } : null;
        if (rest !== null) {
          work.ends.push(...items.slice(at).map(() => rest));
          break;
        }
        begun = true;
        work.at = at;
        const watched = this.#watch(work, at);
        const asked = { op: opId, at, key, folder };
        const answer = await (isMawsItem(item) ? this.ctx.dispatch('machine', 'customization.applyMaws', { key, folder, item })
          : isSettingItem(item) ? this.ctx.dispatch('engine-host', 'customization.applySettings', { ...asked, item, ...(bundles[at] !== undefined && { bundle: bundles[at] }) })
          : isConnectorItem(item) ? this.ctx.dispatch('engine-host', 'customization.applyConnector', { ...asked, item })
          : isFileItem(item) ? this.ctx.dispatch('engine-host', 'customization.applyFiles', { ...asked, item, ...(bundles[at] !== undefined && { bundle: bundles[at] }) })
            : this.ctx.dispatch('engine-host', 'customization.apply', { ...asked, item })).catch(() => null);
        const lost = watched();
        gone = lost;
        const read = answer?.ok === true ? EndSchema.safeParse(answer.value) : null;
        const said: End = read?.success === true ? read.data : { is: 'unknown' };
        const end: End = lost !== null && said.is === 'stopped' ? { ...taken(lost), ...(said.part && { part: true }) } : said;
        work.at = null;
        work.ends.push(end);
        // the command of one that asks isn't among the words the file may hold
        const written = this.#write(opId, { at, is: end.is, ...(end.why !== undefined && { why: end.why }), ...(end.unset && { unset: true }), ...(end.part && { part: true }), ...(end.kept !== undefined && { kept: end.kept }) });
        // the engine host ended, or this can't be written down any more: what hadn't begun isn't done
        if (read?.success !== true || !written) {
          work.ends.push(...items.slice(at + 1).map((): End => (written ? { is: 'not-begun' } : { is: 'refused', why: 'unwritten' })));
          break;
        }
      }
      return { ok: true, value: { ends: work.ends } };
    } finally {
      this.#work = null;
      this.files.over({ member, device });
      if (begun) void this.ctx.dispatch('engine-host', 'customization.applied', undefined).catch(() => {});
    }
  }

  /** The ledger has the end of the list: its file has said what it was for. */
  kept(opId: string): void {
    try {
      fs.rmSync(this.#path(opId), { force: true });
    } catch {
      // the next start puts it away
    }
  }

  /**
   * How far one's own list is, made in the step its answer goes in. `stop` ends the item at work and begins no other; `came`
   * is handed to the sign-in at work, whose address is told while it waits. `asked`: what that said just now.
   */
  async customizing(member: string, input: CustomizingInput, asked?: { at: number; visit: Visit | null }): Promise<Step> {
    const { op, stop = false, came } = input;
    const ranks = await this.ctx.ranks(member);
    return () => {
      if (!ranks.current()) return this.customizing(member, input, asked);
      if (!this.#owns(ranks)) return { ok: false, code: 'owners-only' };
      const work = this.#work;
      if (work === null || work.opId !== op || work.member !== member) return { ok: true, output: NONE };
      if (stop && !work.stopped) {
        work.stopped = true;
        if (work.at !== null) void this.ctx.dispatch('engine-host', 'customization.applyStop', { op, at: work.at }).catch(() => {});
      }
      const { at } = work;
      if (at !== null && work.signIns.has(at) && asked?.at !== at) {
        return this.ctx.dispatch('engine-host', 'customization.applyVisit', { op, at, ...(came !== undefined && { came }) }).then((answer) => (answer.ok ? (answer.value as { visit: Visit | null }).visit : null), () => null)
          .then((visit) => this.customizing(member, { op }, { at, visit }));
      }
      const visit = at !== null && asked?.at === at ? asked.visit : null;
      return { ok: true, output: { known: true, ends: [...work.ends], at, ...(visit !== null && { visit }) } };
    };
  }

  /** Ends the item at work once it isn't its asker's to do any more. What it hands back ends the watch and says why it did. */
  #watch(work: Work, at: number): () => No | null {
    let lost: No | null = null;
    let over = false;
    let timer: NodeJS.Timeout;
    const next = () => {
      timer = setTimeout(() => void this.#refusal(work.member).catch(() => null).then((no) => {
        if (over) return;
        if (no === null) return next();
        lost = no;
        void this.ctx.dispatch('engine-host', 'customization.applyStop', { op: work.opId, at }).catch(() => {});
      }), this.ctx.watchMs ?? WATCH_MS);
    };
    next();
    return () => {
      over = true;
      clearTimeout(timer);
      return lost;
    };
  }

  #owns(ranks: SessionRanks): boolean {
    return ranks.ownsItself?.() === true;
  }

  async #refusal(member: string): Promise<No | null> {
    for (;;) {
      const ranks = await this.ctx.ranks(member);
      if (!ranks.current()) continue;
      return !this.#owns(ranks) ? 'owners-only' : !ranks.holdsRight('machine-admin') ? 'grade' : this.ctx.closed();
    }
  }

  // ---- The file of one operation ----

  #path(opId: string): string {
    return join(this.ctx.dir(), FOLDER, `${createHash('sha256').update(opId).digest('base64url')}.jsonl`);
  }

  #write(opId: string, line: object): boolean {
    const path = this.#path(opId);
    try {
      const dir = join(this.ctx.dir(), FOLDER);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const made = ledgerFile(path) === null;
      writeAll(path, 'a', `${JSON.stringify(line)}\n`);
      if (made) syncDirectory(dir);
      return true;
    } catch (error) {
      this.ctx.log(`endpoint: how far a list of changes is could not be written: ${(error as NodeJS.ErrnoException).code ?? 'it is no private file'}`);
      return false;
    }
  }

  /** What the file says came of each item: one that was begun and has no end is not known. Null: it says nothing. */
  #read(opId: string): End[] | null {
    let text: string;
    try {
      if (ledgerFile(this.#path(opId)) === null) return null;
      text = fs.readFileSync(this.#path(opId), 'utf8');
    } catch {
      return null;
    }
    const ends: End[] = [];
    for (const line of text.split('\n')) {
      let said: Record<string, unknown>;
      try {
        said = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // the last one, cut in the middle
      }
      const { items, at, is, why, unset, part, kept } = said;
      if (typeof items === 'number' && Number.isSafeInteger(items) && items > 0 && items <= 1024 && ends.length === 0) ends.push(...Array.from({ length: items }, (): End => ({ is: 'not-begun' })));
      if (typeof at !== 'number' || ends[at] === undefined) continue;
      const word = ENDS.find((end) => end === is);
      ends[at] = word === undefined ? { is: 'unknown' } : { is: word, ...(WHY_REFUSED.includes(why as WhyRefused) && { why: why as WhyRefused }), ...(unset === true && { unset: true as const }), ...(part === true && { part: true as const }), ...(KEPT.includes(kept as Kept) && { kept: kept as Kept }) };
    }
    return ends.length === 0 ? null : ends;
  }
}
