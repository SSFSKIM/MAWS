// One independent read per machine and per query. Replace only the readers whose link or listing rights changed.
// A sent IPC read cannot be recalled; the next query never waits for it and its answer cannot paint, even for A → B → A.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandOutput, MawsBridge } from '@shared/ipc/schema';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { SEARCH_ENDED_CAPABILITY, SEARCH_PLACES_CAPABILITY } from '@shared/ipc/schema/session';
import { WHOSE_SESSION_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { silentMachinesWords, silentWords } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { linkWordsNow, usePhaseClock } from '../app/machine-mark';
import { accessGone } from '../lane-b/access';
import { ipc } from '../ipc/client';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions, type SessionsState } from '../stores/sessions';
import { QUIET_MS } from '../ui/spinner';

type Scope = 'all' | 'sessions';
export type SearchHit = CommandOutput<'session.search'>['hits'][number];
export type HitGroup = { machine: MachineRef; hits: SearchHit[] };
type Gap = 'failed' | 'older' | 'indexing' | 'partial' | 'slow' | 'terminal' | 'place' | 'unlisted' | 'checking' | 'coverage';
type Answer = { hits?: SearchHit[]; rows?: LibraryRow[]; gap?: Gap };

export async function ask(client: MawsBridge, scope: Scope, query: string, machine: MachineRef, capabilities?: string[]): Promise<Answer> {
  const local = machine === client.localMachine;
  const opts = local ? undefined : { machine };
  const places = local || capabilities?.includes(SEARCH_PLACES_CAPABILITY);
  const ended = !local && places && capabilities?.includes(SEARCH_ENDED_CAPABILITY) && !!query.trim();
  const terminal = !local && (places || capabilities?.includes(WHOSE_SESSION_CAPABILITY));
  const failed = (error: { issues?: unknown }): Answer => ({ gap: (error.issues as { refusal?: unknown } | undefined)?.refusal === 'not-offered' ? 'older' : 'failed' });
  try {
    if (scope === 'all') {
      const found = await client.invoke('library.list', { filter: { query: query.trim() } }, opts);
      return found.ok ? { rows: found.value.rows } : failed(found.error);
    }
    const found = await client.invoke('session.search', { query, ...(terminal && { terminal: true }), ...(places && { places: true }), ...(ended && { ended: true }) }, opts);
    if (!found.ok) return failed(found.error);
    const { hits, indexing, incomplete } = found.value;
    const gap = indexing ? 'indexing' : found.value.ended === 'filling' ? 'checking' : incomplete ? 'partial' : !local && !!query.trim() && places && found.value.ended !== 'complete' && !hits.length ? 'coverage' : !local && !terminal ? 'terminal' : !places && hits.some((h) => h.snippet) ? 'place' : null;
    return { hits, ...(gap && { gap }) };
  } catch { return { gap: 'failed' }; }
}

// Observe each listing change in the store, not just each render: removing and restoring an
// address in one batch still breaks continuity. A new title, activity or row order does not.
type Rights = Map<AppSessionId, { stamp: string }>;
function listingRights() {
  let last: SessionsState['listed'] | undefined;
  let byMachine = new Map<MachineRef, Rights>();
  return ({ listed }: SessionsState) => {
    if (listed === last) return byMachine;
    last = listed;
    const next = new Map<MachineRef, Rights>();
    for (const row of listed.values()) {
      const stamp = JSON.stringify([row.lane, row.mine, row.owners.toSorted(), row.policyRev, row.audience?.toSorted()]);
      const before = byMachine.get(row.machine)?.get(row.appId);
      const rights = next.get(row.machine) ?? new Map<AppSessionId, { stamp: string }>();
      next.set(row.machine, rights);
      rights.set(row.appId, before?.stamp === stamp ? before : { stamp });
    }
    for (const [machine, rights] of next) {
      const old = byMachine.get(machine);
      if (old?.size === rights.size && [...rights].every(([id, key]) => old.get(id) === key)) next.set(machine, old);
    }
    if (next.size !== byMachine.size || [...next].some(([m, rights]) => byMachine.get(m) !== rights)) byMachine = next;
    return byMachine;
  };
}

type Request = { scope: Scope; query: string };
interface Reader { request: Request; generation: number; rights?: Rights; stop(): void }
type Heard = Answer & { reader: Reader; refreshing?: boolean };

// New listings can push an unchanged, selected hit past the page limit. Keep it during
// the refresh, but never join text to an address that came back or changed hands.
function retained(answer: Heard, rights: Rights | undefined): SearchHit[] {
  return answer.hits?.filter(({ appSessionId }) => rights?.has(appSessionId) && rights.get(appSessionId) === answer.reader.rights?.get(appSessionId)) ?? [];
}

