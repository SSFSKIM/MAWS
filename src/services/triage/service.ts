// The spine's triage (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md): the person's acts, from this
// machine's windows and from its terminals, written through the index (./store.ts) and told to every window as
// `triage.changed`; and what the rest of the machine asks of them, whether a session's age may archive it.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { isAddress } from '@shared/machine/address';
import type { ServicesBus } from '@shared/spine/bus';
import { coversOf, owesReminder, placeInputOf, placeOf, type PlaceInput } from '@shared/triage/place';
import { COVERS_NOTHING, type Covers } from '@shared/triage/state';
import type { TriageEntry } from '@shared/ipc/schema/triage';
import type { Index } from '../index/index';
import { goneFolders } from './folders';
import { Handovers, type Handover } from './handover';

export interface TriageDeps {
  index: Pick<Index, 'triage' | 'sessions' | 'projects'>;
  attention(id: AppSessionId): readonly AttentionItem[]; // the session's items, of any state
  register: ServicesBus['register'];
  emit: ServicesBus['emit'];
  directory: Promise<string>; // the hand-over folder
  ready(): boolean;
  onReady(listener: () => void): () => void;
  now?: () => number;
  log?: (line: string) => void;
}

export interface TriageService {
  /** Whether the person snoozed the session and has not seen it come back: its age archives it neither by itself nor by command. */
  keeps(id: AppSessionId): boolean;
  stop(): Promise<void>;
}

const NOTHING_KNOWN = { waits: [], addressedAt: null, errorAt: null };
const covered = (time: string | null, at: number): string | null => (time !== null && Date.parse(time) <= at ? time : null);
const same = (a: Covers, b: Covers): boolean =>
  a.addressedAt === b.addressedAt && a.errorAt === b.errorAt && a.waits.length === b.waits.length && a.waits.every((wait) => b.waits.includes(wait));

export function startTriage(deps: TriageDeps): TriageService {
  const { index } = deps;
  const now = deps.now ?? Date.now;
  const store = index.triage;

  // A session of this machine as the placing rule reads it; null for another machine's, or one the index does not hold.
  const inputOf = (session: string): PlaceInput | null => {
    const record = isAddress(session) ? null : index.sessions.get(session as AppSessionId);
    if (record === null) return null;
    return placeInputOf({ record, items: deps.attention(record.appId), running: null, activeAt: null, triage: store.get(session) });
  };
  // Whether the stored act still puts the session where it did. Of a session nobody can read here, that is so while the
  // window that repeats the act saw nothing new.
  const holding = (session: string, covers: Covers) => (entry: TriageEntry): boolean => {
    const input = inputOf(session);
    return input === null ? same(entry.covers, covers) : placeOf({ ...input, archived: false }, now()).place === entry.state;
  };

  const offChange = store.onChange((entry) => void deps.emit('triage.changed', { entry }));
  const time = () => new Date(now()).toISOString();
  deps.register('triage.list', () => ({ entries: store.list() }));
  deps.register('triage.act', ({ session, state, until, covers }) => store.act({ session, state, until: state === 'snoozed' ? until : null, covers }, time(), holding(session, covers)));
  deps.register('triage.undo', ({ session, revision }) => store.undo(session, revision, time()));
  deps.register('triage.folders', async () => ({ gone: await goneFolders(index.projects.list().filter((project) => !project.hidden)) }));
  deps.register('triage.takeHidden', ({ sessions }) => {
    const at = time();
    // Whatever failed before was hidden with the session, though its transcript may not be read yet at an upgrade
    return { taken: store.takeHidden(sessions.map((session) => ({ session, covers: { ...coversOf(inputOf(session) ?? NOTHING_KNOWN), errorAt: at } })), at) };
  });

  // The terminal's act covers what had happened when it was typed. Only a wait known to have opened by then is one.
  const apply = ({ id, sessionId, act, until, at }: Handover) => {
    const record = index.sessions.getByEngineId(sessionId);
    if (record === null) return;
    const input = inputOf(record.appId);
    const covers = input === null ? COVERS_NOTHING : {
      waits: coversOf({ ...input, waits: input.waits.filter((wait) => Date.parse(wait.at) <= at) }).waits,
      addressedAt: covered(input.addressedAt, at),
      errorAt: covered(input.errorAt, at),
    };
    store.hand(id, { session: record.appId, state: act === 'complete' ? 'completed' : 'snoozed', until, covers, at: new Date(at).toISOString() }, holding(record.appId, covers));
  };
  const handovers = new Handovers({
    directory: deps.directory,
    ready: deps.ready,
    known: (sessionId: SessionId) => {
      const record = index.sessions.getByEngineId(sessionId);
      return record !== null && record.engineSessionId === index.sessions.describedSessionOf(record.appId);
    },
    handed: (id) => store.handed(id),
    apply,
    drop: (id) => store.hand(id, null, () => false),
    now, ...(deps.log && { log: deps.log }),
  });
  store.forgetHanded(now());
  handovers.start();
  const offReady = deps.onReady(() => void handovers.read());

  return {
    keeps: (id) => {
      const input = inputOf(id);
      return input !== null && owesReminder(input, now());
    },
    stop: async () => {
      offChange();
      offReady();
      await handovers.stop();
    },
  };
}
