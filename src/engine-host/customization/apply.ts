// One item of a list from another machine, done here (RW10 G11, P2; the contract and its words, src/shared/customized/act.ts;
// the endpoint hands over one at a time, src/endpoint/customize.ts).
//
// It runs in the plugin runner's own queue, so it waits for whatever the person at this machine set off, and the thing is
// looked at again in that queue right before Claude Code is started: what isn't as it was shown is left. What came of it
// is what the listing says afterwards, and Claude Code's own words are read here for the reason alone and go nowhere.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type * as z from 'zod';
import { marketplaceWord, marksOfSource, pluginWord, type FileEndSchema, type PluginEndSchema, type PluginItem as Item, type Values } from '@shared/customized/act';
import { TEXT_MAX, type FileItem } from '@shared/customized/act-files';
import { marksUnder } from '@shared/customized/marks';
import type { HostOn } from '@shared/host/runtime';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { PluginsOutcome } from '@shared/ipc/schema/plugins';
import type { PluginsAction, PluginsActionInputs } from '@shared/plugins/cli';
import type { BinaryCheck } from '../binary-info';
import type { PreRunCheck } from '../plugins/runner';
import { ApplyingFiles, sweepReplaced } from './apply-files';
import { lookingAt, textOf } from './files';
import { lookAtPlugins, type LookDeps } from './look';

export interface ApplyDeps extends LookDeps {
  binary(): Promise<BinaryCheck>;
  one<A extends PluginsAction>(action: A, input: PluginsActionInputs[A], cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome>;
  /** Sets a plugin's options, in the same queue. */
  configure(plugin: string, values: Values, cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome>;
  /** What Claude Code says of one's options. */
  options(plugin: string, cwd: string): Promise<PluginOption[]>;
  cancel(opId: string): boolean;
  reloadAll(cwd: string): void;
}
type End = z.infer<typeof PluginEndSchema>;
type WhyRefused = NonNullable<End['why']>;
type Failed = Extract<PluginsOutcome, { ok: false }>;
type Looked = Awaited<ReturnType<typeof lookAtPlugins>>;

const refused = (why: WhyRefused): End => ({ is: 'refused', why });
/** Ends a run in the queue before Claude Code is started. */
const HALTED: Failed = { ok: false, error: { code: 'spawn_failed', message: '', failureCode: 'halted', shownCommand: null } };

/** The reason in Claude Code's failure; `asks` where it wants a command agreed to. */
function endOf({ error }: Failed): End {
  const { code, failureCode, message, shownCommand } = error;
  if (shownCommand !== null) {
    const { command, sha256 } = shownCommand;
    const text = typeof command === 'string' ? command : Array.isArray(command) ? command.join(' ') : null;
    // the digest is what is agreed to, so a command that isn't told whole is none to agree to
    if (text !== null && text.length <= 4096 && typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256)) return { is: 'asks', command: { sha256, text } };
    return refused('claude');
  }
  if (code === 'cancelled') return { is: 'stopped' };
  if (code === 'timeout') return refused('time');
  if (failureCode === 'values_refused') return refused('values');
  if (failureCode === 'already_in_goal_state') return { is: 'already' };
  const said = `${failureCode ?? ''} ${message}`;
  if (/polic|managed settings|not allowed|blocked by/i.test(said)) return refused('org');
  if (/authenticat|permission denied|access denied|could not read (?:from remote|username)|repository not found|publickey|\b40[13]\b/i.test(said)) return refused('no-access');
  if (failureCode === 'not_found') return refused('no-plugin');
  if (/depend|required by/i.test(said)) return refused('needed');
  return refused('claude');
}

export class Applying {
  #token: string | null = null; // the item at work, by the word its asker gave it
  #opId: string | null = null;
  #stopped = false;
  readonly #files: ApplyingFiles;

  constructor(private readonly deps: ApplyDeps) {
    this.#files = new ApplyingFiles(deps);
  }

  /** Ends the item at work, if it is that one, where Claude Code can be ended. */
  stop(token: string): boolean {
    if (this.#token !== token) return false;
    this.#stopped = true;
    if (this.#opId !== null) this.deps.cancel(this.#opId);
    return true;
  }

  async one(token: string, key: string, item: Item): Promise<End> {
    return this.#turn(token, async () => {
      const { ok, path } = await this.deps.binary();
      return ok ? await this.#do(key, item, path) : refused('no-claude');
    });
  }
  /** A skill or an instruction (./apply-files.ts). `bundle`: the endpoint's file that has its bytes. */
  async file(token: string, key: string, item: FileItem, bundle?: string): Promise<z.infer<typeof FileEndSchema>> {
    return this.#turn(token, () => this.#files.one(key, item, bundle, () => this.#stopped));
  }

