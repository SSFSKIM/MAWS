// How this machine is set up for the person's chats in every project, as one statement (RW10 G11; the contract and what may
// be in it, src/shared/customized/contract.ts). It is the same read for the machine's own app and for its owner on another
// machine, so that two of them can be compared.
//
// Claude Code's own listings say which plugins and marketplaces there are; everything else is read from the files, bounded,
// and never written. A path is resolved by the home's walk (src/shared/machine/home-folders.ts): a link is followed only to
// where it stays in the home, or in Claude's folder where the person moved that out of it, and nothing in a protected folder
// of macOS is touched, not even to look. What lies elsewhere is told as that.
//
// Paths of this home are written `~` before they are marked: the same setup in two homes is the same. An address and a
// header's value are nobody's paths, and are marked as they are.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, readlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { marketplaceMark } from '@shared/customized/act';
import { TextIdSchema } from '@shared/customized/act-files';
import { connectorRow } from '@shared/customized/connector';
import { LOOK_BOUNDS, type InstructionKind, type Look, type LookFile, type LookInput, type Runs, type UNTOLD } from '@shared/customized/contract';
import { marksUnder, type Marks } from '@shared/customized/marks';
import { firstWord, GLOBAL_SETTINGS, holdsKeyForm, hostOf, isKeyFile, namesPath, NOT_THE_PERSONS, plainAddress, plainEntry, plainSetting, plainText, plainWords, programOf, scriptOf } from '@shared/customized/plain';
import { commandOf, entryHere, fields, foldersOf, hookIdentity } from './settings';
import type { HostOn } from '@shared/host/runtime';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import type { ManifestItemRef, PluginManifestView } from '@shared/ipc/schema/plugins';
import { readableInside, walk, within, type Home } from '@shared/machine/home-folders';
import { configFileOf, legacyConfigFileOf, nodeSourceFiles } from '../connectors/source-entry';
import type { PluginListRow } from '../plugins/cli-result';
import { recover } from './file-swap';

export const FILES_BOUND = { skill: 20 * 1024 * 1024, all: 96 * 1024 * 1024, depth: 12 } as const;
const JSON_MAX = 16 * 1024 * 1024;
/** A kind that isn't read by then is said not to be: the whole answer is within a host request's own bound. */
export const KIND_MS = 7_000;

export interface LookDeps {
  captureEnv(): Promise<Record<string, string>>;
  /** Claude Code's listings for its own folder, where what is installed for one project alone isn't asked about. */
  plugins(cwd: string, until: AbortSignal): Promise<PluginListRow[]>;
  marketplaces(cwd: string, until: AbortSignal): Promise<Marketplace[]>;
  manifests(cwd: string, items: ManifestItemRef[], until: AbortSignal): Promise<PluginManifestView[]>;
  platform?: NodeJS.Platform;
  kindMs?: number; // tests
}
type Why = (typeof UNTOLD)[number];
type Kind<K extends 'plugins' | 'marketplaces' | 'skills' | 'instructions' | 'connectors'> = Look[K];
const NONE = { read: false, rows: [] };
const byId = <T extends { id: string }>(rows: T[]): T[] => rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, LOOK_BOUNDS.rows);
const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const absent = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
const named = (name: string): boolean => name.length > 0 && name.length <= LOOK_BOUNDS.name;

export class Looking {
  private left = FILES_BOUND.all;
  private many = LOOK_BOUNDS.allFiles;
  readonly where: Home;
  private readonly homely: RegExp;
  constructor(readonly home: string, readonly root: string /* Claude's folder, resolved */, readonly named: string /* as it is written */, readonly env: Record<string, string>, readonly mark: Marks, platform: NodeJS.Platform, readonly until: AbortSignal /* nobody waits for it any more, so nothing further is begun */) {
    this.where = { home, platform };
    this.homely = new RegExp(`(?<![\\w.%~/-])${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/:;"'\\s,)])`, 'g');
  }

  /** The same value with this home written `~`. */
  tilde<T>(value: T): T {
    if (typeof value === 'string') return (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : value.replace(this.homely, '~')) as T;
    if (Array.isArray(value)) return value.map((each) => this.tilde(each as unknown)) as T;
    const map = record(value);
    return (map === null ? value : Object.fromEntries(Object.entries(map).map(([key, each]) => [this.tilde(key), this.tilde(each)]))) as T;
  }

