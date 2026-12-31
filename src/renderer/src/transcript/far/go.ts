// The one way to a place in a conversation (RW10 P1, P2, P9): a notification, a jump to a call or a scheduled row, a
// search hit and Find all come here with the place, the machine it is on and the tab it is shown in. It is gone to in the
// present where that is known to be this conversation and draws the message on its branch; else it opens as the tab's far
// window; and where it comes to nothing, what became of it is said where the person is, with nothing opened or moved.
import type { HistoryStretch, Place } from '@shared/graph/history-place';
import type { AgentId, AppSessionId, MessageUuid, SessionId, ToolUseId } from '@shared/graph/ids';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { isRemoteLaneA } from '../../lane-a/remote-session';
import { conversationOf } from '../../sessions/runs-where';
import { displayTitle, listedTitle } from '../../sessions/title';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useNotices } from '../../stores/notices';
import { machineName } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { conversationsInView, heldTabs, type Held } from '../../stores/spaces';
import { useTranscriptStore } from '../../stores/transcript';
import { cellId } from '../model/keys';
import { eventsOf } from '../model/said';
import type { TranscriptState } from '../model/reduce';
import type { CellId, TurnId } from '../model/rows';
import { historyHost, type HistoryAsk, type HistoryHeard } from './ask';
import { FAR, noPlaceWords, type NoPlace } from './copy';
import { openPlace } from './open';
import { endFar, leaveFar, openFar, openFarAgent, setFar, useFar } from './store';
import { FarWindow } from './window';

export interface WayTo {
  /** Without its conversation: from before places named one. It is then looked for in the one the tab's session is in, and no other. */
  place: Omit<Place, 'conversation'> & { conversation?: SessionId };
  /** Its conversation is where the message is supposed to be, not where it was written down to be: not found there, it is `not-here`. */
  supposed?: boolean;
  machine: string;
  tab: AppSessionId;
  /** Where in the message, as the caller knows the rows. */
  cell?: CellId;
  turnId?: TurnId;
  view?: 'report'; // the view it is shown in; else the one the tab is in
}
/** Where it ended: in the present, in the far window, with words, or called off (by the person, or for the next place). */
export type Arrival = 'present' | 'window' | 'said' | 'stopped';

const READING_MS = 500;
const PRESENT_READ_MS = 1_500; // how long a present still being read may take to turn out to have the message
const PRESENT_THERE_MS = 10_000; // and to be there at all, where it is what has to be walked back
const going = new Map<string, { stop: () => void; machine: string }>(); // by tab

export const nameOfMachine = (machine: string): string => machineName(useMachines.getState().machines, machine as MachineRef, ipc.localMachine);

/** The conversation the tab's session is in now, as this window knows it. A terminal session's own id is its conversation. */
export const conversationIn = (tab: AppSessionId): SessionId | null =>
  (isRemoteLaneA(tab) ? bareOf(tab) : conversationOf(tab)) as SessionId | null;

/** To a call the tab's session made, from outside its transcript: of the conversation the call itself is in, as its transcript or its history's own list has it. */
export function goToCall(tab: AppSessionId, link: { messageUuid: MessageUuid | null; toolUseId: ToolUseId; turnId: TurnId }): void {
  const cell = cellId.tool(link.toolUseId);
  const { messageUuid: message, turnId } = link;
  if (message === null) return useTranscriptStore.getState().jumpTo(tab, cell, { align: 'center', turnId }); // with no message to name it by, only the present has it
  const entry = useTranscriptStore.getState().entries[tab];
  const held = entry?.state.turns.get(entry.state.index.messages.get(message) ?? turnId)?.events ?? [];
  const conversation = [...held, ...(entry?.cronHistory ?? [])].find((event) => 'messageUuid' in event && event.messageUuid === message)?.sessionId ?? conversationIn(tab);
  void goToPlace({ tab, machine: isAddress(tab) ? machineOf(tab) : ipc.localMachine, place: { message, ...(conversation !== null && { conversation }) }, cell, turnId });
}

