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
import { canStandIn, placesStore, selectFiling, type GroupKey } from '../../triage/places';
import { keyOf, useTriage } from '../../triage/store';
import { wouldCircle } from '../../triage/teams';
import { applyStand, kinOf, storedStand, useFleet } from '../store';
import { ACTS, type Op, type Said } from './copy';
import { changesOf } from './lines';

/** Where a session is to stand: in the team of `lead`, or on its own, in the block. */
export interface Where { lead: AppSessionId | null; block: GroupKey; name: string } // `name`: the block's

interface Line extends Said { channel: string; key: string } // `already`: it stood so before, and is not this press's to take back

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
interface Pressed { op: Op; key: string; session: string; open: boolean; before: Pressed | undefined; line: Line } // `open`: no certain answer came yet; `before`: what holds again where this one changed nothing
const last = new Map<string, Pressed>(); // of each session and channel, the last line sent from this window that changed it, or may have

/** The line for a press: the one before it again where that asked the same and no certain answer came, and the very one where sminos has it still. */
function lineFor(id: AppSessionId, session: string, op: Op, channel: string): Line {
  const was = last.get(changeOf(id, channel));
  const again = was?.open === true && was.op === op && was.session === session;
  if (again && was.line.is === 'passed') return was.line; // asked after already, by the press it is of
  const line: Line = { op, channel, name: nameOf(channel), key: again ? was.key : crypto.randomUUID(), is: 'sending', words: '' };
  if (again) was.line = line;
  else last.set(changeOf(id, channel), { op, key: line.key, session, open: true, before: was && { ...was, before: undefined }, line });
  return line;
}

// The listing says so within a minute or so; until then this window goes by what the door said
function drawDone(id: AppSessionId, { op, channel }: Line): void {
  const { sessions } = useFleet.getState();
  const session = sessions.get(id);
  if (session === undefined || session.channels.includes(channel) === (op === 'join')) return;
  const channels = op === 'join' ? [...session.channels, channel] : session.channels.filter((each) => each !== channel);
  useFleet.setState({ sessions: new Map(sessions).set(id, { ...session, channels }) });
}

function settle(id: AppSessionId, line: Line, { is, words, already }: ChannelOutcome): void {
  Object.assign(line, { is, words, already });
  const change = changeOf(id, line.channel);
  const pressed = last.get(change);
  if (pressed?.key !== line.key) return;
  pressed.open = is === 'unknown' || is === 'passed';
  if (is === 'done') drawDone(id, line);
  if (is !== 'refused' && already !== true) return;
  if (pressed.before === undefined) last.delete(change);
  else last.set(change, pressed.before);
}

async function send(id: AppSessionId, session: string, line: Line): Promise<Line['is']> {
  const { op, channel, key } = line;
  const answer = await ipc.invoke('fleet.channel', { appSessionId: id, session, line: { op, channel, key } }).catch(() => null);
  settle(id, line, answer === null ? { is: 'unknown', words: ACTS.noAnswer } : answer.ok ? answer.value : { is: 'unknown', words: answer.error.message });
  return line.is;
}

const HOUR_S = 3_600;
const ASK_AFTER_S = [5, 15, 30, 60, ...Array.from({ length: 10 }, (_, n) => 60 * (n + 2)), HOUR_S / 2, ...Array.from({ length: 7 * 24 }, (_, n) => HOUR_S * (n + 1))]; // sminos carries a request for seven days
/** Asks what became of a line sminos passed on, less and less often, until it says or its time is over, and says the end. */
function follow(press: Press, line: Line): void {
  const { id, title } = press;
  const began = Date.now();
  const end = (outcome: ChannelOutcome) => {
    settle(id, line, outcome);
    const pressed = last.get(changeOf(id, line.channel));
    if (pressed?.key === line.key) pressed.open = false; // nothing more comes of its key: a press after this is a new one
    takeable(press);
    const undo = press.place === null && line.is === 'done' && press.undo !== null ? [press.undo] : []; // a move's own says so already
    toast({ id: `fleet-line-${line.key}`, level: line.is === 'done' ? 'info' : 'warning', text: ACTS.ended(title, line), actions: undo, dismissible: true });
  };
  const ask = (n: number) => {
    const at = ASK_AFTER_S[n];
    if (at === undefined) return end({ is: 'unknown', words: '' });
    setTimeout(() => {
      const { op, channel, key } = line;
      void ipc.invoke('fleet.fate', { appSessionId: id, line: { op, channel, key } }).catch(() => null).then((answer) => (answer?.ok === true && answer.value.is !== 'passed' ? end(answer.value) : ask(n + 1)));
    }, Math.max(0, began + at * 1_000 - Date.now()));
  };
  ask(0);
}

// ---- a press ----------------------------------------------------------------------------------------------------------

interface Press { id: AppSessionId; title: string; place: string | null; session: string | null; lines: Line[]; why: string | null; undo: { label: string; run(): void } | null; back?: true } // `back`: it takes another back, and is not taken back itself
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
    if (line.is === 'passed') continue; // of a press before this
    if ((await send(press.id, press.session!, line)) === 'passed') follow(press, line);
  }
  takeable(press);
  if (lines.length > 0) tellEnd(press);
}

/** A change made from the menu can be taken back once it is known to be made, whichever answer said so; a move's Undo is its own. */
function takeable(press: Press): void {
  const { id, title, place, lines, undo, back } = press;
  const mine = (line: Line) => line.is === 'done' && line.already !== true && last.get(changeOf(id, line.channel))?.key === line.key; // and the last word on it still
  if (back === true || place !== null || undo !== null || !lines.some(mine)) return;
  press.undo = undoable({ title, back: () => (void takeBack(press, null), Promise.resolve(true)) });
}

/** Sends the opposite of each line known to be done and still the last from here. The names of those it could not. */
async function takeBack({ id, title, session, lines }: Press, place: string | null): Promise<void> {
  await turns.get(id);
  const pressed = (line: Line) => last.get(changeOf(id, line.channel));
  const standing = lines.filter((line) => line.is === 'done' && line.already !== true && pressed(line)?.key === line.key);
  const doubtful = lines.filter((line) => line.is === 'passed' || line.is === 'unknown' || (line.is === 'done' && pressed(line)?.key !== line.key && pressed(line)?.open === true)).map(({ name }) => name);
  const back: Press = { id, title, place, session, lines: [], why: doubtful.length === 0 ? null : ACTS.notTakenBack(doubtful), undo: null, back: true };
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
  if (where.lead === null && where.block !== listing.group && !canStandIn(selectFiling(useSessions.getState(), useTriage.getState().gone), where.block)) return false; // a removed project's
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
  });
}

/** Tests only. */
export function resetMoves(): void {
  last.clear();
  turns.clear();
  told = null;
}
