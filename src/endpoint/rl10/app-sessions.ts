// What sminos can count on while no process is there, including while this
// machine reboots. NOT an authority for joining, opening or authorizing a
// session. Only the app's current binding, confirmed by an actual lane B
// member, enters this file. In particular the index's old discovered
// transcripts do not acquire membership on upgrade. No policy is copied.
import { join } from 'node:path';
import * as z from 'zod';
import { readPrivateText, writeAtomic } from '../state/files';

const FILE = 'app-sessions.json';
const row = z.strictObject({ app: z.string().min(1), project: z.string().min(1), reason: z.enum(['stop', 'fault', 'ended']) });
const file = z.strictObject({ version: z.literal(1), sessions: z.record(z.string().min(1), row) });
type Session = z.infer<typeof row>;

export class AppSessions {
  readonly #rows = new Map<string, Session>(); // engine → app
  readonly #engines = new Map<string, string>(); // app → engine
  // An exit can beat the first member/record join. It describes this
  // binding, never authority to create one.
  readonly #last = new Map<string, { engine: string; reason: Session['reason'] }>();
  #loaded = false;
  #dirty = false;

  constructor(private readonly dir: (() => string | null) | undefined, private readonly log: (line: string) => void) {}

  // The file survives an endpoint restart. A write that fails waits for
  // the next observation. Neither a read nor a write blocks the RL10 join.
  #change(update: () => void): void {
    const dir = this.dir?.();
    if (!dir) return;
    try {
      if (!this.#loaded) {
        const raw = readPrivateText(join(dir, FILE));
        if (raw) {
          const saved = file.safeParse(JSON.parse(raw));
          if (saved.success) for (const [engine, session] of Object.entries(saved.data.sessions)) {
            this.#rows.set(engine, session);
            this.#engines.set(session.app, engine);
          }
        }
        this.#loaded = true;
      }
      update();
      if (this.#dirty) {
        writeAtomic(dir, FILE, JSON.stringify({ version: 1, sessions: Object.fromEntries(this.#rows) }));
        this.#dirty = false;
      }
    } catch (error) {
      this.log('endpoint: could not keep the app sessions for sminos: ' + String(error));
    }
  }

  #drop(engine: string | undefined): void {
    if (!engine) return;
    const old = this.#rows.get(engine);
    if (!old) return;
    this.#rows.delete(engine);
    this.#engines.delete(old.app);
    this.#dirty = true;
  }

  terminal(engine: string): void {
    this.#change(() => {
      const row = this.#rows.get(engine);
      if (row && this.#last.get(row.app)?.engine === engine) this.#last.delete(row.app);
      this.#drop(engine);
    });
  }

  // A binding the index has not confirmed with a member can withdraw its
  // predecessor, never register itself.
  record(app: string, engine?: string, project?: string): void {
    this.#change(() => {
      const seen = this.#last.get(app);
      if (!engine || (seen && seen.engine !== engine)) this.#last.delete(app);
      const before = this.#engines.get(app);
      if (before !== engine) this.#drop(before);
      if (!engine || !project) return;
      const old = this.#rows.get(engine);
      if (old?.app === app && old.project === project) return;
      this.#drop(engine);
      this.#rows.set(engine, { app, project, reason: seen?.engine === engine ? seen.reason : 'ended' });
      this.#engines.set(app, engine);
      this.#dirty = true;
    });
  }

  // Only pairs present before the cold index read began are judged by it.
  snapshot(): ReadonlyMap<string, Session> {
    this.#change(() => {});
    return new Map(this.#rows);
  }

  prune(before: ReadonlyMap<string, Session>, current: Map<string, string>): void {
    this.#change(() => {
      for (const [engine, session] of before) {
        if (this.#rows.get(engine) === session && current.get(session.app) !== engine) this.#drop(engine);
      }
    });
  }

  status(app: string, engine: string, exit: unknown): void {
    this.#change(() => {
      const reason = exit === 'stop' ? 'stop' : exit === 'crash' ? 'fault' : 'ended';
      if (reason === 'ended') this.#last.delete(app);
      else this.#last.set(app, { engine, reason });
      const old = this.#rows.get(engine);
      if (old?.app !== app) return;
      if (reason !== old.reason) {
        this.#rows.set(engine, { ...old, reason });
        this.#dirty = true;
      }
    });
  }
}
