// One independent read per machine and per query. A roster change replaces only the readers whose link changed.
// A sent IPC read cannot be recalled; the next query never waits for it and its answer cannot paint, even for A → B → A.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommandOutput, MawsBridge } from '@shared/ipc/schema';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { SEARCH_PLACES_CAPABILITY } from '@shared/ipc/schema/session';
import { WHOSE_SESSION_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { silentMachinesWords, silentWords } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { linkWordsNow, usePhaseClock } from '../app/machine-mark';
import { accessGone } from '../lane-b/access';
import { ipc } from '../ipc/client';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { QUIET_MS } from '../ui/spinner';

type Scope = 'all' | 'sessions';
export type SearchHit = CommandOutput<'session.search'>['hits'][number];
export type HitGroup = { machine: MachineRef; hits: SearchHit[] };
type Gap = 'failed' | 'older' | 'indexing' | 'partial' | 'slow' | 'terminal' | 'place' | 'unlisted';
type Answer = { hits?: SearchHit[]; rows?: LibraryRow[]; gap?: Gap };

export async function ask(client: MawsBridge, scope: Scope, query: string, machine: MachineRef, capabilities?: string[]): Promise<Answer> {
  const local = machine === client.localMachine;
  const opts = local ? undefined : { machine };
  const places = local || capabilities?.includes(SEARCH_PLACES_CAPABILITY);
  const terminal = !local && (places || capabilities?.includes(WHOSE_SESSION_CAPABILITY));
  const failed = (error: { issues?: unknown }): Answer => ({ gap: (error.issues as { refusal?: unknown } | undefined)?.refusal === 'not-offered' ? 'older' : 'failed' });
  try {
    if (scope === 'all') {
      const found = await client.invoke('library.list', { filter: { query: query.trim() } }, opts);
      return found.ok ? { rows: found.value.rows } : failed(found.error);
    }
    const found = await client.invoke('session.search', { query, ...(terminal && { terminal: true }), ...(places && { places: true }) }, opts);
    if (!found.ok) return failed(found.error);
    const { hits, indexing, incomplete } = found.value;
    const gap = indexing ? 'indexing' : incomplete ? 'partial' : !local && !terminal ? 'terminal' : !places && hits.some((h) => h.snippet) ? 'place' : null;
    return { hits, ...(gap && { gap }) };
  } catch { return { gap: 'failed' }; }
}

type Request = { scope: Scope; query: string };
interface Reader { request: Request; generation: number; stop(): void }
type Heard = Answer & { reader: Reader };

export function useSearch(scope: Scope, query: string) {
  const machines = useMachines((s) => s.machines);
  const listed = useSessions((s) => s.listedMachines);
  const records = useSessions((s) => s.records);
  const rows = useSessions((s) => s.listed);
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
      if (reader.request === request && targets.includes(machine) && (machine === local || entry?.state === 'up') && reader.generation === (entry?.generation ?? 0)) continue;
      reader.stop();
      active.delete(machine);
    }
    setHeard((old) => [...old].some(([m, h]) => active.get(m) !== h.reader) ? new Map([...old].filter(([m, h]) => active.get(m) === h.reader)) : old);
    for (const machine of targets) {
      const entry = machines.get(machine);
      if (active.has(machine) || (machine !== local && entry?.state !== 'up')) continue;
      let timer: ReturnType<typeof setTimeout>;
      const publish = (answer: Answer) => {
        if (active.get(machine) === reader) setHeard((old) => new Map(old).set(machine, { ...answer, reader }));
      };
      const slow = setTimeout(() => publish({ gap: 'slow' }), QUIET_MS);
      const reader: Reader = { request, generation: entry?.generation ?? 0, stop: () => { clearTimeout(timer); clearTimeout(slow); } };
      active.set(machine, reader);
      const read = async () => {
        const answer = await ask(ipc, scope, query, machine, entry?.capabilities);
        if (active.get(machine) !== reader) return;
        clearTimeout(slow);
        publish(answer);
        if (answer.gap === 'indexing') timer = setTimeout(() => void read(), 1000);
      };
      timer = setTimeout(() => void read(), 150);
    }
  }, [request, targets, local, machines, scope, query]);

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
    if (answer.hits) groups.push({ machine, hits: answer.hits });
    if (answer.rows) artifacts.push({ machine, rows: answer.rows });
    if (answer.gap === 'slow') searching = true;
    const missing = answer.hits?.some(({ appSessionId: id }) => !records.has(id) && !rows.has(id) && accessGone(id) === null);
    if (missing && (!answer.gap || answer.gap === 'place')) add('unlisted', name);
    else if (answer.gap && !(answer.gap === 'partial' && answer.hits?.length && !missing)) add(answer.gap, name);
  }
  for (const [gap, names] of gaps) {
    const where = new Intl.ListFormat('en').format(names);
    switch (gap) {
      case 'silent': lines.add(silentMachinesWords(names)); break;
      case 'slow': lines.add(`Still searching ${where}…`); break;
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
  return { groups, artifacts, searching, words: words && scope === 'all' ? `Artifacts · ${words}` : words };
}