  async #turn<T>(token: string, work: () => Promise<T>): Promise<T | { is: 'not-begun' }> {
    if (this.#token !== null) return { is: 'not-begun' }; // the endpoint gives one at a time
    this.#token = token;
    this.#stopped = false;
    try {
      return await work();
    } finally {
      this.#token = this.#opId = null;
    }
  }

  async #do(key: string, item: Item, binary: string): Promise<End> {
    const mark = marksUnder(key);
    const look = () => lookAtPlugins(key, this.deps);
    const plugin = ({ plugins }: Looked) => plugins.find(({ id }) => id === item.id);
    const market = item.id.slice(item.id.lastIndexOf('@') + 1);
    const marketplace = ({ marketplaces }: Looked, name = market) => marketplaces.find((row) => row.name === name);
    const ours = (now: Looked, name: string, from: string): boolean => marksOfSource(mark, name, from).includes(marketplace(now, name)!.mark);
    const word = (now: Looked): string => (item.do.startsWith('plugin') ? pluginWord(mark, plugin(now)) : marketplaceWord(mark, marketplace(now, item.id)));
    /** Whether it is as it was asked to be; null: only the run itself can say, as of an update. */
    const there = (now: Looked): boolean | null => {
      switch (item.do) {
        case 'plugin-add': return plugin(now)?.on === true;
        case 'marketplace-add': return marketplace(now, item.id) !== undefined && ours(now, item.id, item.from);
        case 'plugin-on': return plugin(now)?.on === true;
        case 'plugin-update': return plugin(now) === undefined ? false : null;
        case 'plugin-off': return plugin(now)?.on === false;
        case 'plugin-remove': return plugin(now) === undefined;
        case 'marketplace-remove': return marketplace(now, item.id) === undefined;
        default: return null;
      }
    };
    /** What keeps it from being begun, with everything as it stands now. */
    const halts = (now: Looked): End | null => {
      if (there(now) === true) return { is: 'already' };
      if (item.do === 'marketplace-add' && marketplace(now, item.id) !== undefined) return refused('other-marketplace');
      if (word(now) !== item.was) return { is: 'changed' };
      if (item.do === 'plugin-add') {
        if (item.market !== undefined && marketplaceWord(mark, marketplace(now)) !== item.market) return { is: 'changed' };
        if (item.from !== undefined && marketplace(now) !== undefined && !ours(now, market, item.from)) return refused('other-marketplace');
      }
      if (item.do === 'marketplace-remove' && now.used.has(item.id)) return refused('needed'); // Claude Code would take its plugins with it, a project's too
      return null;
    };