  /** Where `path` leads, if that is looked at; null: nothing is there. */
  async place(path: string, file = false): Promise<{ real: string } | Exclude<Why, 'too-large'> | null> {
    this.until.throwIfAborted();
    const out = !within(this.root, this.home); // Claude's folder was moved out of the home: its own inside is still looked at
    const found = await walk(path, this.where, { opened: () => false, file, outside: out });
    if (found.ok) return within(found.real, this.home) || within(found.real, this.root) ? { real: found.real } : 'elsewhere';
    if (found.reason !== 'no-folder') return 'elsewhere';
    try { await lstat(path); return 'unread'; } catch (error) { return absent(error) ? null : 'unread'; } // a link that leads nowhere, or not what it was taken for
  }

  /** An unsettled swap can leave the destination missing or visible under a link. */
  async settled(path: string, pending: ReadonlySet<string> | null) {
    if (!pending || pending.has(path)) return 'unread' as const;
    const at = await this.place(path, true);
    return at && typeof at !== 'string' && pending.has(at.real) ? 'unread' as const : at;
  }

  /** A file's words, or why not; null: there is none. */
  async words(path: string, pending: ReadonlySet<string> | null = new Set()): Promise<{ text: string } | Exclude<Why, 'too-large'> | null> {
    const at = await this.settled(path, pending);
    if (at === null || typeof at === 'string') return at;
    try { const text = await nodeSourceFiles.read(at.real, JSON_MAX); return text === null ? null : { text }; } catch { return 'unread'; }
  }
  async json(path: string, pending?: ReadonlySet<string> | null): Promise<{ value: Record<string, unknown> | null } | null> {
    const words = await this.words(path, pending);
    if (words === null) return { value: null };
    if (typeof words === 'string') return null;
    try { const value = record(JSON.parse(words.text)); return value === null ? null : { value }; } catch { return null; }
  }

  /** One file, by its bytes; `real` is resolved already. */
  async file(real: string, path: string, place: readonly string[]): Promise<LookFile | Why> {
    let handle;
    try { handle = await open(real, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch { return 'unread'; }
    try {
      const info = await handle.stat();
      if (!info.isFile()) return 'unread';
      if (info.size > FILES_BOUND.skill || info.size > this.left) return 'too-large';
      const hash = createHash('sha256');
      const kept: Buffer[] = [];
      let size = 0;
      for (;;) {
        this.until.throwIfAborted();
        const { bytesRead, buffer } = await handle.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, null);
        if (bytesRead === 0) break;
        size += bytesRead;
        if (size > FILES_BOUND.skill) return 'too-large'; // it grew
        const part = buffer.subarray(0, bytesRead);
        hash.update(part);
        kept.push(part);
      }
      this.left -= size;
      const program = (info.mode & 0o100) !== 0;
      const key = isKeyFile(path) || isKeyFile(real) || holdsKeyForm(Buffer.concat(kept).toString('utf8'));
      return { path, size, at: Math.trunc(info.mtimeMs), mark: this.mark([...place, path], [hash.digest('hex'), program]), ...(program && { program }), ...(key && { key }) };
    } catch { return 'unread'; } finally { await handle.close(); }
  }

  /** Everything below a folder, in the order of its paths, with what a link in it leads to; one that can't be followed leaves the whole of it untold. */
  async files(real: string, place: readonly string[], destination = real): Promise<LookFile[] | Why> {
    const found: LookFile[] = [];
    let size = 0;
    const below = async (folder: string, named: string, depth: number, inside: readonly string[]): Promise<Why | null> => {
      if (depth > FILES_BOUND.depth) return 'too-large';
      if (!readableInside(folder, this.where, () => false)) return 'elsewhere'; // a link may lead to a folder that a protected one is in
      let entries;
      try { entries = await readdir(folder, { withFileTypes: true }); } catch { return 'unread'; }
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        this.until.throwIfAborted();
        if (NOT_THE_PERSONS.has(entry.name)) continue;
        const at = join(folder, entry.name);
        const path = named === '' ? entry.name : `${named}/${entry.name}`;
        if (path.length > 1024 || found.length >= Math.min(LOOK_BOUNDS.files, this.many)) return 'too-large';
        let to = at;
        let folderToo = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          // Links in a staged skill came from the original. Resolve there: the copy is one folder deeper.
          const original = real !== destination && within(at, real) ? join(destination, relative(real, at)) : at;
          const leads = await this.place(original, true);
          if (leads === null) continue; // gone meanwhile
          if (typeof leads === 'string') return leads;
          to = real !== destination && within(leads.real, destination) ? join(real, relative(destination, leads.real)) : leads.real;
          if (inside.includes(to)) { // into itself
            const [says, info] = await Promise.all([readlink(at), lstat(at)]);
            found.push({ path, size: 0, at: Math.trunc(info.mtimeMs), mark: this.mark([...place, path], ['link', this.tilde(says)]) });
            continue;
          }
          folderToo = (await lstat(to)).isDirectory();
        } else if (!folderToo && !entry.isFile()) continue;
        if (folderToo) { const why = await below(to, path, depth + 1, [...inside, to]); if (why !== null) return why; continue; }
        const file = await this.file(to, path, place);
        if (typeof file === 'string') return file;
        size += file.size;
        if (size > FILES_BOUND.skill) return 'too-large';
        found.push(file);
      }
      return null;
    };
    const why = await below(real, '', 0, [real]);
    if (why === null) this.many -= found.length;
    return why ?? found;
  }

  /** Whether the program is there: on the login shell's PATH by its name, or where a path leads. Null: that isn't looked at. */
  async has(command: string): Promise<boolean | null> {
    const at = command.replace(/^~(?=\/)/, this.home);
    if (isAbsolute(at)) {
      const place = within(at, this.home) ? await this.place(at, true) : { real: at };
      return place === null ? false : typeof place === 'string' ? null : nodeSourceFiles.executable(place.real);
    }
    if (at.includes('/')) return null;
    for (const folder of (this.env.PATH ?? '').split(delimiter)) if (isAbsolute(folder) && (await nodeSourceFiles.executable(join(folder, at)))) return true;
    return false;
  }
}

