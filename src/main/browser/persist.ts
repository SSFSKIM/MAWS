// `<userData>/browser/tabs.json` (E4a execution document, Design §2 and §15; G4): the browser tabs that survive a
// relaunch, as `{url, title}` entries that load only when asked. Read once at boot; a file that cannot be read is moved
// aside as `tabs.json.broken-<epoch>` and the store starts empty. Written whole, at most once per 300 ms while dirty and
// at once at `will-quit`. Every write is synchronous, as the layout store's are (`../layout/store.ts`): the file is a few
// kilobytes, and a synchronous write leaves no asynchronous write in flight that could land after the quit's flush and
// put an older list back.
import { readFileSync, renameSync } from 'node:fs';
import * as z from 'zod';
import { AppSessionIdSchema, type AppSessionId } from '@shared/graph/ids';
import { BrowserTabIdSchema, BrowserTabSchema } from '@shared/browser/tab';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { forwardedUrl, loopbackPort } from '@shared/machine/loopback-link';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { readMark, type Mark } from '../machines/departures';

const WRITE_INTERVAL_MS = 300;

const port = z.number().int().min(1).max(65535);
export const PersistedTabSchema = BrowserTabSchema.pick({
  tabId: true,
  appSessionId: true,
  partition: true,
  url: true,
  title: true,
  favicon: true,
  zoom: true,
  createdAt: true,
  lastShownAt: true,
}).extend({
  forward: z.strictObject({ machine: MachineRefSchema, port, localPort: port }).optional(), // P5 O7 M3: the page is on `port` of the machine, through this Mac's `127.0.0.1:<localPort>`
});
// RW9 F5: with whose `localhost` the tab means. The file says it in `machines` under the tab's id: an earlier build reads a
// tab's own keys strictly and would set the whole file aside for one more, while there it passes over a key it holds no
// session for, and loses the machine alone.
// A page on another machine's loopback is written as the builds before its own storage read it (`forward`, its address on
// `127.0.0.1`), so one of them asks that machine for the port again and never this Mac's; the host it has, where that is not
// `localhost`, is in `machines` too, under the tab's id and the host.
export type PersistedTab = Omit<z.infer<typeof PersistedTabSchema>, 'forward'> & { machine?: MachineRef };

export const TabsFileSchema = z.strictObject({
  version: z.literal(1),
  tabs: z.array(PersistedTabSchema),
  selected: z.record(AppSessionIdSchema, BrowserTabIdSchema.nullable()),
  // P5 O7 M3: the sessions of another machine that have tabs here, by their bare id, with their machine (machines.ts)
  // and (RW9 F5) the tabs that mean a machine, by their tab id
  machines: z.record(z.string(), MachineRefSchema).optional(),
});
type Written = z.infer<typeof TabsFileSchema>;
export type TabsFile = Omit<Written, 'tabs' | 'machines'> & { tabs: PersistedTab[]; machines?: Record<AppSessionId, MachineRef>; mark?: Mark };

// RW11 H3: up to where these tabs were told of the org's machines (../machines/departures.ts) is a key of `machines` too,
// for the same reason: the mark's text after this, its value a ref no machine has.
const MARK = '@mark ';
const NO_MACHINE = 'departures-marked' as MachineRef;

/** The hosts beside `localhost` a machine's page can be on. */
const HOSTS = ['127.0.0.1', '[::1]'] as const;

function onHost(url: string, host: string, port: number): string {
  const parsed = new URL(url);
  parsed.hostname = host;
  parsed.port = String(port);
  return parsed.toString();
}

