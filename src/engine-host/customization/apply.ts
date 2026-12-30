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
import { marketplaceWord, marksOfSource, pluginWord, type ConnectorEndSchema, type End, type FileEndSchema, type PluginEndSchema, type PluginItem, type Values, type WhyRefused } from '@shared/customized/act';
import { connectorWord, entryOf, isConnectorItem, type ConnectorItem, type Visit } from '@shared/customized/act-connectors';
import { TEXT_MAX, type FileItem } from '@shared/customized/act-files';
import type { SettingsItem } from '@shared/customized/act-settings';
import { marksUnder } from '@shared/customized/marks';
import type { HostOn } from '@shared/host/runtime';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { PluginsOutcome } from '@shared/ipc/schema/plugins';
import type { PluginsAction, PluginsActionInputs } from '@shared/plugins/cli';
import type { BinaryCheck } from '../binary-info';
import type { PreRunCheck } from '../plugins/runner';
import { ApplyingFiles, sweepReplaced, type Asked } from './apply-files';
import { applySettings } from './apply-settings';
import type { PluginsRunner } from '../plugins/runner';
import { doConnector, visited, type ConnectorDeps } from './connectors';
import { lookingAt, textOf } from './files';
import type { Login } from './login';
import { lookAtConnectors, lookAtPlugins, type LookDeps } from './look';