export function useSearch(scope: Scope, query: string) {
  const machines = useMachines((s) => s.machines);
  const listed = useSessions((s) => s.listedMachines);
  const records = useSessions((s) => s.records);
  const rows = useSessions((s) => s.listed);
  const [selectRights] = useState(listingRights);
  const rights = useSessions(selectRights);
  const member = useSessions((s) => s.member);
  const standing = useHubAccess((s) => s.standing);
  useHubAccess((s) => s.access);
  usePhaseClock();
  const local = ipc.localMachine;
  const request = useMemo(() => ({ scope, query, member, standing }), [scope, query, member, standing]);
  const targets = useMemo(() => {
    if (scope === 'all' && !query.trim()) return [];
    return [local, ...[...machines.values()].filter((m) => !m.local && (listed.has(m.ref) || m.owner !== undefined || m.carrier === 'direct' || m.carrier === 'relay')).map((m) => m.ref)];
  }, [scope, query, listed, machines, local]);
  const readers = useRef(new Map<MachineRef, Reader>());
  const [heard, setHeard] = useState(() => new Map<MachineRef, Heard>());
  useEffect(() => {
    const active = readers.current;
    return () => { for (const reader of active.values()) reader.stop(); active.clear(); };
  }, []);
  useEffect(() => {
    const active = readers.current;
    for (const [machine, reader] of active) {
      const entry = machines.get(machine);
      if (reader.request === request && targets.includes(machine) && (machine === local || entry?.state === 'up') && reader.generation === (entry?.generation ?? 0)
        && (scope !== 'sessions' || reader.rights === rights.get(machine))) continue;
      reader.stop();
      active.delete(machine);
    }
    for (const machine of targets) {
      const entry = machines.get(machine);
      if (active.has(machine) || (machine !== local && entry?.state !== 'up')) continue;
      let timer: ReturnType<typeof setTimeout>;
      const publish = (answer: Answer) => {
        if (active.get(machine) === reader) setHeard((old) => {
          // A slow refresh isn't a replacement page: don't displace an unchanged selection.
          const previous = old.get(machine);
          const hits = answer.gap === 'slow' && previous?.reader === reader ? previous.hits : answer.hits;
          return new Map(old).set(machine, { ...answer, reader, hits });
        });
      };
      const slow = setTimeout(() => publish({ gap: 'slow' }), QUIET_MS);
      const reader: Reader = { request, generation: entry?.generation ?? 0, rights: rights.get(machine), stop: () => { clearTimeout(timer); clearTimeout(slow); } };
      active.set(machine, reader);
      const read = async () => {
        const answer = await ask(ipc, scope, query, machine, entry?.capabilities);
        if (active.get(machine) !== reader) return;
        clearTimeout(slow);
        publish(answer);
        if (answer.gap === 'indexing' || answer.gap === 'checking') timer = setTimeout(() => void read(), 1000);
      };
      timer = setTimeout(() => void read(), 150);
    }
    setHeard((old) => {
      if (![...old].some(([m, h]) => active.get(m) !== h.reader)) return old;
      const next = new Map<MachineRef, Heard>();
      for (const [machine, answer] of old) {
        const reader = active.get(machine);
        if (reader === answer.reader) next.set(machine, answer);
        else if (reader && reader.request === answer.reader.request && reader.generation === answer.reader.generation && answer.hits) {
          const hits = retained(answer, reader.rights);
          if (hits.length) next.set(machine, { reader, hits, refreshing: true });
        }
      }
      return next;
    });
  }, [request, targets, local, machines, scope, query, rights]);

  const groups: HitGroup[] = [];
  const artifacts: { machine: MachineRef; rows: LibraryRow[] }[] = [];
  const gaps = new Map<Gap | 'silent', string[]>();
  const lines = new Set<string>();
  let searching = false;
  const add = (gap: Gap | 'silent', name: string) => gaps.set(gap, [...(gaps.get(gap) ?? []), name]);
  for (const machine of targets) {
    const entry = machines.get(machine);
    const name = machineName(machines, machine, local);
    if (machine !== local && entry?.state !== 'up') {
      const words = linkWordsNow(machine, name);
      if (words === silentWords(name)) add('silent', name);
      else if (words) lines.add(words);
      continue;
    }
    const answer = heard.get(machine);
    if (!answer || answer.reader.request !== request || answer.reader.generation !== (entry?.generation ?? 0)) {
      searching = true;
      continue;
    }
    if (scope === 'sessions' && answer.reader.rights !== rights.get(machine)) {
      groups.push({ machine, hits: retained(answer, rights.get(machine)) });
      searching = true;
      continue;
    }
    if (answer.hits) groups.push({ machine, hits: answer.hits });
    if (answer.rows) artifacts.push({ machine, rows: answer.rows });
    if (answer.gap === 'slow' || answer.refreshing) searching = true;
    const missing = answer.hits?.some(({ appSessionId: id, ended }) => !ended && !records.has(id) && !rows.has(id) && accessGone(id) === null);
    if (missing && (!answer.gap || answer.gap === 'place')) add('unlisted', name);
    else if (answer.gap && !(answer.gap === 'partial' && answer.hits?.length && !missing)) add(answer.gap, name);
  }
  for (const [gap, names] of gaps) {
    const where = new Intl.ListFormat('en').format(names);
    switch (gap) {
      case 'silent': lines.add(silentMachinesWords(names)); break;
      case 'slow': lines.add(`Still searching ${where}…`); break;
      case 'checking': lines.add(`Checking older conversations on ${where}…`); break;
      case 'coverage': lines.add(`Some older conversations on ${where} aren’t searched`); break;
      case 'indexing': lines.add(`Indexing on ${where}…`); break;
      case 'partial': lines.add(`Some conversations on ${where} aren’t indexed`); break;
      case 'failed': lines.add(`Search failed on ${where}. Type again to retry.`); break;
      case 'older': lines.add(`Search needs a newer MAWS on ${where}`); break;
      case 'terminal': lines.add(`Terminal conversations aren’t searched on ${where}`); break;
      case 'unlisted': lines.add(`Only listed conversations on ${where} are shown`); break;
      case 'place': lines.add(`Update MAWS on ${where} to open matches at the message`); break;
    }
  }
  const words = [...lines].join(' · ');
  // Pointer-down freezes the result page, not the identity or rights it was read under.
  const links = JSON.stringify(targets.map((m) => [m, machines.get(m)?.generation, machines.get(m)?.state]));
  const context = useMemo(() => ({ request, rights, links }), [request, rights, links]);
  return { context, groups, artifacts, searching, words: words && scope === 'all' ? `Artifacts · ${words}` : words };
}