/** The sessions the lists show in a conversation, each with its machine. */
export function listedIn(conversation: SessionId): { session: AppSessionId; machine: string }[] {
  const { records, listed } = useSessions.getState();
  const sessions = [...[...records.values()].filter((record) => record.engineSessionId === conversation).map((record) => record.appId), ...[...listed.keys()].filter((address) => (bareOf(address) as string) === conversation)];
  return sessions.map((session) => ({ session, machine: isAddress(session) ? machineOf(session) : ipc.localMachine }));
}
/** The session the lists show in what a window reads, the one on the window's own machine before another's; what it is called. */
export function sessionReading({ machine, held: { conversation } }: Pick<FarWindow, 'machine' | 'held'>): AppSessionId | null {
  const listed = listedIn(conversation);
  return (listed.find((each) => each.machine === machine) ?? listed[0])?.session ?? null;
}
export function listedTitleOf(session: AppSessionId): string | null {
  const { records, listed } = useSessions.getState();
  const [record, row] = [records.get(session), listed.get(session)];
  return record !== undefined ? displayTitle(record) : row !== undefined ? listedTitle(row) : null;
}
/** Whether the machine can read a conversation none of its listed sessions is in: false where its MAWS is too old to. */
const readsEnded = (conversation: SessionId | null, machine: string): boolean => conversation === null || historyHost().servesEnded(machine) !== false || listedIn(conversation).some((each) => each.machine === machine);
const listedElsewhere = (conversation: SessionId, than: string): string | null => listedIn(conversation).find(({ machine }) => machine !== than)?.machine ?? null;

/** Whether the block is of a message held in part, its turn cut between two of its blocks: what is asked for is not loaded. */
function lacksBlock(state: TranscriptState, message: MessageUuid, block: number): boolean {
  const blocks = eventsOf(state, message).flatMap(({ event }) => (event.kind === 'assistant.block.complete' ? [event.blockIndex] : []));
  return blocks.length > 0 && !blocks.includes(block);
}

/** To the place in the present, where that is this conversation for certain and draws the message. */
function landInPresent({ tab, place, supposed, cell, turnId, view }: WayTo): boolean {
  const store = useTranscriptStore.getState();
  const entry = store.entries[tab];
  if (entry?.phase !== 'live' || !store.attached(tab)) return false; // rows kept from an earlier mount are no sign of what is there now
  if (place.conversation !== undefined && supposed !== true) {
    const event = eventsOf(entry.state, place.message)[0]?.event;
    if ((event?.sessionId ?? null) !== place.conversation && conversationIn(tab) !== place.conversation) return false;
  }
  if (place.block !== undefined && lacksBlock(entry.state, place.message, place.block)) return false;
  const before = entry.state.ui.view;
  if (view !== undefined) store.setView(tab, view); // the jump opens what holds the row in the view of that moment
  if (!store.landAt(tab, { ...place, ...(cell !== undefined && { cell }), ...(turnId !== undefined && { turnId }) })) {
    if (view !== undefined) store.setView(tab, before ?? 'report');
    return false;
  }
  leaveFar(tab);
  return true;
}

/** Settles once the tab's transcript is `live`, or after `ms`. */
function presentRead(tab: AppSessionId, ms: number, ended: AbortSignal): Promise<boolean> {
  const live = () => useTranscriptStore.getState().entries[tab]?.phase === 'live' && useTranscriptStore.getState().attached(tab);
  if (live()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      off();
      resolve(live());
    };
    const off = useTranscriptStore.subscribe(() => void (live() && finish()));
    const timer = setTimeout(finish, ms);
    ended.addEventListener('abort', finish, { once: true });
  });
}

