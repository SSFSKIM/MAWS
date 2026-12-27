// Moving a session by hand, and the channels that go with it (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// "Acts"): where it stands is kept first, whatever becomes of the rest, and then one line for each channel is sent through
// sminos's own door, for the exact session the person was shown. Each line has its own key, which stays with it while its
// answer is not known, so asking again never does a thing twice, and its own end. What is said never has one as done that
// is not, and an Undo takes back only what is known to be done and is still the last word on it from here.
import type { AppSessionId } from '@shared/graph/ids';
import type { ChannelOutcome } from '@shared/teams/model';
import { ipc } from '../../ipc/client';
import { toast } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { undoable, type Undo } from '../../triage/acts';
import { titleOf } from '../../triage/copy';
import { placesStore, type GroupKey } from '../../triage/places';
import { keyOf } from '../../triage/store';
import { wouldCircle } from '../../triage/teams';
import { applyStand, kinOf, storedStand, useFleet } from '../store';
import { ACTS, type Op, type Said } from './copy';
import { changesOf } from './lines';

/** Where a session is to stand: in the team of `lead`, or on its own, in the block. */
export interface Where { lead: AppSessionId | null; block: GroupKey; name: string } // `name`: the block's

interface Line extends Said { channel: string; key: string }

/** The engine session a row is drawn with now: the only one its lines are for. */
export const shownSession = (id: AppSessionId): string | null => useSessions.getState().records.get(id)?.engineSessionId ?? null;

/** Why the session's channels cannot be changed from here; null where they can. */
export function channelRefusal(id: AppSessionId): string | null {
  const joins = useFleet.getState().sessions.get(id)?.joins;
  if (joins === undefined) return ACTS.unproved;
  return joins !== 'yes' ? ACTS.stays[joins] : shownSession(id) === null ? ACTS.unproved : null;
}

const channelsOf = (id: AppSessionId): readonly string[] => useFleet.getState().sessions.get(id)?.channels ?? [];
const nameOf = (channel: string): string | null => useFleet.getState().channels.get(channel) ?? null;

// ---- one line ---------------------------------------------------------------------------------------------------------

const changeOf = (id: AppSessionId, channel: string): string => `${id}\n${channel}`;
interface Pressed { op: Op; key: string; session: string; open: boolean } // `open`: no certain answer came yet
const last = new Map<string, Pressed>(); // of each session and channel, the last line sent from this window

/** The line for a press: the one before it again where that asked the same and no certain answer came. */
function lineFor(id: AppSessionId, session: string, op: Op, channel: string): Line {
  const was = last.get(changeOf(id, channel));
  const key = was?.open === true && was.op === op && was.session === session ? was.key : crypto.randomUUID();
  last.set(changeOf(id, channel), { op, key, session, open: true });
  return { op, channel, name: nameOf(channel), key, is: 'sending', words: '' };
}

// The listing says so within a minute or so; until then this window goes by what the door said
function drawDone(id: AppSessionId, { op, channel }: Line): void {
  const { sessions } = useFleet.getState();
  const session = sessions.get(id);
  if (session === undefined || session.channels.includes(channel) === (op === 'join')) return;
  const channels = op === 'join' ? [...session.channels, channel] : session.channels.filter((each) => each !== channel);
  useFleet.setState({ sessions: new Map(sessions).set(id, { ...session, channels }) });
}

function settle(id: AppSessionId, line: Line, { is, words }: ChannelOutcome): void {
  Object.assign(line, { is, words });
  const pressed = last.get(changeOf(id, line.channel));
  const current = pressed?.key === line.key;
  if (current) pressed.open = is === 'unknown' || is === 'passed';
  if (is === 'done' && current) drawDone(id, line);
}

async function send(id: AppSessionId, session: string, line: Line): Promise<void> {
  const { op, channel, key } = line;
  const answer = await ipc.invoke('fleet.channel', { appSessionId: id, session, line: { op, channel, key } }).catch(() => null);
  settle(id, line, answer === null ? { is: 'unknown', words: ACTS.noAnswer } : answer.ok ? answer.value : { is: 'unknown', words: answer.error.message });
}