export interface ApplyDeps extends LookDeps, ConnectorDeps {
  binary(): Promise<BinaryCheck>;
  config?: PluginsRunner['config'];
  one<A extends PluginsAction>(action: A, input: PluginsActionInputs[A], cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome>;
  /** Sets a plugin's options, in the same queue. */
  configure(plugin: string, values: Values, cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome>;
  /** What Claude Code says of one's options. */
  options(plugin: string, cwd: string): Promise<PluginOption[]>;
  cancel(opId: string): boolean;
  reloadAll(cwd: string): void;
}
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
  #login: Login | null = null; // a connector's sign-in, which is outside the runner's queue: it waits for a person
  #stopped = false;
  readonly #files: ApplyingFiles;
  #frozen = false;
  #finished?: () => void;
  #changed?: () => void;

  constructor(private readonly deps: ApplyDeps) {
    this.#files = new ApplyingFiles(deps);
  }

  busy(): boolean {
    return this.#token !== null;
  }

  onChange(listener: () => void): void {
    this.#changed = listener;
  }

  /** The whole item, including undoing a failed replacement, belongs to this host. Take no more after the freeze. */
  freeze(): Promise<void> | undefined {
    this.#frozen = true;
    if (this.busy()) return new Promise((resolve) => { this.#finished = resolve; });
  }

  /** Ends the item at work, if it is that one, where Claude Code can be ended. */
  stop(token: string): boolean {
    if (this.#token !== token) return false;
    this.#stopped = true;
    if (this.#opId !== null) this.deps.cancel(this.#opId);
    this.#login?.stop();
    return true;
  }

  /** Where the item at work waits for its person's browser, if it is that one; `came`: what the browser came back with. */
  async visit(token: string, came: string | undefined): Promise<Visit | null> {
    return this.#token === token ? visited(this.#login, came) : null;
  }

  /** `asked`: the key of the look it was asked by, and Claude's folder here as that look had it. */
  async one(token: string, asked: Asked, item: PluginItem | ConnectorItem): Promise<End> {
    return this.#turn(token, async () => {
      const binary = await this.deps.binary();
      if (!binary.ok) return refused('no-claude');
      if (isConnectorItem(item)) return await doConnector(asked, item, binary, { stopped: () => this.#stopped, ref: (opId) => { this.#opId = opId; }, signIn: (login) => { this.#login = login; }, halted: HALTED, endOf }, this.deps);
      const did = { some: false };
      const end = await this.#do(asked, item, binary.path, did);
      return did.some && end.is !== 'done' && end.is !== 'already' ? { ...end, part: true } : end;
    });
  }
  /** A skill or an instruction (./apply-files.ts). `bundle`: the endpoint's file that has its bytes. */
  async file(token: string, asked: Asked, item: FileItem, bundle?: string): Promise<z.infer<typeof FileEndSchema>> {
    return this.#turn(token, () => this.#files.one(asked, item, bundle, () => this.#stopped));
  }

  async settings(token: string, asked: Asked, item: SettingsItem, bundle?: string) {
    return this.#turn(token, async () => applySettings(asked, item, bundle, {
      captureEnv: () => this.deps.captureEnv(), platform: this.deps.platform,
      config: async (line, cwd, check, stage) => {
        const binary = await this.deps.binary();
        if (!binary.ok || this.#stopped || !this.deps.config) return null;
        try { return await this.deps.config(line, cwd, binary.path, check, stage, (id) => { this.#opId = id; }); }
        finally { this.#opId = null; }
      },
    }, () => this.#stopped));
  }

  async #turn<T>(token: string, work: () => Promise<T>): Promise<T | { is: 'not-begun' }> {
    if (this.#frozen || this.busy()) return { is: 'not-begun' }; // the endpoint gives one at a time
    this.#token = token;
    this.#stopped = false;
    try {
      this.#changed?.();
      return await work();
    } finally {
      this.#token = this.#opId = null;
      this.#finished?.();
      this.#changed?.();
    }
  }

  /** `did`: something of it is done. */
  async #do({ key, folder }: Asked, item: PluginItem, binary: string, did: { some: boolean }): Promise<End> {
    const mark = marksUnder(key);
    const look = () => lookAtPlugins(key, this.deps);
    const plugin = ({ plugins }: Looked) => plugins.find(({ id }) => id === item.id);
    const market = item.id.slice(item.id.lastIndexOf('@') + 1);
    const marketplace = ({ marketplaces }: Looked, name = market) => marketplaces.find((row) => row.name === name);
    const ours = (now: Looked, name: string, from: string): boolean => marksOfSource(mark, name, from).includes(marketplace(now, name)?.mark ?? '');
    const word = (now: Looked): string => (item.do.startsWith('plugin') ? pluginWord(mark, plugin(now), marketplace(now)) : marketplaceWord(mark, marketplace(now, item.id)));
    /** Whether it is as it was asked to be; null: only the run itself can say, as of an update. */
    const there = (now: Looked): boolean | null => {
      switch (item.do) {
        case 'plugin-add': return plugin(now)?.on === true;
        case 'marketplace-add': return ours(now, item.id, item.from);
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
      if (now.folder !== folder) return { is: 'changed' };
      if (item.do === 'plugin-add') {
        if (item.market !== undefined && marketplaceWord(mark, marketplace(now)) !== item.market) return { is: 'changed' };
        if (item.from !== undefined && marketplace(now) !== undefined && !ours(now, market, item.from)) return refused('other-marketplace');
      }
      if (there(now) === true) return { is: 'already' };
      if (item.do === 'marketplace-add' && marketplace(now, item.id) !== undefined) return refused('other-marketplace');
      if (word(now) !== item.was) return { is: 'changed' };
      if (item.do === 'marketplace-remove' && now.used.has(item.id)) return refused('needed'); // Claude Code would take its plugins with it, a project's too
      return null;
    };

    const first = await look();
    const { cwd } = first;
    /** The same plugin still as the step before left it (`then`), from the marketplace it was asked of. */
    const same = (now: Looked, then: Looked): boolean => now.folder === folder && plugin(now) !== undefined && plugin(now)!.version === plugin(then)?.version && (marketplace(now)?.mark === marketplace(first)?.mark || (item.do === 'plugin-add' && item.from !== undefined && ours(now, market, item.from)));
    /** One run of Claude Code; null: it did what it was asked. `check`: what keeps it from that, read in the runner's queue right before it. */
    let result: Record<string, unknown> = {};
    const run = async (start: (check: PreRunCheck, ref: (opId: string) => void) => Promise<PluginsOutcome>, check: (now: Looked) => End | null | Promise<End | null>): Promise<End | null> => {
      if (this.#stopped) return { is: 'stopped' };
      let halted: End | null = null;
      const outcome = await start(async () => ((halted = await check(await look())) === null ? null : HALTED), (opId) => { this.#opId = opId; });
      this.#opId = null;
      if (outcome.ok) {
        result = outcome.result;
        did.some = true;
      }
      return halted ?? (outcome.ok ? null : endOf(outcome));
    };
    const does = <A extends PluginsAction>(action: A, input: PluginsActionInputs[A], check = halts) => run((before, ref) => this.deps.one(action, input, cwd, binary, before, ref), check);

    /** Null: it is there under its name. A repository can call its marketplace otherwise than it was shown here: what came is taken away again, where it is still that one and has no plugin installed. */
    const brought = async (name: string, from: string): Promise<End | null> => {
      let had: string[] = [];
      const added = await does('marketplace-add', { source: from, scope: 'user' }, (now) => { had = now.marketplaces.map((row) => row.name); return halts(now); });
      if (added !== null) return added;
      const named = result.marketplace;
      if (typeof named !== 'string' || named === name) return null;
      if (had.includes(named)) did.some = false; // it was there before
      else {
        // a Stop doesn't end this one: it undoes what this item did
        const away = await this.deps.one('marketplace-remove', { name: named, scope: 'user' }, cwd, binary, async () => {
          const now = await look();
          return now.folder === folder && ours(now, named, from) && !now.used.has(named) ? null : HALTED;
        }, () => {});
        did.some = !away.ok;
      }
      return refused('other-marketplace');
    };

    /** The names of its options that are set, a secret's among them, as Claude Code tells them; null: it doesn't. */
    const told = (): Promise<Set<string> | null> => this.deps.options(item.id, cwd).then((all) => new Set(all.filter((each) => each.set).map(({ name }) => name)), () => null);
    /** Which of `names` can't be written over: those that aren't as they were (`then`, `at`), and of a plugin that is new here (`at` null) all that are set. */
    const held = async (names: string[], now: Looked, then: Looked, at: ReadonlySet<string> | null): Promise<boolean> => {
      const set = await told();
      const is = (of: Looked, name: string) => plugin(of)?.set?.find((each) => each.name === name)?.mark ?? null;
      return names.some((name) => set === null || (set.has(name) && at?.has(name) !== true) || is(now, name) !== (at === null ? null : is(then, name)));
    };
    /** Its options, once the rest is done; `kept`: they weren't taken, or it has some of its own there. Null: they were. */
    const set = async (values: Values, left: Looked, then: Looked, at: ReadonlySet<string> | null): Promise<'kept' | 'changed' | 'stopped' | null> => {
      const end = await run((before, ref) => this.deps.configure(item.id, values, cwd, binary, before, ref), async (now) => (!same(now, left) ? { is: 'changed' } : (await held(Object.keys(values), now, then, at)) ? refused('values') : null));
      return end === null ? null : end.is === 'changed' || end.is === 'stopped' ? end.is : 'kept';
    };

    const before = halts(first);
    if (before?.is === 'already' && item.do === 'plugin-add' && item.values !== undefined) {
      // another item brought it, or somebody did: its options are set where it has none of these yet
      const end = await set(item.values, first, first, null);
      return end === null ? { is: 'done' } : end === 'kept' ? { is: 'already', unset: true } : { is: end };
    }
    if (before !== null) return before;

    const at = (item.do === 'plugin-set' || item.do === 'plugin-update' || item.do === 'plugin-on') && item.values !== undefined ? await told() : null;
    if (item.do === 'plugin-set' && at === null) return refused('claude');
    if (item.do === 'plugin-set') return (await run((check, ref) => this.deps.configure(item.id, item.values, cwd, binary, check, ref), async (now) => halts(now) ?? ((await held(Object.keys(item.values), now, first, at)) ? { is: 'changed' } : null))) ?? { is: 'done' };
    if (item.do === 'marketplace-add') {
      const end = await brought(item.id, item.from);
      if (end !== null) return end;
    } else if (item.do === 'plugin-add') {
      if (marketplace(first) === undefined) {
        const end = await brought(market, item.from!);
        if (end !== null) return end;
      }
      const end = await does('install', { plugin: item.id, scope: 'user', acceptCommand: item.accept }, (now) => halts(now) ?? (marketplace(now) === undefined ? { is: 'changed' } : null));
      if (end !== null) return end;
    } else {
      const end = await (item.do === 'plugin-update' ? does('update', { plugin: item.id, scope: 'user', acceptCommand: item.accept })
        : item.do === 'plugin-on' ? does('enable', { plugin: item.id, scope: 'user' })
          : item.do === 'plugin-off' ? does('disable', { plugin: item.id, scope: 'user' })
            : item.do === 'plugin-remove' ? does('uninstall', { plugin: item.id, scope: 'user' })
              : item.do === 'marketplace-update' ? does('marketplace-update', { name: item.id })
                : does('marketplace-remove', { name: item.id, scope: 'user' }));
      if (end !== null) return end;
    }
    const now = await look();
    let newer = true;
    if (item.do === 'plugin-update') {
      const version = plugin(now)?.version ?? null;
      const said = result.updateOutcome;
      newer = said === undefined ? version === null || version !== plugin(first)?.version : said !== 'up_to_date';
      did.some = newer;
      if (item.on === true) {
        const on = await does('enable', { plugin: item.id, scope: 'user' }, (then) => (!same(then, now) ? { is: 'changed' } : plugin(then)!.on ? { is: 'already' } : null));
        if (on !== null && on.is !== 'already') return on;
      }
    }
    if (there(now) === false) return refused('claude');
    if ((item.do === 'plugin-add' || item.do === 'plugin-update' || item.do === 'plugin-on') && item.values !== undefined) {
      const end = await set(item.values, now, first, at);
      if (end === 'changed' || end === 'stopped') return { is: end };
      if (newer) return end === null ? { is: 'done' } : { is: 'done', unset: true };
    }
    return newer ? { is: 'done' } : refused('no-newer');
  }
}

/** Tells whether two asks are of one item without keeping the asker's word. */
const tokenOf = (op: string, at: number): string => createHash('sha256').update(`${op} ${at}`).digest('hex');

export function registerApply(on: HostOn, deps: ApplyDeps): Applying {
  const applying = new Applying(deps);
  on('customization.apply', async ({ op, at, key, folder, item }) => (await applying.one(tokenOf(op, at), { key, folder }, item)) as z.infer<typeof PluginEndSchema>);
  on('customization.applyConnector', async ({ op, at, key, folder, item }) => (await applying.one(tokenOf(op, at), { key, folder }, item as ConnectorItem)) as z.infer<typeof ConnectorEndSchema>);
  on('customization.applyFiles', async ({ op, at, key, folder, item, bundle }) => applying.file(tokenOf(op, at), { key, folder }, item, bundle));
  on('customization.applySettings', async ({ op, at, key, folder, item, bundle }) => applying.settings(tokenOf(op, at), { key, folder }, item, bundle));
  on('customization.applyStop', async ({ op, at }) => ({ stopped: applying.stop(tokenOf(op, at)) }));
  on('customization.applyVisit', async ({ op, at, came }) => ({ visit: await applying.visit(tokenOf(op, at), came) }));
  on('customization.connectors', async ({ key, ids }) => {
    const mark = marksUnder(key);
    const all = [...(await lookAtConnectors(key, ids, deps))];
    return { home: all[0]?.[1].home ?? '/', connectors: all.flatMap(([id, { entry, row }]) => (entry === null ? [] : [{ id, word: connectorWord(mark, row), entry: entryOf(entry) }])) };
  });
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
  if ((deps.platform ?? process.platform) === 'linux') void deps.captureEnv().then((env) => sweepReplaced(env.HOME || homedir(), Date.now())).catch(() => {});
  on('customization.applied', async () => {
    const env = await deps.captureEnv();
    deps.reloadAll(env.HOME || '/');
  });
  return applying;
}
