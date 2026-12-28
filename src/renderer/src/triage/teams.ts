// Which sessions work for which (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Words"). Pure, over how each
// session stands by its own facts (./places.ts), who started whom (sminos's word, src/renderer/src/fleet-page/store.ts) and
// where the person put a session by hand, which holds over that.
//
// A session's lead is the last one a climb from it reaches, one spawner at a time, while each may lead: a row of the
// same block, in the same list, in Needs attention or Working by its own facts. The first that may not ends the climb, so
// a lead that is put away leads nobody and those right under it lead their own. So a team hides nobody: whoever leads one
// is a row the person sees.
import type { AppSessionId } from '@shared/graph/ids';
import type { GroupKey } from './places';

/** How a session stands by its own facts. */
export interface Standing {
  group: GroupKey;
  leads: boolean; // it may lead: drawn in the lists as the person's own work, and not put away
  joins: boolean; // it may be in a team
}
export interface Kin {
  spawnerOf(id: AppSessionId): AppSessionId | null; // null too where nothing is known
  standOf(id: AppSessionId): { lead: AppSessionId | null; block: GroupKey } | null; // where it was put by hand
  isBlock(key: GroupKey): boolean; // whether the lists still have it
}
export interface Teamed { lead: AppSessionId | null; block: GroupKey }

/** The sessions a team or the person's hand moves; every other stands alone under its own group. */
export function teamsOf(standings: ReadonlyMap<AppSessionId, Standing>, kin: Kin): Map<AppSessionId, Teamed> {
  const over = (id: AppSessionId): AppSessionId | null => {
    const stand = kin.standOf(id);
    return stand === null ? kin.spawnerOf(id) : stand.lead;
  };
  // One that can reach itself is in no team, whoever of them is put away just now
  const circles = new Map<AppSessionId, boolean>();
  const circular = (id: AppSessionId): boolean => {
    const known = circles.get(id);
    if (known !== undefined) return known;
    const path: AppSessionId[] = [];
    let at: AppSessionId | null = id;
    while (at !== null && !circles.has(at) && !path.includes(at)) {
      path.push(at);
      at = over(at);
    }
    const from = at === null ? -1 : path.indexOf(at);
    path.forEach((member, n) => circles.set(member, from !== -1 && n >= from));
    return circles.get(id)!;
  };
  const blocks = new Map<AppSessionId, GroupKey>();
  const blockOf = (id: AppSessionId, { group }: Standing): GroupKey => {
    const known = blocks.get(id);
    if (known !== undefined) return known;
    const stand = kin.standOf(id);
    const lead = stand === null || stand.lead === null || circular(id) ? undefined : standings.get(stand.lead);
    const block = lead !== undefined ? blockOf(stand!.lead!, lead) : stand !== null && kin.isBlock(stand.block) ? stand.block : group;
    blocks.set(id, block);
    return block;
  };
  const out = new Map<AppSessionId, Teamed>();
  for (const [id, standing] of standings) {
    const stand = kin.standOf(id);
    if (stand === null && kin.spawnerOf(id) === null) continue;
    const block = blockOf(id, standing);
    let lead: AppSessionId | null = null;
    for (let at = standing.joins && !circular(id) ? over(id) : null; at !== null; at = over(at)) {
      const next = standings.get(at);
      if (next === undefined || !next.leads || circular(at) || blockOf(at, next) !== block) break;
      lead = at;
    }
    if (lead !== null || block !== standing.group) out.set(id, { lead, block });
  }
  return out;
}

/** Whether putting `id` under `lead` would close a circle. */
export function wouldCircle(id: AppSessionId, lead: AppSessionId, kin: Pick<Kin, 'spawnerOf' | 'standOf'>): boolean {
  const seen = new Set<AppSessionId>();
  for (let at: AppSessionId | null = lead; at !== null && !seen.has(at); ) {
    if (at === id) return true;
    seen.add(at);
    const stand = kin.standOf(at);
    at = stand === null ? kin.spawnerOf(at) : stand.lead;
  }
  return false;
}