const ASK_AFTER_S = [5, 15, 30, 60, ...Array.from({ length: 10 }, (_, n) => 60 * (n + 2))];
/** Asks what became of a line sminos passed on, until it says or the time is over, and says the end. */
function follow(id: AppSessionId, title: string, line: Line): void {
  const began = Date.now();
  const ask = (n: number) => {
    const at = ASK_AFTER_S[n];
    if (at === undefined) return end();
    setTimeout(() => {
      const { op, channel, key } = line;
      void ipc.invoke('fleet.fate', { appSessionId: id, line: { op, channel, key } }).catch(() => null).then((answer) => {
        if (answer?.ok !== true || (answer.value.is !== 'done' && answer.value.is !== 'refused')) return ask(n + 1);
        settle(id, line, answer.value);
        end();
      });
    }, Math.max(0, began + at * 1_000 - Date.now()));
  };
  const end = () => void toast({ id: `fleet-line-${line.key}`, level: line.is === 'done' ? 'info' : 'warning', text: ACTS.ended(title, line), actions: [], dismissible: true });
  ask(0);
}

// ---- a press ----------------------------------------------------------------------------------------------------------

interface Press { id: AppSessionId; title: string; place: string | null; session: string | null; lines: Line[]; why: string | null; undo: { label: string; run(): void } | null }
const TOAST = 'fleet-move';
const SENDING_MS = 30_000; // on screen while an answer is awaited
let told: Press | null = null; // whose the toast is

function tell(press: Press, toastId = TOAST): void {
  if (toastId === TOAST) told = press;
  const { id, title, place, lines, why, undo } = press;
  const unsure = lines.filter(({ is }) => is === 'unknown');
  const again = unsure.length === 0 || press.session === null ? [] : [{
    label: ACTS.again,
    run: () => {
      for (const line of unsure) line.is = 'sending'; // the same line under the same key
      tell(press);
      void inTurn(id, () => sendAll(press, unsure));
    },
  }];
  toast({
    id: toastId, level: lines.some(({ is }) => is === 'refused' || is === 'unknown') ? 'warning' : 'info', text: ACTS.told(title, place, lines, why),
    actions: [...again, ...(undo === null ? [] : [undo])], dismissible: true, ...(lines.some(({ is }) => is === 'sending') && { durationMs: SENDING_MS }),
  });
}
/** Says how it ended: in its own toast, and where a later press has taken that, in another only what did not go as asked. */
function tellEnd(press: Press): void {
  if (told === press) tell(press);
  else if (press.lines.some(({ is }) => is !== 'done')) tell(press, `${TOAST}-${press.lines[0]!.key}`);
}

// One session's lines go one after another, so each press reads its channels as the one before it left them
const turns = new Map<AppSessionId, Promise<void>>();
function inTurn(id: AppSessionId, run: () => Promise<void>): Promise<void> {
  const turn = (turns.get(id) ?? Promise.resolve()).then(run);
  turns.set(id, turn);
  void turn.finally(() => turns.get(id) === turn && turns.delete(id));
  return turn;
}
async function sendAll(press: Press, lines: readonly Line[]): Promise<void> {
  for (const line of lines) {
    await send(press.id, press.session!, line);
    if (line.is === 'passed') follow(press.id, press.title, line);
  }
  if (lines.length > 0) tellEnd(press);
}

/** Sends the opposite of each line known to be done and still the last from here. The names of those it could not. */
async function takeBack({ id, title, session, lines }: Press, place: string | null): Promise<void> {
  await turns.get(id);
  const standing = lines.filter((line) => line.is === 'done' && last.get(changeOf(id, line.channel))?.key === line.key);
  const doubtful = lines.filter((line) => line.is === 'passed' || line.is === 'unknown').map(({ name }) => name);
  const back: Press = { id, title, place, session, lines: [], why: doubtful.length === 0 ? null : ACTS.notTakenBack(doubtful), undo: null };
  await inTurn(id, async () => {
    back.lines = session === null ? [] : standing.map(({ op, channel }) => lineFor(id, session, op === 'join' ? 'leave' : 'join', channel));
    tell(back);
    await sendAll(back, back.lines);
  });
}