/** The machine's answer, through its first reading of the transcript and a link that is down, each told of; null once called off. */
async function answerOf(tab: string, machine: string, ask: HistoryAsk, ended: AbortSignal): Promise<Exclude<HistoryHeard, { is: 'reading' | 'away' }> | null> {
  for (;;) {
    const heard = await historyHost().ask(machine, ask);
    if (ended.aborted) return null;
    if (heard.is === 'reading') {
      setFar(tab, { going: { is: 'finding', share: heard.share } });
      await new Promise((resolve) => setTimeout(resolve, READING_MS));
    } else if (heard.is === 'away') {
      setFar(tab, { going: { is: 'waiting', machine } });
      await new Promise<void>((resolve) => {
        const off = historyHost().back(machine, resolve);
        ended.addEventListener('abort', () => (off(), resolve()), { once: true });
      });
      if (!ended.aborted) setFar(tab, { going: { is: 'finding', share: null } });
    } else return heard;
    if (ended.aborted) return null;
  }
}

export function stopGoing(tab: string): void {
  going.get(tab)?.stop();
}

/** What a tab's far window and its way to a place hold goes: of the tabs named, or of a window on a machine named. */
export function endFarOf(tabs: (tab: AppSessionId) => boolean, machine: (machine: string) => boolean = () => false): void {
  const { tabs: far } = useFar.getState();
  for (const tab of new Set([...Object.keys(far), ...going.keys()])) {
    const on = [far[tab]?.open?.window.machine, going.get(tab)?.machine, far[tab]?.said?.machine]; // what is said can hold a window to open
    if (!tabs(tab as AppSessionId) && !on.some((each) => each !== undefined && machine(each))) continue;
    stopGoing(tab);
    endFar(tab);
  }
}

// A tab ends when no space keeps it any more: a guest closed in the last one that had it, or its session removed. One that
// isn't shown, or moves between places, keeps its window, as a session's own space keeps its chat
const tabsOf = (state: Held) => new Set<string>(heldTabs(state).flatMap(({ tab }) => (tab.kind === 'session' ? [tab.appSessionId] : [])));
useLayout.subscribe((state, before) => {
  if (going.size === 0 && Object.keys(useFar.getState().tabs).length === 0) return;
  if (state.main === before.main && state.spaces === before.spaces && state.panelBySession === before.panelBySession && state.panelHome === before.panelHome && state.panelPinned === before.panelPinned) return;
  const [was, now] = [tabsOf(before), tabsOf(state)];
  endFarOf((tab) => was.has(tab) && !now.has(tab));
});

/** A search hit in text indexed before places. Its one extra read belongs to the same Cancel and tab lifetime. */
export async function locatePlace(tab: AppSessionId, machine: MachineRef, query: string, locate: string): Promise<void> {
  stopGoing(tab);
  const stop = () => { going.delete(tab); setFar(tab, { going: null }); };
  going.set(tab, { machine, stop });
  setFar(tab, { said: null, going: { is: 'finding', share: null } });
  const result = await ipc.invoke('session.search', { query, places: true, locate, ...(machine !== ipc.localMachine && { terminal: true }) }, { machine }).catch(() => null);
  if (going.get(tab)?.stop !== stop) return;
  stop();
  const place = result?.ok && result.value.hits.find((hit) => hit.appSessionId === tab)?.place;
  if (place) void goToPlace({ tab, machine, place });
  else setFar(tab, { said: { why: result?.ok ? 'absent' : 'unavailable', machine, open: null } });
}

export function goToPlace(way: WayTo): Promise<Arrival> {
  const { tab } = way;
  stopGoing(tab);
  setFar(tab, { said: null });
  if (landInPresent(way)) return Promise.resolve('present');
  // A tab just opened is still being read, and its newest part may hold the message: it is gone to there the moment it does
  return new Promise((resolve) => {
    const ended = new AbortController();
    let seen = useTranscriptStore.getState().entries[tab];
    let landing = false;
    const off = useTranscriptStore.subscribe((state) => {
      const entry = state.entries[tab];
      if (landing || entry === seen) return;
      seen = entry;
      landing = true; // its own changes re-enter here
      if (landInPresent(way)) {
        stopGoing(tab);
        resolve('present');
      }
      landing = false;
    });
    ended.signal.addEventListener('abort', off, { once: true });
    void look(way, ended, off).then((arrival) => (off(), resolve(arrival)));
  });
}

