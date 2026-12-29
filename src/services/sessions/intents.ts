// The setup intents and the resume bootstrap notes (C10 execution document, Terms "Setup intent", Interfaces "Session
// service" and "Trust bootstrap"): main-owned files under `userData`, one per id, as C5's `layout.json` is main's.
//
// An intent lives at `<userData>/sessions/intents/<appSessionId>.json` from `session.create` until the session is
// identity-bound (or discarded); it is written before any effect of a start and after every phase, so a crash leaves
// `progress` truthful for the start-time reconciliation. A resume's trust bootstrap has no intent to record its id in,
// so it keeps a transient note at `<userData>/sessions/bootstraps/<bootstrapId>.json` until the bootstrap is forgotten.
// Every write is temp-then-rename in the same directory, so a reader sees a whole file or none.
//
// RW9 F1: where a chat is to run on another machine (`elsewhere`) is kept beside it, in
// `intents/elsewhere/<appSessionId>.json`. The intent is parsed strictly, so an earlier build would leave out a chat whose
// file held the field, with its draft; this way it reads the chat as one on this machine. It is kept with the `location`
// it was chosen beside, and counts only while that is the intent's: an earlier build may have moved the chat meanwhile.
// One that is there and can't be read (a later build's, a damaged one) leaves the chat in no place, for the person to
// choose again: read as one on this machine it would start in a folder here that nobody chose for it.
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod';
import type { AppSessionId } from '@shared/graph/ids';
import { ElsewhereSchema } from '@shared/machine/folder-binding';
import { LocationSchema, SetupIntentSchema, type SetupIntent } from '@shared/sessions/intent';
import { fileOf, readAll, writeWhole } from './json-files';

export interface IntentStore {
  get(appSessionId: AppSessionId): SetupIntent | null;
  list(): SetupIntent[];
  put(intent: SetupIntent): Promise<void>;
  remove(appSessionId: AppSessionId): Promise<void>;
}

const KeptElsewhereSchema = z.object({ elsewhere: ElsewhereSchema, location: LocationSchema.nullable() });

export class FileIntentStore implements IntentStore {
  private readonly intents = new Map<AppSessionId, SetupIntent>();

  private readonly elsewhere: string;

  constructor(
    readonly dir: string,
    private readonly warn: (message: string) => void = (message) => console.warn(`[sessions intents] ${message}`),
  ) {
    this.elsewhere = join(dir, 'elsewhere');
  }

  // Loads every intent on disk (at the service's start). A file whose content is not an intent, or is filed under
  // another id than it names, is skipped and kept.
  async load(): Promise<void> {
    this.intents.clear();
    const elsewhere = new Map((await readAll(this.elsewhere, this.warn)).map(({ id, value }) => [id, KeptElsewhereSchema.safeParse(value).data]));
    for (const { id, value } of await readAll(this.dir, this.warn)) {
      const parsed = SetupIntentSchema.safeParse(value);
      if (!parsed.success) {
        this.warn(`${fileOf(this.dir, id)} is not a setup intent (${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}); skipped`);
        continue;
      }
      if (parsed.data.appSessionId !== id) {
        this.warn(`${fileOf(this.dir, id)} names ${parsed.data.appSessionId}; skipped`);
        continue;
      }
      const kept = elsewhere.get(id);
      if (kept === undefined && existsSync(fileOf(this.elsewhere, id))) {
        this.warn(`${fileOf(this.elsewhere, id)} says on which machine the chat is to run and could not be read; it is in no place now`);
        this.intents.set(parsed.data.appSessionId, { ...parsed.data, location: null, projectId: null });
        continue;
      }
      const stands = kept !== undefined && JSON.stringify(kept.location) === JSON.stringify(parsed.data.location);
      this.intents.set(parsed.data.appSessionId, stands ? { ...parsed.data, elsewhere: kept.elsewhere } : parsed.data);
    }
  }

  get(appSessionId: AppSessionId): SetupIntent | null {
    return this.intents.get(appSessionId) ?? null;
  }

  list(): SetupIntent[] {
    return [...this.intents.values()];
  }

  // Written to disk first; the memory copy follows only a successful write, so what `get` answers is what survives.
  async put(intent: SetupIntent): Promise<void> {
    const checked = SetupIntentSchema.parse(intent);
    const { elsewhere, ...own } = checked;
    // before the intent: one that comes back to this machine is never read as elsewhere again
    if (elsewhere !== undefined) await writeWhole(this.elsewhere, checked.appSessionId, { elsewhere, location: checked.location });
    else await rm(fileOf(this.elsewhere, checked.appSessionId), { force: true });
    await writeWhole(this.dir, checked.appSessionId, own);
    this.intents.set(checked.appSessionId, checked);
  }

  async remove(appSessionId: AppSessionId): Promise<void> {
    await rm(fileOf(this.dir, appSessionId), { force: true }); // first: stopped between the two, no chat is left without where it was to run
    await rm(fileOf(this.elsewhere, appSessionId), { force: true });
    this.intents.delete(appSessionId);
  }
}

// A resume's bootstrap in flight or not yet forgotten: its id, the session it trusted for, and when it began.
export interface BootstrapNote {
  bootstrapId: AppSessionId;
  appSessionId: AppSessionId;
  at: string;
}

export class BootstrapNotes {
  constructor(
    readonly dir: string,
    private readonly warn: (message: string) => void = (message) => console.warn(`[sessions bootstraps] ${message}`),
  ) {}

  put(note: BootstrapNote): Promise<void> {
    return writeWhole(this.dir, note.bootstrapId, note);
  }

  async remove(bootstrapId: AppSessionId): Promise<void> {
    await rm(fileOf(this.dir, bootstrapId), { force: true });
  }

  async list(): Promise<BootstrapNote[]> {
    const notes: BootstrapNote[] = [];
    for (const { id, value } of await readAll(this.dir, this.warn)) {
      const note = value as Partial<BootstrapNote> | null;
      // the file name is the bootstrap id whatever the content says: it is what must be forgotten
      notes.push({ bootstrapId: id as AppSessionId, appSessionId: (note?.appSessionId ?? id) as AppSessionId, at: typeof note?.at === 'string' ? note.at : '' });
    }
    return notes;
  }
}