function fromWritten({ tabs, machines, ...rest }: Written): TabsFile {
  const sessions = { ...machines };
  let mark: Mark | null = null;
  for (const key of Object.keys(sessions).filter((key) => key.startsWith(MARK))) {
    mark = readMark(key.slice(MARK.length));
    delete sessions[key];
  }
  const read = tabs.map(({ forward, ...tab }): PersistedTab => {
    const machine = sessions[tab.tabId] ?? forward?.machine;
    delete sessions[tab.tabId];
    const host = HOSTS.find((name) => sessions[`${tab.tabId} ${name}`] !== undefined);
    if (host !== undefined) delete sessions[`${tab.tabId} ${host}`];
    const url = forward === undefined || loopbackPort(tab.url) !== forward.localPort ? tab.url : onHost(tab.url, host ?? 'localhost', forward.port);
    return machine === undefined ? { ...tab, url } : { ...tab, url, machine };
  });
  return { ...rest, tabs: read, ...(Object.keys(sessions).length > 0 && { machines: sessions }), ...(mark !== null && { mark }) };
}

function toWritten({ tabs, machines, mark, ...rest }: TabsFile, local: MachineRef | undefined): Written {
  const all: Record<string, MachineRef> = { ...machines, ...(mark !== undefined && { [`${MARK}${JSON.stringify(mark)}`]: NO_MACHINE }) };
  const written = tabs.map(({ machine, ...tab }) => {
    if (machine === undefined) return tab;
    all[tab.tabId] = machine;
    const port = machine === local ? null : loopbackPort(tab.url);
    if (port === null) return tab;
    const host = HOSTS.find((name) => name === new URL(tab.url).hostname);
    if (host !== undefined) all[`${tab.tabId} ${host}`] = machine;
    return { ...tab, url: forwardedUrl(tab.url, port), forward: { machine, port, localPort: port } };
  });
  return { ...rest, tabs: written, ...(Object.keys(all).length > 0 && { machines: all }) };
}

const EMPTY: TabsFile = { version: 1, tabs: [], selected: {} };

export function readTabsFile(file: string, { now = Date.now }: { now?: () => number } = {}): { file: TabsFile; broken: boolean } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { file: EMPTY, broken: false };
    return moveAside(file, now(), error);
  }
  try {
    const parsed = TabsFileSchema.safeParse(JSON.parse(text));
    if (parsed.success) return { file: fromWritten(parsed.data), broken: false };
    return moveAside(file, now(), parsed.error);
  } catch (error) {
    return moveAside(file, now(), error);
  }
}

function moveAside(file: string, epoch: number, reason: unknown): { file: TabsFile; broken: true } {
  const aside = `${file}.broken-${epoch}`;
  try {
    renameSync(file, aside);
    console.warn(`[browser] ${file} could not be read; moved aside as ${aside} and started empty:`, reason instanceof Error ? reason.message : reason);
  } catch (error) {
    console.warn(`[browser] ${file} could not be read nor moved aside; started empty:`, error instanceof Error ? error.message : error);
  }
  return { file: EMPTY, broken: true };
}

// Writes `contents()` to the file at most once per interval while dirty; `flushSync` writes now if anything is pending.
// Text identical to the last write is not written again (most tab changes, a memory sample or a loading flag, touch no
// field the file keeps).
export class TabsFileWriter {
  private dirty = false;
  private written: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    private readonly file: string,
    private readonly contents: () => TabsFile,
    private readonly local?: MachineRef, // this Mac's own, whose pages are written as they are
  ) {}

  markDirty(): void {
    if (this.closed) return;
    this.dirty = true;
    this.timer ??= setTimeout(() => this.flushSync(), WRITE_INTERVAL_MS);
  }

  // At quit: what is pending written, and nothing afterwards (the pages closed then are not the person closing tabs).
  close(): void {
    this.flushSync();
    this.closed = true;
  }

  flushSync(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty) return;
    this.dirty = false;
    const text = `${JSON.stringify(toWritten(this.contents(), this.local), null, 2)}\n`;
    if (text === this.written) return;
    try {
      atomicWriteFileSync(this.file, text);
      this.written = text;
    } catch (error) {
      console.warn(`[browser] could not write ${this.file}:`, error instanceof Error ? error.message : error);
    }
  }
}
