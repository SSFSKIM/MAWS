// Where the conversation of a session this host runs stands (RW6, contract X4): what its status says as `conversation`,
// kept beside the session's state so it outlives this process (`@shared/sessions/point`, which reads the transcript).
//
// The mark is stated only at rest: no turn, nothing queued, steered, held or submitted (`EngineSession.noteConversation`). A person
// who chooses to wait while a turn runs hasn't seen how it ends, so nothing needs a mark meanwhile. The file is marked
// `open` before the status that shows the session at work goes out, and closed once the transcript holds everything this
// process saw of the turn. So a launch that finds it open, and is no adoption of the launch that opened it, cannot show
// that nothing was lost, and gives the conversation a new name. A file that can't be written is emptied, which reads as
// neither: the launch after this one gives a new name too.
//
// Another process may add to the transcript while this one rests (a terminal that resumed the session): the file is
// watched for as long as a mark is said of it, and read every few seconds where it can't be.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { dirname } from 'node:path';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { advancePoint, beginPoint, PointFileSchema, pointOf, stillAtEnd, UNSAID, type ConversationPoint, type PointFile, type PointRead } from '@shared/sessions/point';

/** The engine writes its transcript a moment after its frames; how long each read waits for what was seen of the turn. */
const READS_MS = [250, 500, 1000, 2000, 4000, 8000] as const;
/** Read again this long after the point was said, for what the engine adds of itself; and on, where nothing watches the file. */
const LATE_MS = 5000;

export type ConversationKeeperOptions = {
  /** Where the point is kept (`pointFileName`). */
  file: string;
  launchId: string;
  /** This process goes on with the launch the file may be open under. */
  adopted: boolean;
  /** The launch resumed a conversation, so its transcript is there to be read. */
  resumed: boolean;
  transcript(session: string): string;
  /** What is said has changed. */
  changed(): void;
  log(message: string): void;
};

export class ConversationKeeper {
  private kept: PointFile | null = null;
  private rest = false;
  private row: string | null = null; // the last message seen on the stream, until the transcript holds it
  private searchBefore = 0; // an inherited journal row may already be in the transcript before the kept point
  private said: ConversationPoint = UNSAID;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private reading: Promise<void> = Promise.resolve();
  private asked = 0; // moves with what makes a read under way answer for a moment that has passed
  private ended = false;
  private leaving: 'stopped' | 'fault' | undefined; // the last read is still of the turn that ended
  private watcher: { path: string; on: FSWatcher } | null = null;
  private unkept = false; // the file couldn't be written, nor emptied

  constructor(private readonly opts: ConversationKeeperOptions) {}

  get point(): ConversationPoint {
    return this.said;
  }

  /** Read on now rather than depend on the file watch. The caller checks the end again at the write. */
  async catchUp(): Promise<void> {
    if (this.ended || !this.rest) return;
    await this.reading;
    if (this.ended || !this.rest) return;
    this.cancel();
    this.reading = this.take(this.asked, 0);
    await this.reading;
  }

  stands(point: ConversationPoint): boolean {
    const read = this.kept?.read;
    return read !== undefined && this.rest && !this.ended && !this.kept?.open && this.said.mark !== null
      && this.said.mark === point.mark && this.said.name === point.name && stillAtEnd(this.opts.transcript(read.session), read);
  }

  /** A message of the conversation went by on the stream. */
  message(uuid: string): void {
    this.row = uuid;
    this.searchBefore = 0;
    if (!this.rest || this.ended) return;
    this.asked += 1; // with nothing running: read before anything more is said
    this.opened();
    this.say({ name: this.said.name, mark: null });
    this.read(0);
  }

  /** The process goes on under another host, which keeps the file from now on. */
  leave(): void {
    this.ended = true;
    this.asked += 1;
    this.cancel();
    this.unwatch();
  }

  /** The conversation went back to an earlier message: another branch. */
  rewound(): void {
    if (this.kept === null || this.ended) return;
    this.keep({ ...this.kept, open: true, read: { ...this.kept.read, name: fresh(), cut: true } });
    this.row = null; // the transcript has it on the branch left behind, or never will
    this.asked += 1;
    this.say(UNSAID);
    if (this.rest) this.read(0);
  }

  /** The session as it is now, from its first moment ready on. */
  note(session: string | null, rest: boolean): void {
    if (session === null || this.ended) return;
    if (this.kept?.read.session !== session) this.begin(session);
    if (rest) {
      if (this.rest) return;
      this.rest = true;
      this.read(0);
      return;
    }
    this.rest = false;
    this.asked += 1;
    this.cancel();
    this.unwatch();
    this.opened();
    this.say({ name: this.said.name, mark: null });
  }

  // Stop is a cut without a new branch. Even a host frozen for handover may take a session back to stop it.
  stopped(left: 'stopped' | 'fault'): void {
    // Before a resume is ready, no status has asked for the file yet.
    if (this.kept === null && left === 'stopped' && this.opts.resumed) {
      const file = this.load();
      if (file !== 'unread') this.kept = file;
    }
    if (!this.kept || (left === 'fault' && !this.rest)) return;
    this.leaving = left;
    this.asked += 1;
    this.keep({ ...this.kept, left, read: { ...this.kept.read, cut: true } });
    this.say({ name: this.said.name, mark: null });
  }