/**
 * Puts the session there, and joins and leaves what the table says. `session`: the engine session it was drawn with when
 * it was picked up; one that went on in another since gets no line, which main refuses.
 */
export async function moveTo(id: AppSessionId, where: Where, session: string | null = shownSession(id)): Promise<boolean> {
  const listing = placesStore.getState().of.get(id);
  if (listing === undefined || id === where.lead || (listing.lead === where.lead && listing.group === where.block)) return false;
  const title = titleOf(id);
  const fleet = useFleet.getState();
  if (where.lead !== null && wouldCircle(id, where.lead, kinOf(fleet))) {
    toast({ id: TOAST, level: 'warning', text: ACTS.circle(title, titleOf(where.lead)), actions: [], dismissible: true });
    return false;
  }
  const from = listing.lead === null ? null : channelsOf(listing.lead);
  const to = where.lead === null ? null : channelsOf(where.lead);
  const before = fleet.stands.get(id);
  const key = keyOf(id, ipc.localMachine);
  const kept = await ipc.invoke('fleet.stand', { session: key, stand: storedStand(where) });
  if (!kept.ok) {
    toast({ level: 'danger', text: `${ACTS.notKept} ${kept.error.message}`, actions: [], dismissible: true });
    return false;
  }
  const { entry, changed } = kept.value;
  if (entry !== null) applyStand(entry);
  const press: Press = { id, title, session, place: where.lead === null ? ACTS.onItsOwn(where.name) : ACTS.inTeam(titleOf(where.lead)), lines: [], why: null, undo: null };
  if (changed && entry !== null) {
    const undo: Undo = {
      title,
      back: async () => {
        const undone = await ipc.invoke('fleet.stand', { session: key, stand: before === undefined || before.block === null ? null : storedStand(before), from: entry.revision });
        if (!undone.ok) {
          toast({ level: 'danger', text: undone.error.message, actions: [], dismissible: true });
          return true; // said already
        }
        if (undone.value.entry !== null) applyStand(undone.value.entry);
        if (!undone.value.changed) return false;
        Object.assign(press, { place: ACTS.isBack, undo: null }); // for what of it is still on its way
        void takeBack(press, ACTS.isBack);
        return true;
      },
    };
    press.undo = undoable(undo);
  }
  await inTurn(id, async () => {
    const { join, leave } = changesOf(channelsOf(id), from, to);
    const refusal = join.length + leave.length === 0 ? null : (channelRefusal(id) ?? (session === null ? ACTS.unproved : null));
    if (refusal !== null) press.why = refusal;
    else if (session !== null) press.lines = [...join.map((channel) => lineFor(id, session, 'join', channel)), ...leave.map((channel) => lineFor(id, session, 'leave', channel))];
    tell(press);
    await sendAll(press, press.lines);
  });
  return true;
}

/** Joins the channel, or leaves it, as the menu's list has it. */
export async function setChannel(id: AppSessionId, channel: string, op: Op, session: string | null = shownSession(id)): Promise<void> {
  const title = titleOf(id);
  const why = channelRefusal(id) ?? (session === null ? ACTS.unproved : null);
  const press: Press = { id, title, session, place: null, lines: [], why, undo: null };
  if (why !== null || session === null) return tell(press);
  await inTurn(id, async () => {
    press.lines = [lineFor(id, session, op, channel)];
    tell(press);
    await sendAll(press, press.lines);
    if (press.lines[0]!.is !== 'done') return;
    press.undo = undoable({ title, back: () => (void takeBack(press, null), Promise.resolve(true)) });
    if (told === press) tell(press);
  });
}

/** Tests only. */
export function resetMoves(): void {
  last.clear();
  turns.clear();
  told = null;
}
