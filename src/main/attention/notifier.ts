// Session-scoped delivery: OS banners outside MAWS, toasts while another session
// has focus. Restored requests/turns are silent; live requests retract on resolution. The banners, the dock's badge,
// its bounce and the window's focus go through the client port (OX4), with no client: no page asked for them. P5 O3-C
// (reader R1): the spine is read through its view alone, an attention change carrying the ids it must not announce.
// P5 O9 M6 (the owner's Q5): a request a terminal or background-job session's bridge raised (the lane A list's item) is
// asked in that terminal too, which the owner may be reading, so it is told in-app only: no OS notification and no
// bounce; it counts in the badge. The session's other notices (a turn, an owner-channel mark, a held message) are any
// session's.
// P5 O7 M6 ("Counting without a record"): another machine's items, as remote lane B's feeds hold them (`remote`), are
// raised as this Mac's are, once each for the whole app, keyed by the item's address: those of a machine's first snapshot
// are silent, as restored local items are, when it arrives within REMOTE_STARTUP_SILENCE_MS of the notifier's start (by
// this Mac's clock: a machine's own clock decides nothing), and a greyed machine (offline since its last snapshot) raises none and
// counts in no badge. Such a notification is titled by the machine and the session's listed row, offers no reply and no
// Allow once or Deny (their actions are this Mac's), is reported from its machine (`emitFrom`), and its click opens the
// session on that machine (the navigation is the machine's).
// UX wave U1a §H (l4-approvals-09, ticket 333): a permission's notification carries what the one rule for answers from
// outside a pane admits for its request, read before it posts ("Allow once" and "Deny", or "Deny" alone), and a short
// command is its body; the port numbers the buttons by position, so the order sent is kept to map a press back.
// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H, S11): a sheet
// question's item is told in-app only, as a terminal's prompts are (O-22), and once per call: an item is told when it is
// new and no item of its call was told before (or was open at the start, or arrived silent), so a call of eight
// questions makes one notice and a revise none. The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-
// c5-maws-run.md, F24): a MAWS-run session's sheet item, its session held by MAWS (`self`), is told as an asynchronous
// `ask`'s is, also by a system notification while MAWS is not focused; a terminal's stays in-app only.
// The question sheet's C6.2 M1 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, Z8 to Z10; the
// owner's ruling of 2026-11-30, "Notify once per question"): the app keeps, per machine and across its restarts, the
// sheet questions it has accounted for (`remoteQuestions`, ./remote-questions.ts), and tells another machine's sheet
// question once: an unmet one is met quietly while restoring, when its question is in the machine's set, or, at this
// build's first contact with the machine, when the machine holds it silent; any other is told. Every sheet question met,
// or met before and open again, joins the set, and none leaves it for being absent (a question id is never reused, and
// absence proves nothing: a snapshot answered before the machine's first scan, an answer a take-back reopens); the cap
// alone bounds it. Only a body in the listed shape makes a machine's record: a machine that never sent one is told as
// before C6.2, its set neither read nor written. An item that is not a sheet item keeps the machine's word: restored, or silent. Which unmet remote item is met quietly is decided in one place,
// `metQuietly`. The items no row places yet (`unplaced`) are met there too, never told or counted while unplaced; and
// another machine's sheet item's call is keyed by its engine session, so an item that changes rows never tells its call
// twice.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q10): a board item is told by
// no notice at all, in the app or to the system, this Mac's or another machine's: a new blocking task is announced by the
// asker's mod, and a second notice would tell it twice. Its id is passed over before anything is posted, on this Mac's
// path and on another machine's, which reads no `silent`. It counts in the badge as any waiting item.
import type { AttentionItem } from '@shared/graph/attention';
import { questionOfItem } from '@shared/attention/sheet-item'; // C6.2 (Z10)
import { isNoClient, type ClientPort, type NotificationHandle, type NotifyEvent, type NotifyRequest } from '@shared/client/port';
import type { AttentionKind } from '@shared/graph/enums';
import { isLaneAItem } from '@shared/attention/lane-a-item'; // P5 O9 M6; P5 O3-C: neutral, lane A being the spine's
import { isSheetItem } from '@shared/attention/sheet-item'; // the question sheet's C3 M4
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { SpineView } from '@shared/spine/view';
import type { EventPayload, NotificationKinds, Settings, SessionDigest } from '@shared/ipc/schema';
import type { AttentionNavigate } from '@shared/ipc/schema/attention';
import type { MachineRef } from '@shared/machine/ref';
import { isActionable, waits } from '@shared/attention/kinds';
import { isAway, placeInputOf } from '@shared/triage/place';
import { previewLine } from '@shared/owner/preview';
import type { emit as emitEvent, emitFrom as emitEventFrom } from '../ipc/events';
import { isGreyed, type RemoteAttention, type RemoteAttentionChange, type RemoteMachineAttention } from '../lane-b/remote-attention';
import type { NotificationActions, NotificationOffer } from './actions';
import { createRemoteQuestions, questionOf, type RemoteQuestions } from './remote-questions';