  /** The process ended: a conversation it left at rest is read a last time, one it left at work stays open. */
  async end(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.cancel();
    this.unwatch();
    if (this.kept === null || (!this.rest && !this.leaving)) return this.say(UNSAID);
    await this.reading;
    this.asked += 1;
    if (this.leaving) {
      // The process can flush rows as it exits. Cut after those too, without closing an unproven turn.
      const kept = this.kept;
      const got = await advancePoint(this.opts.transcript(kept.read.session), kept.read);
      this.keep({ ...kept, left: this.leaving, read: { ...(got?.read ?? kept.read), cut: true } });
      return;
    }
    await this.take(this.asked, READS_MS.length);
  }

  // An empty wake changes nothing: keep a closed proof until something enters.
  private begin(session: string): void {
    const found = this.kept ?? this.load();
    const kept = found === 'unread' ? null : found;
    const same = kept !== null && kept.read.session === session;
    // nothing kept, and nothing that says something was: the name anyone who reads the transcript gives it
    const proven = found === null || (same && (!kept.open || (this.opts.adopted && kept.launch === this.opts.launchId)));
    const read: PointRead = same ? kept.read : beginPoint(session);
    this.rest = false;
    this.unwatch();
    // an adopted launch: the last message its journal holds is to be seen in the transcript, written while no host ran or not
    if (this.kept !== null || !this.opts.adopted || !same || this.row === kept.read.last) this.row = null;
    this.searchBefore = this.row === null ? 0 : read.offset;
    this.asked += 1;
    if (same && !kept.open && this.row === null) this.kept = { ...kept, launch: this.opts.launchId };
    else this.keep({ version: 1, launch: this.opts.launchId, open: true, began: found === null ? this.opts.resumed : !same || kept.began, read: proven ? read : { ...read, name: fresh() } });
    this.say(UNSAID);
  }

  /** Something entered the conversation, or may: the file says so before anything else does. */
  private opened(): void {
    const kept = this.kept!;
    if (!kept.open || !kept.began) this.keep({ ...kept, open: true, began: true, left: this.leaving });
  }

  private load(): PointFile | 'unread' | null {
    try {
      return PointFileSchema.parse(JSON.parse(readFileSync(this.opts.file, 'utf8')));
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unread';
    }
  }

  private read(attempt: number): void {
    this.cancel();
    const asked = this.asked;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.reading = this.take(asked, attempt);
      },
      READS_MS[attempt] ?? LATE_MS,
    );
    (this.timer as { unref?: () => void }).unref?.();
  }

  private async take(asked: number, attempt: number): Promise<void> {
    const kept = this.kept!;
    const row = this.row;
    const path = this.opts.transcript(kept.read.session);
    const got = await advancePoint(path, kept.read, row, this.searchBefore);
    if (asked !== this.asked || this.kept !== kept) return;
    if (got === null) {
      // A rename may have taken the watcher too. Keep trying on the clock until the transcript returns.
      this.unwatch();
      if (!this.ended) this.read(attempt + 1);
      return this.say(UNSAID);
    }
    this.searchBefore = got.searchBefore;
    if ((row !== null && !got.saw) || (got.read.file === '' && kept.began)) {
      // An incomplete look back is not evidence that the journal row is missing.
      if (!this.ended && (attempt + 1 < READS_MS.length || this.searchBefore > 0)) this.read(attempt + 1);
      return;
    }
    this.row = null;
    if (this.leaving) got.read = { ...got.read, cut: true };
    const left = this.leaving ?? ((kept.open && !kept.left) || got.read.last !== kept.read.last ? 'rest' : kept.left);
    if (kept.open || got.read.name !== kept.read.name || left !== kept.left) this.keep({ ...kept, open: false, left, read: got.read });
    else this.kept = { ...kept, read: got.read }; // a reader of the closed file comes to the same, but for a file that was another meanwhile
    this.say(pointOf(got.read, true));
    if (this.ended) return;
    // Check once after arming a new watcher, including after a long absence: the file can change before watch starts.
    if (attempt < READS_MS.length || this.watcher === null) this.read(READS_MS.length);
    if (got.read.file !== '') this.watch(path);
  }

  private watch(path: string): void {
    if (this.watcher?.path === path) return;
    this.unwatch();
    try {
      const on = watch(path, { persistent: false }, (event) => {
        if (this.watcher?.on !== on) return;
        if (event === 'rename') this.unwatch(); // another file may stand there now
        this.read(0);
      });
      on.on('error', () => {
        if (this.watcher?.on !== on) return;
        this.unwatch();
        this.read(0);
      });
      this.watcher = { path, on };
    } catch {
      // read on the clock instead
    }
  }

  private unwatch(): void {
    const held = this.watcher;
    this.watcher = null;
    held?.on.close();
  }

  private keep(file: PointFile): void {
    this.kept = file;
    this.unkept = false;
    try {
      mkdirSync(dirname(this.opts.file), { recursive: true });
      atomicWriteFileSync(this.opts.file, `${JSON.stringify(file)}\n`);
    } catch (error) {
      this.opts.log(`where the conversation stands was not kept: ${error instanceof Error ? error.message : String(error)}`);
      try {
        writeFileSync(this.opts.file, '');
      } catch {
        this.unkept = true;
      }
    }
  }

  private say(next: ConversationPoint): void {
    const point = this.unkept ? UNSAID : next;
    if (point.name === this.said.name && point.mark === this.said.mark) return;
    this.said = point;
    this.opts.changed();
  }

  private cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

const fresh = (): string => randomBytes(24).toString('base64url');
