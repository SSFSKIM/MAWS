// What became of the messages a session sent to other machines, as this machine knows it (RW10's X11; docs/doperpowers/
// specs/2026-12-30-rw10-g7-message-fate-design.md): sminos's listing for its engine session, `$SMINOS_HOME/fates/
// <engine session>.json`, read as another program's file and followed by its directory. It is `mawsd`'s and not the
// spine's, which is released while the machine is quiet: another machine's app may still be looking then. Nothing is
// watched while nobody follows a session, and no timer runs.
import { join } from 'node:path';
import type { ClientRef } from '@shared/ipc/client';
import { NO_FATES, parseFates, type MessageFates } from '@shared/sessions/fates';
import { readBoundedFile } from '../services/fs/bounded-file';
import { watchListing } from '../services/sheet/held';

export const FATES_MAX_BYTES = 2 * 1024 * 1024; // some ten thousand recipients: past it, no listing sminos writes
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // it becomes a file's name

export interface SessionFatesDeps {
  home(): Promise<string | null>; // sminos's, null where there is none
  engineOf(appSessionId: string): Promise<string | null>; // the engine session this machine keeps under the id
  emit(appSessionId: string): void; // it changed
  log(line: string): void;
  watch?: typeof watchListing;
}

export interface SessionFates {
  read(appSessionId: string): Promise<MessageFates>;
  /** Whether `client` is told of the session's changes; its end lets go. A change after this resolved is told. */
  follow(appSessionId: string, client: ClientRef, on: boolean): Promise<void>;
  /** The session's record says which engine session it has now. */
  moved(appSessionId: string, engineSessionId: string | null): void;
  stop(): void;
}

interface Followed {
  clients: Map<ClientRef, () => void>;
  engine?: string | null;
  text?: string; // the listing as last seen; none before the first look
}

export function createSessionFates({ home, engineOf, emit, log, watch = watchListing }: SessionFatesDeps): SessionFates {
  const followed = new Map<string, Followed>();
  let watcher: { close(): void } | null = null;
  let stopped = false;
  let looking: Promise<void> | null = null;
  let again = false;

  /** The listing's text; empty where there is none this machine may take. */
  async function textOf(engine: string | null | undefined): Promise<string> {
    const at = await home();
    if (at === null || engine == null || !SESSION.test(engine)) return '';
    try {
      return await readBoundedFile(join(at, 'fates', `${engine}.json`), { maxBytes: FATES_MAX_BYTES, noLink: true, ownOnly: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[fates] a listing was not taken: ${(error as Error).message}`);
      return '';
    }
  }

  async function lookOnce(): Promise<void> {
    for (const [id, entry] of [...followed]) {
      if (entry.engine === undefined) {
        const found = await engineOf(id);
        if (entry.engine === undefined) entry.engine = found; // else its record said so meanwhile
      }
      const { engine } = entry;
      const text = await textOf(engine);
      if (followed.get(id) !== entry || engine !== entry.engine) continue; // let go, or it moved on and is looked at again
      const was = entry.text;
      entry.text = text;
      if (was !== undefined && was !== text) emit(id);
    }
  }
  function look(): Promise<void> {
    again = true;
    return (looking ??= (async () => {
      while (again && !stopped) {
        again = false;
        await lookOnce().catch((error: unknown) => log(`[fates] the listings were not looked at: ${error instanceof Error ? error.message : String(error)}`));
      }
      looking = null;
    })());
  }

  async function sync(): Promise<void> {
    const at = followed.size > 0 && watcher === null && !stopped ? await home() : null;
    if (at !== null && followed.size > 0 && watcher === null && !stopped) watcher = watch(join(at, 'fates'), () => void look());
    if (followed.size === 0) {
      watcher?.close();
      watcher = null;
    }
  }

  function letGo(id: string, client: ClientRef): void {
    const entry = followed.get(id);
    entry?.clients.get(client)?.();
    if (entry?.clients.delete(client) !== true || entry.clients.size > 0) return;
    followed.delete(id);
    void sync();
  }

  return {
    async read(id) {
      const engine = await engineOf(id);
      const text = await textOf(engine);
      return engine === null ? NO_FATES : { session: engine, messages: (text !== '' && parseFates(text, engine)) || [] };
    },
    async follow(id, client, on) {
      if (!on) return letGo(id, client);
      if (stopped) return;
      const entry = followed.get(id) ?? { clients: new Map() };
      if (!entry.clients.has(client)) {
        let gone = false;
        const off = client.onGone(() => ((gone = true), letGo(id, client))); // at once for one already gone, which then holds nothing
        if (gone) return;
        entry.clients.set(client, off);
        followed.set(id, entry);
      }
      await sync();
      await look();
    },
    moved(id, engine) {
      const entry = followed.get(id);
      if (entry === undefined || entry.engine === engine) return;
      entry.engine = engine;
      void look();
    },
    stop() {
      stopped = true;
      followed.clear();
      watcher?.close();
      watcher = null;
    },
  };
}