async function look(way: WayTo, ended: AbortController, alone: () => void): Promise<Arrival> {
  const { tab, place, cell, turnId, view } = way;
  const mine = {
    machine: way.machine,
    stop: () => {
      going.delete(tab);
      ended.abort();
      setFar(tab, { going: null });
      useTranscriptStore.getState().stopReach(tab);
    },
  };
  going.set(tab, mine);
  const over = () => ended.signal.aborted;
  const finish = (arrival: Arrival): Arrival => {
    if (over()) return 'stopped';
    going.delete(tab);
    setFar(tab, { going: null });
    return arrival;
  };
  const say = (reason: NoPlace, machine: string, open: (() => void) | null = null): Arrival => {
    if (over()) return 'stopped';
    const why = reason === 'absent' && way.supposed === true ? 'not-here' : reason;
    if (conversationsInView(useLayout.getState()).includes(tab)) setFar(tab, { said: { why, machine, open } });
    else {
      // Unlike the tab, a toast can outlive access. Keep only the place and ask again on Open.
      const { conversation, message, block } = place;
      const actions = open === null || conversation === undefined ? [] : [{ label: FAR.open, run: openPlace.bind(null, { machine, place: { conversation, message, block } }) }];
      useNotices.getState().toast({ level: 'info', text: noPlaceWords(why, nameOfMachine(machine)), actions, dismissible: true });
    }
    return finish('said');
  };
  const movedOn = () => {
    const now = conversationIn(tab);
    return place.conversation !== undefined && now !== null && now !== place.conversation;
  };

  const ask = (machine: string) => {
    // a terminal session is no app session: an old input's own id names its conversation
    const { conversation = isRemoteLaneA(tab) ? conversationIn(tab)! : undefined, ...around } = place;
    if (historyHost().serves(machine) === false) return Promise.resolve({ is: 'older' as const });
    return answerOf(tab, machine, { of: conversation === undefined ? { appSessionId: tab } : { conversation }, from: { around } }, ended.signal);
  };

  // P9, and P2's `unread`: the present, read back to the message, which its own bar tells of and lets the person stop
  const walk = async (): Promise<Arrival> => {
    if (movedOn()) return say('moved-on', way.machine);
    if (!(await presentRead(tab, PRESENT_THERE_MS, ended.signal))) return finish('stopped');
    if (over()) return 'stopped';
    alone(); // the store lands it from here on
    setFar(tab, { going: null });
    leaveFar(tab);
    if (view !== undefined) useTranscriptStore.getState().setView(tab, view);
    const target = cell === undefined ? (place.block === undefined ? { messageUuid: place.message } : { messageUuid: place.message, blockIndex: place.block }) : { messageUuid: place.message, cell, ...(turnId !== undefined && { turnId }) };
    const outcome = await useTranscriptStore.getState().reachMessage(tab, target);
    if (outcome === 'landed' && place.words !== undefined && !over()) landInPresent(way); // now that it is loaded: with its words
    return finish(outcome === 'landed' ? 'present' : outcome === 'stopped' ? 'stopped' : 'said');
  };

  const arrive = async (answer: HistoryStretch, machine: string): Promise<Arrival> => {
    // of a present that is only now being read, whose newest part may well hold it
    if (conversationsInView(useLayout.getState()).includes(tab) && !movedOn()) await presentRead(tab, PRESENT_READ_MS, ended.signal);
    if (over()) return 'stopped';
    if (landInPresent({ ...way, place: { ...place, conversation: answer.conversation } })) return finish('present');
    const open = () => {
      const { message, block, words } = place;
      openFar(tab, new FarWindow(machine, answer), { message, ...(block !== undefined && { block }), ...(words !== undefined && { words }), ...(cell !== undefined && { cell }), ...(turnId !== undefined && { turnId }), ...(view !== undefined && { view }) });
    };
    if (movedOn() && conversationIn(tab) !== answer.conversation) return say('moved-on', machine, open);
    open();
    return finish('window');
  };

  setFar(tab, { going: { is: 'finding', share: null } });
  const heard = await ask(way.machine);
  if (heard === null) return 'stopped';
  if (heard.is === 'window') return arrive(heard, way.machine);
  if (heard.is === 'older') return walk();
  if (heard.is === 'gone' && heard.why !== 'cleaned') return say(heard.why, way.machine);
  const elsewhere = place.conversation === undefined ? null : listedElsewhere(place.conversation, way.machine);
  if (elsewhere !== null && (heard.is !== 'unread' || conversationIn(tab) !== place.conversation)) {
    const there = await ask(elsewhere); // once
    if (there === null) return 'stopped';
    return there.is === 'window' ? arrive(there, elsewhere) : say(there.is === 'gone' ? there.why : 'elsewhere', elsewhere);
  }
  if (heard.is === 'unread') return walk();
  if (heard.is === 'gone') return say(heard.why, way.machine);
  if (heard.is === 'no-maws') return say('no-maws', way.machine);
  return say(movedOn() ? 'moved-on' : readsEnded(place.conversation ?? conversationIn(tab), way.machine) ? 'unavailable' : 'older', way.machine);
}

