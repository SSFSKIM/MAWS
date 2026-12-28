// What the person may see of the sessions sminos lists, for the teams, channels and words of the Fleet page
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Contracts"). By Peers' own joins (../peers/projection.ts): a row
// is told only of a session MAWS already shows them, and what it names (its spawner, the sessions it took over, the session
// that wrote a word of it) only where they may see that one too. Pure; nothing is kept across answers.
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { machineKey, spawnerIn } from '@shared/peers/derive';
import { peerStateOf, type SminosRow } from '@shared/peers/model';
import type { FleetSession, Words } from '@shared/teams/model';
import { targetOf, type Joins } from '../peers/projection';

export interface FleetInputs {
  joins: Joins;
  /** This Mac's record of a target as `joins` tells it: the engine session it is in now, and whether MAWS runs it. */
  recordOf(target: AppSessionId): { engineSessionId: string | null; self: boolean } | null;
}

export function projectFleet({ joins, recordOf }: FleetInputs, rows: readonly SminosRow[]): FleetSession[] {
  const here = rows.find((row) => row.local)?.machine ?? null;
  /** A session named by an id of the row's own machine, as this reader may see it. */
  const seen = (row: SminosRow, id: string): AppSessionId | null => targetOf(joins, { ...row, session: id })?.target ?? null;

  const spawnerOf = (row: SminosRow): AppSessionId | null => {
    const found = spawnerIn(rows, row);
    if (found === null || found === 'withheld') return null;
    if (!('gone' in found)) return targetOf(joins, found)?.target ?? null;
    // it has ended, and its record here is still one of the person's sessions: only of this Mac's own is that known
    const by = row.by_machine ?? null;
    if (by === null ? !row.local : here === null || machineKey(by) !== machineKey(here)) return null;
    const record = joins.localByEngine.get(found.gone);
    return record === undefined ? null : (addressOf(joins.inputs.local, record) as AppSessionId);
  };

  // a seat's word may be its predecessor's: told only where the one who wrote it may be seen
  const wordsOf = (row: SminosRow): Words | null => {
    const told = (writer: string | undefined) => writer !== undefined && (writer === row.session || seen(row, writer) !== null);
    const charge = told(row.charge_session) ? row.charge : '';
    const said = row.summary !== undefined && told(row.summary_session) ? row.summary : null;
    return charge === '' && said === null ? null : { charge, ...(said ?? { doing: '', made: '', next: '' }), at: said === null ? null : (row.summary_at ?? null) };
  };

  // Several rows can be one session's, a conversation that went on under another id: the row it is in now, else one that runs
  const best = new Map<AppSessionId, SminosRow>();
  const rank = (target: AppSessionId, row: SminosRow) => (recordOf(target)?.engineSessionId === row.session ? 2 : 0) + (peerStateOf(row.state) === 'ended' ? 0 : 1);
  for (const row of rows) {
    const target = targetOf(joins, row)?.target;
    if (target === undefined) continue;
    const had = best.get(target);
    if (had === undefined || rank(target, row) > rank(target, had)) best.set(target, row);
  }
  return [...best].map(([session, row]) => {
    const record = recordOf(session);
    const spawner = spawnerOf(row);
    const former = [...new Set(row.former.map((id) => seen(row, id)))].filter((id) => id !== null && id !== session);
    const thread = row.thread !== null && peerStateOf(row.state) !== 'ended' && record?.engineSessionId === row.session;
    return {
      session,
      spawner: spawner === session ? null : spawner,
      former: former as AppSessionId[],
      channels: [...(row.channels ?? [])],
      joins: !row.local ? 'another-mac' : record?.self === true ? 'maws' : thread ? 'yes' : 'no-thread',
      words: wordsOf(row),
    };
  });
}

const STEADY_MS = 90_000; // a time reckoned from an age moves by as long as the reading took

/** The projection with each word's time as it was last told, where it is the same word at about the same time. */
export function steadied(now: readonly FleetSession[], before: ReadonlyMap<AppSessionId, FleetSession>): FleetSession[] {
  return now.map((session) => {
    const was = before.get(session.session)?.words;
    const { words } = session;
    if (was?.at == null || words?.at == null || was.at === words.at) return session;
    const same = was.doing === words.doing && was.made === words.made && was.next === words.next && Math.abs(Date.parse(was.at) - Date.parse(words.at)) < STEADY_MS;
    return same ? { ...session, words: { ...words, at: was.at } } : session;
  });
}