/** What a skill says of itself in its head, where that may be said. */
function aboutOf(text: string): string | null {
  const head = /^---\r?\n(.*?)\r?\n---/s.exec(text)?.[1];
  const said = head === undefined ? undefined : /^description:[ \t]*(\S.*?)[ \t]*$/m.exec(head)?.[1]?.replace(/^(["'])(.*)\1$/, '$2');
  return said === undefined || /^[>|]/.test(said) ? null : plainWords(said, 400);
}

// A missing destination can mean the first half of a swap, not permission to install a fresh copy.
const heldIn = (pending: ReadonlySet<string>, folder: string): string[] => [...pending].filter((path) => dirname(path) === folder).map((path) => basename(path));

async function skills(l: Looking, pending: ReadonlySet<string>): Promise<Kind<'skills'>> {
  const folder = await l.place(join(l.root, 'skills'));
  if (typeof folder === 'string') return NONE;
  const real = folder?.real ?? join(l.root, 'skills');
  const rows: Kind<'skills'>['rows'] = [];
  const names = new Set(heldIn(pending, real));
  if (folder) for (const entry of await readdir(real, { withFileTypes: true })) if (entry.isDirectory() || entry.isSymbolicLink()) names.add(entry.name);
  for (const id of names) {
    if (id === 'synced' || NOT_THE_PERSONS.has(id) || !named(id)) continue;
    const path = join(real, id);
    const at = await l.place(path);
    if (pending.has(path) || (at && typeof at !== 'string' && pending.has(at.real))) { rows.push({ id, files: null, why: 'unread' }); continue; }
    if (at === null) continue;
    if (typeof at === 'string') { rows.push({ id, files: null, why: at }); continue; }
    const words = await l.words(join(at.real, 'SKILL.md'));
    if (words === null) continue; // a folder of something else
    const files = typeof words === 'string' ? words : await l.files(at.real, ['skill', id]);
    const about = typeof words === 'string' ? null : aboutOf(words.text);
    rows.push({ id, ...(about !== null && { about }), ...(typeof files === 'string' ? { files: null, why: files } : { files }) });
  }
  return { read: rows.length <= LOOK_BOUNDS.rows, rows: byId(rows) };
}

const FOLDERS: readonly [string, InstructionKind][] = [['rules', 'rule'], ['agents', 'agent'], ['commands', 'command'], ['output-styles', 'style']];
async function instructions(l: Looking, pending: ReadonlySet<string>): Promise<Kind<'instructions'>> {
  const rows: Kind<'instructions'>['rows'] = [];
  let read = true;
  const held = new Set<string>();
  const withhold = (id: string, is: InstructionKind) => {
    if (!held.has(id)) rows.push({ id, is, file: null, why: 'unread' });
    held.add(id);
  };
  for (const path of pending) {
    const id = relative(l.root, path);
    if (TextIdSchema.safeParse(id).success) withhold(id, FOLDERS.find(([folder]) => id.startsWith(folder + '/'))?.[1] ?? 'memory');
  }
  const one = async (path: string, is: InstructionKind) => {
    const id = relative(l.root, path);
    if (held.has(id)) return;
    const at = await l.place(path, true);
    if (at === null) return;
    if (typeof at !== 'string' && pending.has(at.real)) return withhold(id, is);
    const file = typeof at === 'string' ? at : await l.file(at.real, id, ['instruction']);
    rows.push(typeof file === 'string' ? { id, is, file: null, why: file } : { id, is, file });
  };
  await one(join(l.root, 'CLAUDE.md'), 'memory');
  for (const [folder, is] of FOLDERS) {
    // a thing is called by the names that lead to it, whatever is a link on the way
    const below = async (path: string, inside: readonly string[]): Promise<void> => {
      const at = await l.place(path);
      if (at === null || (typeof at !== 'string' && inside.includes(at.real))) return; // or it leads into itself
      if (typeof at === 'string' || inside.length > FILES_BOUND.depth || rows.length > LOOK_BOUNDS.rows) return void (read = false);
      let entries;
      for (const name of heldIn(pending, at.real)) {
        const id = relative(l.root, join(path, name));
        if (TextIdSchema.safeParse(id).success) withhold(id, is);
      }
      try { entries = await readdir(at.real, { withFileTypes: true }); } catch { return void (read = false); }
      for (const entry of entries) {
        if (NOT_THE_PERSONS.has(entry.name)) continue;
        const each = join(path, entry.name);
        const leads = entry.isSymbolicLink() ? await l.place(each, true) : null;
        const folderToo = entry.isDirectory() || (leads !== null && typeof leads !== 'string' && (await lstat(leads.real)).isDirectory());
        if (folderToo) await below(each, [...inside, at.real]);
        else if (entry.name.endsWith('.md')) { if (entry.isFile() || leads !== null) await one(each, is); } else if (typeof leads === 'string') read = false; // it may be a folder of them
      }
    };
    await below(join(l.root, folder), []);
  }
  return { read: read && rows.length <= LOOK_BOUNDS.rows, rows: byId(rows) };
}

async function connectors(l: Looking, global: Record<string, unknown> | null): Promise<Kind<'connectors'>> {
  const servers = global?.mcpServers === undefined ? {} : record(global.mcpServers);
  if (servers === null) return NONE;
  const rows: Kind<'connectors'>['rows'] = [];
  let read = true;
  for (const [id, value] of Object.entries(servers)) {
    const entry = record(value);
    if (entry === null || !named(id)) { read = false; continue; }
    const row = connectorRow('connector', id, { ...l.tilde(entry), ...(entry.headers !== undefined && { headers: entry.headers }) }, l.mark);
    rows.push(typeof entry.command === 'string' && row.transport === 'stdio' ? { ...row, found: await l.has(entry.command) } : row);
  }
  return { read: read && rows.length <= LOOK_BOUNDS.rows, rows: byId(rows) };
}

/** `read` false: there are more than are told. */
async function settings(l: Looking, pending: ReadonlySet<string>, own: Record<string, unknown>, global: Record<string, unknown>): Promise<Look['settings']> {
  const values: Look['settings']['values'] = [];
  const entries: Look['settings']['entries'] = [];
  const runs: Look['settings']['runs'] = [];
  const variables: Look['settings']['variables'] = [];
  const seen = new Set<string>();
  for (const { kind, key, value, on, mark } of fields(l, own, global)) {
    if (kind === 'variable') variables.push({ key, mark });
    else if (kind === 'setting') {
      const plain = plainSetting(key, value);
      values.push({ key, ...(GLOBAL_SETTINGS.has(key) && Object.hasOwn(own, key) && { inSettings: true as const }), ...(plain !== undefined && { value: plain }), mark });
    } else if (kind === 'entry') {
      if (!seen.has(mark)) entries.push({ key, entry: typeof value === 'string' ? plainEntry(key, entryHere(l, key, value)) : null, mark });
      seen.add(mark);
    } else {
      const command = commandOf(value);
      const program = command === null ? null : programOf(command);
      const script = command === null ? null : scriptOf(command, foldersOf(l));
      const at = script === null ? null : await l.settled(script.path.replace(/^~/, l.home), pending);
      const file = script === null || at === null || typeof at === 'string' ? null : await l.file(at.real, script.below, ['script']);
      const hook = on === null ? undefined : hookIdentity(l, on, value);
      runs.push({ ...(hook && { hook }),
        key, on, program, ...(program !== null && namesPath(command!) && { byPath: true as const }), found: program === null ? null : await l.has(firstWord(command!)!),
        script: script?.below ?? null, file: typeof file === 'string' ? null : file, ...(typeof at === 'string' ? { why: at } : typeof file === 'string' && { why: file }), mark,
      });
    }
  }
  const order = <T extends { key: string; mark: string }>(rows: T[]): T[] => rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, LOOK_BOUNDS.rows);
  return { read: [values, entries, runs, variables].every(({ length }) => length <= LOOK_BOUNDS.rows), values: order(values), entries: order(entries), runs: order(runs), variables: order(variables) };
}

const OF_THE_ACCOUNT = /@(?:builtin|synced|session|skills-dir|inline)$/; // Claude Code's own, those of the claude.ai account, and those read as skills
async function plugins(l: Looking, deps: LookDeps, cwd: string, own: Record<string, unknown> | null): Promise<Kind<'plugins'>> {
  const listed = (await deps.plugins(cwd, l.until)).filter((row) => row.scope === 'user' && !OF_THE_ACCOUNT.test(row.id) && named(row.id));
  const items = listed.slice(0, 256).map((row): ManifestItemRef => ({ kind: 'installation', id: row.id, scope: row.scope, projectPath: row.projectPath }));
  l.until.throwIfAborted();
  const views = await deps.manifests(cwd, items, l.until).catch(() => []);
  const runsOf = (at: number): Runs[] | null => {
    const view = views[at];
    if (view?.state !== 'read' || view.partial) return null;
    const { hooks, hookModules, mcpServers, mcpBundles, monitors } = view.components;
    return [...(hooks.length > 0 ? (['hooks'] as const) : []), ...(mcpServers.length + mcpBundles > 0 ? (['servers'] as const) : []), ...(monitors.length > 0 ? (['monitors'] as const) : []), ...(hookModules > 0 ? (['mods'] as const) : [])];
  };
  const needsOf = (id: string, at: number): { needs?: string[] } => {
    const needs = (views[at]?.needs ?? []).map((each) => (each.includes('@') ? each : `${each}${id.slice(id.lastIndexOf('@'))}`)).filter(named).slice(0, 64);
    return needs.length > 0 ? { needs } : {};
  };
  const configs = record(own?.pluginConfigs) ?? {};
  return {
    read: listed.length <= LOOK_BOUNDS.rows,
    rows: byId(listed.map((row, at) => ({
      id: row.id, version: (row.readFromFolder === null ? row.version : (row.folderVersion ?? row.version))?.slice(0, LOOK_BOUNDS.name) ?? null, on: row.enabled, faulty: row.errors.length > 0, runs: runsOf(at), ...needsOf(row.id, at), ...(views[at]?.options === true && { options: true as const }),
      set: own === null ? null : Object.entries(record(record(configs[row.id])?.options) ?? {}).filter(([name]) => named(name)).map(([name, value]) => ({ name, mark: l.mark(['plugin', row.id, name], l.tilde(value)) })),
    }))),
  };
}

const LOCAL_SOURCES: ReadonlySet<string> = new Set(['directory', 'file']);
async function marketplaces(l: Looking, deps: LookDeps, cwd: string): Promise<Kind<'marketplaces'>> {
  const rows = (await deps.marketplaces(cwd, l.until)).filter(({ name, source }) => named(name) && source !== 'claudeai'); // that one is the account's
  return {
    read: rows.length <= LOOK_BOUNDS.rows,
    rows: rows.slice(0, LOOK_BOUNDS.rows).sort((a, b) => (a.name < b.name ? -1 : 1)).map(({ name, source, locator, ref }) => {
      const local = LOCAL_SOURCES.has(source);
      const from = local || locator === null ? null : /^[\w.-]+\/[\w.-]+$/.test(locator) ? plainText(locator) : plainAddress(locator) ? plainText(locator.replace(/^https?:\/\//, '').replace(/\.git$/, '')) : hostOf(locator);
      return { name, from, local, mark: marketplaceMark(l.mark, name, source, l.tilde(locator), ref ?? null) };
    }),
  };
}

/**
 * What of it an item about a plugin or a marketplace is checked by, read now; it throws where it can't be read. `used`: the
 * marketplaces a plugin is installed from, in a project too, which a look doesn't tell.
 */
export async function lookAtPlugins(key: string, deps: LookDeps): Promise<{ folder: string; cwd: string; plugins: Kind<'plugins'>['rows']; marketplaces: Kind<'marketplaces'>['rows']; used: ReadonlySet<string> }> {
  const env = await deps.captureEnv();
  const home = env.HOME || homedir();
  const written = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const platform = deps.platform ?? process.platform;
  const whole = await walk(written, { home, platform }, { opened: () => false, outside: true });
  const [root, cwd] = whole.ok ? [whole.real, whole.real] : [written, home];
  const l = new Looking(home, root, written, env, marksUnder(key), platform, new AbortController().signal); // a change waits for its look
  const own = await l.json(join(root, 'settings.json'));
  if (own === null) throw new Error('settings.json is not read');
  const listed = await deps.plugins(cwd, l.until);
  const [plugin, market] = await Promise.all([plugins(l, { ...deps, plugins: () => Promise.resolve(listed), manifests: () => Promise.resolve([]) }, cwd, own.value ?? {}), marketplaces(l, deps, cwd)]);
  return { folder: written, cwd, plugins: plugin.rows, marketplaces: market.rows, used: new Set(listed.map(({ id }) => id.slice(id.lastIndexOf('@') + 1))) };
}

/** One connector of the person's as Claude Code's file has it now, and as a look tells it. */
export interface ConnectorNow { folder: string; cwd: string; home: string; entry: Record<string, unknown> | null; row: Kind<'connectors'>['rows'][number] | undefined; rowOf(entry: Record<string, unknown>): Kind<'connectors'>['rows'][number] }
/** It throws where that file can't be read. */
export async function lookAtConnectors(key: string, ids: readonly string[], { captureEnv, platform = process.platform }: Pick<LookDeps, 'captureEnv' | 'platform'>): Promise<ReadonlyMap<string, ConnectorNow>> {
  const env = await captureEnv();
  const home = env.HOME || homedir();
  const written = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const whole = await walk(written, { home, platform }, { opened: () => false, outside: true });
  const l = new Looking(home, whole.ok ? whole.real : written, written, env, marksUnder(key), platform, new AbortController().signal);
  const configured = { ...env, HOME: home };
  const [file, legacy] = [configFileOf(configured), legacyConfigFileOf(configured)];
  const global = file === null || legacy === null || (await nodeSourceFiles.exists(legacy)) ? null : await l.json(file);
  const servers = global === null ? null : global.value?.mcpServers === undefined ? {} : record(global.value.mcpServers);
  if (servers === null) throw new Error('the connectors are not read');
  return new Map(ids.map((id) => {
    const rowOf = (entry: Record<string, unknown>) => connectorRow('connector', id, { ...l.tilde(entry), ...(entry.headers !== undefined && { headers: entry.headers }) }, l.mark);
    const entry = Object.hasOwn(servers, id) ? record(servers[id]) : null;
    if (entry === null && Object.hasOwn(servers, id)) throw new Error('a connector is not read');
    return [id, { folder: written, cwd: whole.ok ? whole.real : home, home, entry, row: entry === null ? undefined : rowOf(entry), rowOf }];
  }));
}

/** The statement. Each kind answers for itself: one that can't be read says so and takes no other with it. */
export async function lookAt({ key, programs, scripts }: LookInput, deps: LookDeps): Promise<Look> {
  const env = await deps.captureEnv();
  const home = env.HOME || homedir();
  const written = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const nothing = { plugins: NONE, marketplaces: NONE, skills: NONE, instructions: NONE, connectors: NONE, settings: { read: false, values: [], entries: [], runs: [], variables: [] } };
  const platform = deps.platform ?? process.platform;
  const whole = isAbsolute(written) ? await walk(written, { home, platform }, { opened: () => false, outside: true }) : ({ ok: false, reason: 'unread' } as const);
  // no folder yet: Claude Code has never run here, and its listings are asked for the home
  const root = whole.ok ? whole.real : whole.reason === 'no-folder' ? written : null;
  const late = new AbortController();
  const l = new Looking(home, root ?? written, written, env, marksUnder(key), platform, late.signal);
  const has: Look['has'] = {};
  for (const program of programs) has[program] = (await l.has(program)) === true;
  if (root === null) return { folder: written, ...nothing, has };

  const pending = whole.ok ? await recover(root, l.where).catch(() => null) : new Set<string>();
  const configured = { ...env, HOME: home };
  const globalFile = configFileOf(configured);
  const legacy = legacyConfigFileOf(configured);
  const alone = legacy !== null && !(await nodeSourceFiles.exists(legacy).catch(() => true)); // with the older file beside it, which one counts isn't known
  const [own, global] = await Promise.all([l.json(join(root, 'settings.json'), pending), globalFile !== null && alone ? l.json(globalFile) : null]);
  const over = new Promise<void>((resolve) => late.signal.addEventListener('abort', () => resolve(), { once: true }));
  const timer = setTimeout(() => late.abort(), deps.kindMs ?? KIND_MS); // for them all: they begin together
  const kind = <T, N>(reading: Promise<T>, none: N): Promise<T | N> => Promise.race([reading.catch(() => none), over.then(() => none)]);
  const cwd = whole.ok ? root : home;
  const probe = async () => {
    // Also look for a script that none of this machine's own hooks names yet.
    const probed: NonNullable<Look['scripts']> = [];
    for (const path of scripts ?? []) {
      const name = join(l.root, path);
      const at = await l.settled(name, pending);
      const file = at === null || typeof at === 'string' ? at : await l.file(at.real, path, ['script']);
      // A missing script can still have a linked parent. Reading through it is not permission to replace the target.
      let ancestor = name;
      let found = at;
      while (found === null && ancestor !== l.root) {
        ancestor = dirname(ancestor);
        found = await l.place(ancestor);
      }
      const linked = found && typeof found !== 'string' && found.real !== ancestor;
      probed.push({ path, file: typeof file === 'string' ? null : file, unread: typeof file === 'string', ...(linked && { linked: true }) });
    }
    return probed;
  };
  const [skillRows, instructionRows, connectorRows, settingRows, pluginRows, marketplaceRows, probed] = await Promise.all([
    pending ? kind(skills(l, pending), NONE) : NONE,
    pending ? kind(instructions(l, pending), NONE) : NONE,
    global === null ? NONE : kind(connectors(l, global.value), NONE),
    !pending || own === null ? null : kind(settings(l, pending, own.value ?? {}, global?.value ?? {}), null),
    kind(plugins(l, deps, cwd, own === null ? null : (own.value ?? {})), NONE),
    kind(marketplaces(l, deps, cwd), NONE),
    kind(probe(), scripts?.map((path) => ({ path, file: null, unread: true })) ?? []),
  ]).finally(() => clearTimeout(timer));
  return {
    ...(scripts && { scripts: probed }),
    folder: written, plugins: pluginRows, marketplaces: marketplaceRows, skills: skillRows, instructions: instructionRows, connectors: connectorRows,
    settings: settingRows === null ? nothing.settings : { ...settingRows, read: settingRows.read && global !== null }, has,
  };
}

export const registerLook = (on: HostOn, deps: LookDeps): void => on('customization.look', (input) => lookAt(input, deps));