// The buttons of a permission's notification, in the order they are sent, and their words.
type Act = 'allow' | 'deny';
const BUTTON: Record<Act, string> = { allow: 'Allow once', deny: 'Deny' };
const buttonsOf = (offer: NotificationOffer | null): Act[] => [...(offer?.allowOnce ? (['allow'] as const) : []), ...(offer?.deny ? (['deny'] as const) : [])];

const GROUP: Record<AttentionKind, keyof NotificationKinds> = {
  permission: 'approvals', dialog: 'approvals', elicitation: 'approvals', question: 'questions',
  plan: 'planReviews', error: 'errors', interrupted: 'errors', auto_mode_unavailable: 'errors',
  held_peer_message: 'heldPeerMessages', async_input: 'asyncInput', essential_unread: 'essential',
};
export interface NotifierDeps {
  port: Pick<ClientPort, 'notify' | 'badge' | 'focus'>;
  isFocused(): boolean;
  isViewing(appSessionId: AppSessionId): boolean;
  /** `machine`: another machine's session (P5 O7 M6). */
  navigate(navigation: AttentionNavigate, machine?: MachineRef): void;
  failure(notified: EventPayload<'attention.notified'>): void;
  settings(): Settings;
  emit: typeof emitEvent;
  actions?: NotificationActions;
  /** P5 O7 M6: every RL2 machine's attention (remote lane B's), and how its items are told and titled. */
  remote?: Pick<RemoteAttention, 'machines' | 'machine' | 'onChange'>;
  emitFrom?: typeof emitEventFrom;
  /** The session's listed row's title, if the org rows list one. */
  remoteTitle?(machine: MachineRef, app: string): string | null;
  /** C6.2 (Z8): the sheet questions of other machines accounted for, kept across restarts; in memory without it. */
  remoteQuestions?: RemoteQuestions;
  now?(): number;
}
/** `remote`: an item of another machine's session, its ids bare. */
type Notice = { appSessionId: AppSessionId; attentionId: AttentionId | null; body: string; remote?: { machine: MachineRef; title: string } };

export type NotifierView = Pick<SpineView, 'allAttention' | 'digests' | 'attention' | 'record' | 'project' | 'triage' | 'on'>;