/**
 * To a place in the tab opened to read its conversation in (./open.ts): there is no present to look in, nor to read back.
 * `openAt`: where another machine lists the conversation by now, and this one has nothing of it, to go there.
 */
export async function readPlace(tab: string, { machine, place }: { machine: string; place: Place }, openAt: (machine: string) => void): Promise<Arrival> {
  stopGoing(tab);
  const ended = new AbortController();
  going.set(tab, { machine, stop: () => (going.delete(tab), ended.abort(), setFar(tab, { going: null })) });
  setFar(tab, { said: null, going: { is: 'finding', share: null } });
  const { conversation, ...around } = place;
  const heard = historyHost().serves(machine) === false ? ({ is: 'older' } as const) : await answerOf(tab, machine, { of: { conversation }, from: { around } }, ended.signal);
  if (heard === null) return 'stopped';
  going.delete(tab);
  setFar(tab, { going: null });
  if (heard.is === 'window') {
    openFar(tab, new FarWindow(machine, heard), around);
    return 'window';
  }
  const elsewhere = heard.is === 'gone' && heard.why !== 'cleaned' ? null : listedElsewhere(conversation, machine);
  if (elsewhere !== null) {
    setFar(tab, { said: { why: 'elsewhere', machine: elsewhere, open: () => openAt(elsewhere) } });
    return 'said';
  }
  // that a machine can't read a transcript is no more to be told apart, of a conversation nobody is in, than that there is none
  const why = heard.is === 'gone' ? heard.why : heard.is === 'older' || heard.is === 'no-maws' ? heard.is : readsEnded(conversation, machine) ? 'unavailable' : 'older';
  setFar(tab, { said: { why, machine, open: null } });
  return 'said';
}

/** What an agent of a far window's conversation did, as history over that window: its own right to be read is judged for it. */
export async function goToAgent(tab: string, from: FarWindow, agent: { agentId: AgentId | null; name: string }): Promise<Arrival> {
  stopGoing(tab);
  const ended = new AbortController();
  going.set(tab, { machine: from.machine, stop: () => (going.delete(tab), ended.abort(), setFar(tab, { going: null })) });
  setFar(tab, { said: null, going: { is: 'finding', share: null } });
  const heard = agent.agentId === null ? ({ is: 'unavailable' } as const) : await answerOf(tab, from.machine, { of: { conversation: from.held.conversation }, agent: agent.agentId, from: { end: true } }, ended.signal);
  if (heard === null) return 'stopped';
  going.delete(tab);
  setFar(tab, { going: null });
  if (heard.is === 'window') {
    openFarAgent(tab, new FarWindow(from.machine, heard, { agent: agent.agentId! }), agent.name);
    return 'window';
  }
  setFar(tab, { said: { why: heard.is === 'older' ? 'older' : 'agent', machine: from.machine, open: null } });
  return 'said';
}