    const first = await look();
    const before = halts(first);
    if (before !== null) return before;
    const { cwd } = first;
    /** One run of Claude Code; null: it did what it was asked. `more`: what else must hold right before it. */
    let result: Record<string, unknown> = {};
    const run = async <A extends PluginsAction>(action: A, input: PluginsActionInputs[A], more: (now: Looked) => End | null = () => null): Promise<End | null> => {
      if (this.#stopped) return { is: 'stopped' };
      let halted: End | null = null;
      const outcome = await this.deps.one(action, input, cwd, binary, async () => {
        const now = await look();
        halted = halts(now) ?? more(now);
        return halted === null ? null : HALTED;
      }, (opId) => { this.#opId = opId; });
      this.#opId = null;
      if (outcome.ok) result = outcome.result;
      return halted ?? (outcome.ok ? null : endOf(outcome));
    };

    /** Null: it is there under its name. A repository can call its marketplace otherwise than it was shown here: what came is taken away again. */
    const brought = async (name: string, from: string): Promise<End | null> => {
      const added = await run('marketplace-add', { source: from, scope: 'user' });
      if (added !== null) return added;
      const named = result.marketplace;
      if (typeof named !== 'string' || named === name) return null;
      if (marketplace(first, named) === undefined) await this.deps.one('marketplace-remove', { name: named, scope: 'user' }, cwd, binary, () => Promise.resolve(null), () => {});
      return refused('other-marketplace');
    };

    /** Its options, once the rest is done; null: they were taken. */
    const set = async (values: Values, check: PreRunCheck): Promise<End | null> => {
      if (this.#stopped) return { is: 'stopped' };
      const outcome = await this.deps.configure(item.id, values, cwd, binary, check, (opId) => { this.#opId = opId; });
      this.#opId = null;
      return outcome.ok ? null : endOf(outcome);
    };

    if (item.do === 'plugin-set') {
      let halted: End | null = null;
      const end = await set(item.values, async () => ((halted = halts(await look())) === null ? null : HALTED));
      return halted ?? end ?? { is: 'done' };
    }
    if (item.do === 'marketplace-add') {
      const end = await brought(item.id, item.from);
      if (end !== null) return end;
    } else if (item.do === 'plugin-add') {
      if (marketplace(first) === undefined) {
        const end = await brought(market, item.from!);
        if (end !== null) return end;
      }
      const end = await run('install', { plugin: item.id, scope: 'user', acceptCommand: item.accept }, (now) => (marketplace(now) === undefined ? { is: 'changed' } : null));
      if (end !== null) return end;
    } else {
      const end = await (item.do === 'plugin-update' ? run('update', { plugin: item.id, scope: 'user', acceptCommand: item.accept })
        : item.do === 'plugin-on' ? run('enable', { plugin: item.id, scope: 'user' })
          : item.do === 'plugin-off' ? run('disable', { plugin: item.id, scope: 'user' })
            : item.do === 'plugin-remove' ? run('uninstall', { plugin: item.id, scope: 'user' })
              : item.do === 'marketplace-update' ? run('marketplace-update', { name: item.id })
                : run('marketplace-remove', { name: item.id, scope: 'user' }));
      if (end !== null) return end;
      if (item.do === 'plugin-update' && item.on === true) {
        if (this.#stopped) return { is: 'stopped' };
        const outcome = await this.deps.one('enable', { plugin: item.id, scope: 'user' }, cwd, binary, () => Promise.resolve(null), (opId) => { this.#opId = opId; });
        this.#opId = null;
        const on = outcome.ok ? null : endOf(outcome);
        if (on !== null && on.is !== 'already') return on;
      }
    }
    if (there(await look()) === false) return refused('claude');
    if (item.do !== 'plugin-add' && item.do !== 'plugin-update') return { is: 'done' };
    return item.values === undefined || (await set(item.values, () => Promise.resolve(null))) === null ? { is: 'done' } : { is: 'done', unset: true };
  }
}

/** Tells whether two asks are of one item without keeping the asker's word. */
const tokenOf = (op: string, at: number): string => createHash('sha256').update(`${op} ${at}`).digest('hex');

export function registerApply(on: HostOn, deps: ApplyDeps): void {
  const applying = new Applying(deps);
  on('customization.apply', async ({ op, at, key, item }) => applying.one(tokenOf(op, at), key, item));
  on('customization.applyFiles', async ({ op, at, key, item, bundle }) => applying.file(tokenOf(op, at), key, item, bundle));
  on('customization.applyStop', async ({ op, at }) => ({ stopped: applying.stop(tokenOf(op, at)) }));
  on('customization.options', async ({ plugins }) => {
    const env = await deps.captureEnv();
    const told: [string, PluginOption[]][] = [];
    const next = plugins.values(); // each is a run of Claude Code: a few at a time
    await Promise.all(Array.from({ length: 4 }, async () => { for (const id of next) told.push([id, await deps.options(id, env.HOME || '/').catch(() => [])]); }));
    return { plugins: Object.fromEntries(told) };
  });
  // RW10 G11, P4: an instruction as it is here, for the owner who asks to see both, and what was replaced long ago
  on('customization.text', async ({ key, id }) => {
    const env = await deps.captureEnv();
    const home = env.HOME || homedir();
    const l = await lookingAt({ home, folder: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), platform: deps.platform ?? process.platform }, key);
    return l === null ? { is: 'unread' as const } : textOf(l, id, TEXT_MAX);
  });
  void deps.captureEnv().then((env) => sweepReplaced(env.HOME || homedir(), Date.now())).catch(() => {});
  on('customization.applied', async () => {
    const env = await deps.captureEnv();
    deps.reloadAll(env.HOME || '/');
  });
}