export function startNotifier(view: NotifierView, deps: NotifierDeps): () => void {
  const seen = new Set<AttentionId>([...view.allAttention().values()].flat().map((i) => i.id));
  // The question sheet's C3 M4 (S11): the calls whose sheet questions were told, or were open at the start, by session and call
  // C6.2 (Z10): another machine's sheet item is keyed by its engine session, not by the row it is said under
  const callOf = (item: AttentionItem, machine = '') =>
    `${machine}\n${machine === '' ? item.appSessionId : (questionOfItem(item.id)?.session ?? item.appSessionId)}\n${item.request.toolUseId ?? item.id}`;
  const calls = new Set<string>([...view.allAttention().values()].flat().filter((i) => isSheetItem(i.id)).map((i) => callOf(i)));
  /** Whether a new item may be told: any item but a sheet question whose call was told already. */
  const firstOfCall = (item: AttentionItem, machine?: string) => {
    if (!isSheetItem(item.id)) return true;
    const key = callOf(item, machine);
    if (calls.has(key)) return false;
    calls.add(key);
    return true;
  };
  const previous = new Map(view.digests().map((d) => [d.appSessionId, d]));
  const live = new Map<NotificationHandle, Notice>();
  let fallback: string | null = null; // why OS notifications are unavailable, once the port has said so
  const unavailableFor = (reason: string) => { if (fallback === null) { fallback = reason; console.warn(unavailable(reason)); } };
  const notified = (notice: Notice, delivery: 'os' | 'fallback' | 'in-app') => {
    const payload = { appSessionId: notice.appSessionId, attentionId: notice.attentionId, delivery, at: new Date().toISOString() };
    if (notice.remote === undefined) deps.emit('attention.notified', payload);
    else deps.emitFrom?.(notice.remote.machine, 'attention.notified', payload);
  };
  // the dock's bounce, whose own noClient is ignored: the fallback is reported either way
  const fallBack = (notice: Notice) => { deps.port.focus(null, 'request'); notified(notice, 'fallback'); };
  const focusWindow = () => void deps.port.focus(null, 'bring'); // no client to bring forward: nothing to do
  const actionFailure = (notice: Notice, error: unknown, reply?: string) => {
    const message = error instanceof Error ? error.message : String(error);
    focusWindow();
    deps.navigate({ appSessionId: notice.appSessionId, attentionId: notice.attentionId, source: 'notification' });
    deps.failure({ appSessionId: notice.appSessionId, attentionId: notice.attentionId, delivery: 'in-app', at: new Date().toISOString(), error: message, ...(reply !== undefined ? { reply } : {}) });
  };
  // `offer`: what a permission's request was read to offer, once read (`checked`)
  const post = (notice: Notice, offer: NotificationOffer | null = null, checked = false) => {
    if (notice.attentionId !== null && isBoardItem(notice.attentionId)) return; // the Task Board's B3 M3: the asker's mod tells it
    if (notice.remote === undefined && deps.isViewing(notice.appSessionId)) return; // a page viewing a remote session reports none
    if (deps.isFocused()) { notified(notice, 'in-app'); return; }
    if (notice.attentionId !== null && (isLaneAItem(notice.attentionId) || (isSheetItem(notice.attentionId) && (notice.remote !== undefined || view.record(notice.appSessionId)?.holder.kind !== 'self')))) return; // P5 O9 M6, and a sheet question of a session MAWS does not hold here, another machine's included (C3 M4; C5's F24; C6.2): in-app only
    if (fallback !== null) { fallBack(notice); return; }
    let request: NotifyRequest;
    let item: AttentionItem | undefined;
    const buttons = buttonsOf(offer);
    if (notice.remote !== undefined) {
      if (!remotePending(notice.remote.machine, notice.appSessionId, notice.attentionId)) return;
      request = { title: notice.remote.title, body: previewLine(notice.body, 200) ?? notice.body, silent: !deps.settings().notifications.sound };
    } else {
      item = notice.attentionId === null ? undefined : view.attention(notice.appSessionId).find((i) => i.id === notice.attentionId && waits(i));
      if (notice.attentionId !== null && !item) return;
      if (item?.kind === 'permission' && deps.actions && !checked) {
        void deps.actions.offer(item).then((read) => post(notice, read, true)).catch(() => post(notice, null, true));
        return;
      }
      const record = view.record(notice.appSessionId)!;
      const row = record.projectId === null ? null : view.project(record.projectId);
      const project = row?.hidden ? null : row; // a project removed from the sidebar names none, as having none
      request = {
        title: project ? `${project.name} · ${record.title.text}` : record.title.text,
        body: offer?.body ?? previewLine(notice.body, 200) ?? notice.body,
        silent: !deps.settings().notifications.sound,
        ...(deps.actions && notice.attentionId === null ? { reply: { placeholder: 'Reply to session' } } : {}),
        ...(buttons.length > 0 ? { actions: buttons.map((act) => BUTTON[act]) } : {}),
      };
    }
    let handle: NotificationHandle | null = null;
    let ended = false; // an end the port reported before its handle came back
    const end = () => { ended = true; if (handle) live.delete(handle); };
    const onEvent = (event: NotifyEvent) => {
      switch (event.kind) {
        case 'shown':
          return notified(notice, 'os');
        case 'failed':
          end();
          unavailableFor(event.error);
          return fallBack(notice);
        case 'clicked': {
          end();
          focusWindow();
          const navigation: AttentionNavigate = { appSessionId: notice.appSessionId, attentionId: notice.attentionId, source: 'notification' };
          return notice.remote === undefined ? deps.navigate(navigation) : deps.navigate(navigation, notice.remote.machine);
        }
        case 'replied':
          if (notice.attentionId !== null || !deps.actions) return;
          return void deps.actions.reply(notice.appSessionId, event.text).catch((error: unknown) => actionFailure(notice, error, event.text));
        case 'action': {
          const act = buttons[event.index];
          if (act === undefined || !item || !deps.actions) return;
          return void deps.actions[act](item).catch((error: unknown) => actionFailure(notice, error));
        }
        case 'closed':
          return end();
      }
    };
    const answer = deps.port.notify(null, request, onEvent);
    if (isNoClient(answer)) { fallBack(notice); return; } // no client to show it now, which says nothing of later ones
    if ('unsupported' in answer) { unavailableFor(answer.unsupported); fallBack(notice); return; }
    handle = answer;
    if (!ended) live.set(handle, notice);
  };
  const inNeedsYou = (id: AppSessionId) => { const r = view.record(id); return r !== null && !r.archived; };
  const onAttention = (appSessionId: AppSessionId, items: readonly AttentionItem[], silent: ReadonlySet<AttentionId>) => {
    for (const [handle, notice] of live) {
      if (notice.remote === undefined && notice.appSessionId === appSessionId && notice.attentionId !== null && !items.some((i) => i.id === notice.attentionId && waits(i))) {
        live.delete(handle);
        handle.close();
      }
    }
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (silent.has(item.id)) {
        if (isSheetItem(item.id)) calls.add(callOf(item)); // a question that waited before the launch: its call was told
        continue;
      }
      if (isBoardItem(item.id) || !waits(item) || !isActionable(item) || !inNeedsYou(appSessionId) || !firstOfCall(item)) continue;
      const settings = deps.settings().notifications;
      if (settings.enabled && settings.kinds[GROUP[item.kind]]) post({ appSessionId, attentionId: item.id, body: item.summary });
    }
    updateBadge();
  };
  const now = () => (deps.now ?? Date.now)();
  const away = (id: AppSessionId, record: SessionRecord) => isAway(view.triage(id), record.person, now(), view.attention(id), record.held, record.readAhead);
  const tellsTurns = (record: SessionRecord | null): record is SessionRecord => {
    const policy = deps.settings().notifications;
    return record !== null && !record.archived && record.holder.kind === 'self' && policy.enabled && policy.kinds.turnFinished;
  };
  // The ended turns of sessions put away. The digest tells the end; what the turn said to the person is read from the
  // transcript, mostly a moment later, and takes the session back to them. It is told then, unless they acted meanwhile.
  const unread = new Map<AppSessionId, { body: string; tellBefore: number; words: string; state: string | undefined; at: string | undefined }>();
  // What was last said between the session and the person, as the placing rule reads it
  const wordsOf = (record: SessionRecord): string => {
    const { addressedAt, promptAt } = placeInputOf({ record: { ...record, readAhead: undefined }, items: [], running: null, activeAt: null, triage: null }); // reading one on the Messages page says nothing new
    return `${addressedAt}\n${promptAt}`;
  };
  const onRecord = (id: AppSessionId, record: SessionRecord | null) => {
    updateBadge();
    const turn = unread.get(id);
    if (turn === undefined) return;
    const triage = view.triage(id);
    if (!tellsTurns(record) || now() > turn.tellBefore || triage?.state !== turn.state || triage?.at !== turn.at) return void unread.delete(id);
    if (wordsOf(record) === turn.words || away(id, record)) return;
    unread.delete(id);
    post({ appSessionId: id, attentionId: null, body: turn.body });
  };
  const onDigest = (digest: SessionDigest) => {
    const before = previous.get(digest.appSessionId);
    previous.set(digest.appSessionId, digest);
    if (digest.phase !== 'idle') unread.delete(digest.appSessionId);
    // Only a turn observed running by this process, not a disk seed or replay.
    if (!before || !['working', 'waiting'].includes(before.phase) || digest.phase !== 'idle'
      || digest.lastTurnEndedAt === null || digest.lastTurnEndedAt === before.lastTurnEndedAt) return;
    const record = view.record(digest.appSessionId);
    if (!tellsTurns(record)) return;
    const body = digest.lastAssistantLine ?? 'Turn finished';
    if (away(digest.appSessionId, record)) { // snoozed or completed: only a wait is told
      const triage = view.triage(digest.appSessionId);
      unread.set(digest.appSessionId, { body, tellBefore: now() + TURN_READ_MS, words: wordsOf(record), state: triage?.state, at: triage?.at });
      return;
    }
    post({ appSessionId: digest.appSessionId, attentionId: null, body });
  };
  const counts = (items: readonly AttentionItem[]) => items.some((i) => waits(i) && isActionable(i));
  const updateBadge = () => {
    let count = 0;
    for (const [id, items] of view.allAttention()) if (inNeedsYou(id) && counts(items)) count++;
    // P5 O7 M6: each up machine's sessions with an item waiting (a listed row stands in for the record), and (the hosted
    // store's H8) an offline machine's with one that can be answered all the same
    for (const machine of deps.remote?.machines() ?? []) for (const items of machine.sessions.values()) if (counts(items.filter((item) => !isGreyed(machine, item)))) count++;
    deps.port.badge(null, count); // no client to badge: nothing to do
  };

  // ---- P5 O7 M6: other machines' items ----------------------------------------------------------------------------------
  const startedAt = now();
  /** Each remote item met, by machine and id: raised at most once. */
  const remoteSeen = new Set<string>();
  /** Machines whose first snapshot has been met. */
  const remoteMet = new Set<MachineRef>();
  const remotePending = (machine: MachineRef, app: string, id: AttentionId | null) => {
    const held = deps.remote?.machine(machine);
    return held !== null && held !== undefined && !held.greyed && (held.sessions.get(app) ?? []).some((i) => i.id === id && waits(i));
  };
  const questions = deps.remoteQuestions ?? createRemoteQuestions();
  /**
   * The question sheet's C6.2 (Z8, the owner's ruling "Notify once per question"): the one rule for whether an unmet item
   * of another machine is met quietly (no notice, its call counted as told). Any item is while `restoring` (a machine's
   * first snapshot within the app's quiet period). A sheet item otherwise is, on a machine the app keeps a record of
   * (`tracked`: one that has sent a body in the listed shape), when its question is in the machine's set of questions
   * accounted for, or when the machine holds it silent at this build's `first` contact with the machine; on a machine
   * that never sent one it is told, as before C6.2. Any other item is when the machine holds it silent.
   */
  const metQuietly = (held: RemoteMachineAttention, item: AttentionItem, restoring: boolean, first: boolean, tracked: boolean): boolean => {
    if (restoring) return true;
    const question = questionOf(item.id);
    if (question === null) return held.silent.has(item.id);
    return tracked && (questions.has(held.machine, question) || (first && held.silent.has(item.id)));
  };
  /** C6.2 (Z8): a sheet item met, told or quiet: its question accounted for. */
  const accounted = (machine: MachineRef, item: AttentionItem) => {
    const question = questionOf(item.id);
    if (question !== null) questions.add(machine, question);
  };
  const titleOf = (machine: MachineRef, name: string, app: string) => {
    const title = deps.remoteTitle?.(machine, app) ?? null;
    return title === null ? name : `${name} · ${title}`;
  };
  const onRemote = (change: RemoteAttentionChange) => {
    const held = deps.remote?.machine(change.machine) ?? null;
    for (const [handle, notice] of live) {
      if (notice.remote?.machine !== change.machine || (change.kind === 'session' && notice.appSessionId !== change.app)) continue;
      if ((held?.sessions.get(notice.appSessionId) ?? []).some((i) => i.id === notice.attentionId && waits(i))) continue;
      live.delete(handle);
      handle.close();
    }
    if (held !== null && !held.greyed && change.kind !== 'gone') {
      // a machine's first snapshot, met at startup: what it holds was waiting before this app ran, as restored items are
      const restoring = change.kind === 'snapshot' && !remoteMet.has(change.machine) && now() - startedAt <= REMOTE_STARTUP_SILENCE_MS;
      if (change.kind === 'snapshot') remoteMet.add(change.machine);
      // C6.2 (Z8): `first`, this build has no record of the machine yet; only a body in the listed shape makes one, and the set
      // is read and written only for a machine that has one (`tracked`): a peer that never listed is told as before C6.2
      const first = !questions.known(change.machine);
      if (held.listed) questions.contact(change.machine);
      const tracked = questions.known(change.machine);
      const account = (item: AttentionItem) => (tracked ? accounted(change.machine, item) : undefined);
      // C6.2 (Z9): the items no row places are met here only where they are met quietly; none is told or counted unplaced
      for (const item of held.unplaced) {
        const key = `${change.machine}\n${item.id}`;
        if (remoteSeen.has(key)) {
          account(item); // C6.2 (Z8): met already, open again: accounted for again, untold
          continue;
        }
        if (!metQuietly(held, item, restoring, first, tracked)) continue;
        remoteSeen.add(key);
        account(item);
        if (isSheetItem(item.id)) calls.add(callOf(item, change.machine));
      }
      const apps = change.kind === 'session' ? [change.app] : change.kind === 'held' ? [] : [...held.sessions.keys()]; // `held`: the unplaced alone
      for (const app of apps) {
        for (const item of held.sessions.get(app) ?? []) {
          const key = `${change.machine}\n${item.id}`;
          if (remoteSeen.has(key)) {
            account(item); // C6.2 (Z8): met already, open again (a question back after a take-back): accounted for again, untold
            continue;
          }
          remoteSeen.add(key);
          const quiet = metQuietly(held, item, restoring, first, tracked);
          account(item); // C6.2 (Z8): told below, or quiet, or of a call told already: accounted for
          if (quiet) {
            if (isSheetItem(item.id)) calls.add(callOf(item, change.machine));
            continue;
          }
          if (isBoardItem(item.id) || !waits(item) || !isActionable(item) || !firstOfCall(item, change.machine)) continue;
          const settings = deps.settings().notifications;
          if (settings.enabled && settings.kinds[GROUP[item.kind]]) post({ appSessionId: app as AppSessionId, attentionId: item.id, body: item.summary, remote: { machine: change.machine, title: titleOf(change.machine, held.name, app) } });
        }
      }
    }
    if (change.kind === 'gone' && held === null) questions.forget(change.machine); // a machine that left the roster
    questions.commit();
    updateBadge();
  };
  // P5 O3-D M5b fix round 5: a view that loads after the notifier starts (main's mirror of mawsd's spine) tells its first
  // snapshot's records and digests by none of the events above, and its members answer in any order, so the badge
  // counted at an attention change may have found no record yet; the readers start from its availability (spine-mirror.ts),
  // which in launch mode scenario settles on the scenario's reason rather than null, so every change of it counts again
  const onAvailability = () => {
    for (const d of view.digests()) if (!previous.has(d.appSessionId)) previous.set(d.appSessionId, d);
    updateBadge();
  };
  const offs = [view.on('attention', onAttention), view.on('digest', onDigest), view.on('record', onRecord), view.on('availability', onAvailability), deps.remote?.onChange(onRemote) ?? (() => {})];
  updateBadge();
  return () => { offs.forEach((off) => off()); for (const n of live.keys()) n.close(); live.clear(); };
}
/** P5 O7 M6 fix wave 1: how long after the notifier's start a machine's first snapshot is taken as restored (silent, badged). */
export const REMOTE_STARTUP_SILENCE_MS = 30_000;
/** How long after a turn's end its transcript may still say that it was for the person; later, the notice would be about the past. */
const TURN_READ_MS = 30_000;
const unavailable = (reason: string) => `notifier: OS notifications unavailable (${reason}); using dock bounce and toasts`;
