// Another machine's terminal sessions in this window (P5 O9 M9, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, M9's
// "Rows come from O8" and "Attention across machines"):
// - A click on a listed lane A row opens the session's tab (pre-flight item 1: lane A's opener in O8's registry). The pane
//   draws it from its machine's plane and drives it through the lane A port.
// - A request its bridge raised is a card in its pane while a page watches it: each pending `raised` of a remote state
//   is put in the attention store under the session, with its request view, as main's local list puts a local one
//   (`laneAEntryOf`, shared), its id lifted to the session's machine (OX2) as the IPC boundary lifts main's, so the
//   request view and a question's draft, keyed by it, never meet another machine's same engine session and request. RW10 G1: the machine's
//   feed lists the same requests, one item each with the mirror's (stores/attention.ts' `applyMirrored`), and alone for a
//   session no page watches.
// - The agents tool reads its subagent tree and statuses from its plane (`remote-agents.ts`).
// - UX wave U1a (UC-1, Interfaces §B): a pending request the session's machine said it took (main's `accepted` on the
//   remote state, said once for every window of this device) is listed nowhere here, though the bridge still lists it.
//   The mirror holds no mark of its own. And since the machine's attention feed is an exchange behind, and carries none of a
//   terminal session's own requests from an older machine, while its snapshot replaces the machine's partition whole (`applyRemote`), the mirror writes its lists as
//   mirrored (`applyMirrored`): a snapshot leaves them standing, a question's draft with them. The feed's one kind of item
//   for such a session, a sheet question (the question sheet's C6.2, Z11), is laid after the mirror's in the same list.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { LANE_A_ITEM_PREFIX } from '@shared/attention/lane-a-item';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { addressOf, machineOf } from '@shared/machine/address';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { connectRemoteAgents } from './remote-agents';
import { settles } from '@shared/lane-a/asked';
import { askedOfView, useAttention } from '../stores/attention';
import { useLaneA } from '../stores/lane-a';
import { useLayout } from '../stores/layout';

// Main's remote adapter gives every remote state its link; a local state has none.
const isRemote = (state: LaneAState): boolean => state.link !== undefined;

export function connectRemoteLaneA(): () => void {
  const offOpener = registerRemoteOpener('A', (listed, how) => {
    useLayout.getState().openSession(listed.appId, { here: how?.here });
  });
  const offAgents = connectRemoteAgents(); // the agents tool reads its subagent tree from its plane
  const told = new Map<AppSessionId, string>(); // the requests last put per session, as JSON, while its mirror speaks
  const firstSeen = new Map<string, string>(); // a request the bridge stamped no time to: when this page first saw it

  const views = new Map<AppSessionId, Map<AttentionId, SessionEvent>>(); // the request views last put per session

  const mirror = (appSessionId: AppSessionId, state: LaneAState | null) => {
    const speaks = state?.bridge === 'live';
    if (!speaks && !told.has(appSessionId)) return;
    const taken = new Set(state?.accepted ?? []);
    const pending = speaks ? state.pending.filter((raised) => !taken.has(raised.request)) : [];
    const machine = machineOf(appSessionId);
    const entries = pending.map((raised) => {
      const key = `${appSessionId}\u0000${raised.request}`;
      if (!firstSeen.has(key)) firstSeen.set(key, new Date().toISOString());
      const { item, request } = laneAEntryOf(appSessionId, raised, typeof raised.t === 'number' && Number.isFinite(raised.t) ? new Date(raised.t).toISOString() : firstSeen.get(key)!);
      return { item: { ...item, id: addressOf(machine, item.id) }, request }; // OX2: the id lifted to its machine, as main's are at the IPC boundary
    });
    const waits = new Set(pending.map((raised) => raised.request));
    const idOf = (request: string) => addressOf(machine, `${LANE_A_ITEM_PREFIX}${state!.engineSessionId}:${request}` as AttentionId);
    const requests = useAttention.getState().requests;
    const settled = state?.settled.filter((s) => settles(s, askedOfView(requests.get(idOf(s.request))))) ?? [];
    const over = speaks ? [...taken, ...settled.map(({ request }) => request)].filter((request) => !waits.has(request)).map(idOf) : [];
    const json = JSON.stringify([entries, over]);
    if (speaks && told.get(appSessionId) === json) return;
    if (speaks) told.set(appSessionId, json);
    else told.delete(appSessionId);
    for (const key of firstSeen.keys()) if (key.startsWith(`${appSessionId}\u0000`) && !pending.some((r) => key.endsWith(`\u0000${r.request}`))) firstSeen.delete(key);
    // The request views first, so the card reads one as soon as its item is there. One goes as it leaves the mirror: it says
    // neither the launch it is of nor that its id is asked under anew, so a card that still stands reads its own.
    const put = new Map(entries.map(({ item, request }) => [item.id as AttentionId, request as SessionEvent]));
    const was = views.get(appSessionId);
    useAttention.setState((s) => {
      const requests = new Map(s.requests);
      for (const [id, view] of was ?? []) if (requests.get(id) === view) requests.delete(id);
      for (const [id, view] of put) requests.set(id, view);
      return { requests };
    });
    if (speaks) views.set(appSessionId, put);
    else views.delete(appSessionId);
    useAttention.getState().applyMirrored({ appSessionId, items: speaks ? entries.map((e) => e.item) : null, over }, machine);
  };

  for (const [id, state] of useLaneA.getState().states) if (isRemote(state)) mirror(id, state);
  const offStates = useLaneA.subscribe((now, before) => {
    if (now.states === before.states) return;
    for (const [id, state] of now.states) if (isRemote(state) && before.states.get(id) !== state) mirror(id, state);
    for (const id of told.keys()) if (!now.states.has(id)) mirror(id, null);
  });
  return () => {
    offOpener();
    offAgents();
    offStates();
    for (const id of [...told.keys()]) mirror(id, null);
  };
}
