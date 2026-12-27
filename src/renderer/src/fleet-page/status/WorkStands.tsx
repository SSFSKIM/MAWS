// Where a session's work stands (docs/doperpowers/specs/2026-12-27-fleet-page-design.md): what it last told sminos of
// itself, or what was written for the person when they asked, whichever is newer. It is written on a press and never
// otherwise; one that is under way or failed says so on every drawing of the session, also after a look at another.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { useNow } from '../../app/use-now';
import { ipc } from '../../ipc/client';
import { ageOf } from '../../task-board/words';
import { PlainMessage } from '../../transcript/view/markdown/PlainMessage';
import { QuietSpinner } from '../../ui/spinner';
import { BLOCKS } from '../blocks/copy';
import { applyWritten, useFleet } from '../store';
import { SIDE } from './copy';
import { Part } from './Part';

type Writing = 'writing' | { failed: string };
const useWriting = create<{ of: ReadonlyMap<AppSessionId, Writing> }>(() => ({ of: new Map() }));
const note = (id: AppSessionId, is: Writing | null): void => useWriting.setState(({ of }) => {
  const next = new Map(of);
  if (is === null) next.delete(id);
  else next.set(id, is);
  return { of: next };
});

async function write(id: AppSessionId): Promise<void> {
  if (useWriting.getState().of.get(id) === 'writing') return;
  note(id, 'writing');
  const answer = await ipc.invoke('fleet.write', { appSessionId: id }).catch((error: unknown) => ({ ok: false as const, error: { message: error instanceof Error ? error.message : '' } }));
  if (!answer.ok) return note(id, { failed: answer.error.message });
  if (!answer.value.ok) return note(id, { failed: answer.value.why });
  applyWritten(answer.value.written);
  note(id, null);
}

const time = (at: string | null | undefined): number => (at == null ? Number.NEGATIVE_INFINITY : Date.parse(at));

export function WorkStands({ id }: { id: AppSessionId }) {
  const words = useFleet((s) => s.sessions.get(id)?.words ?? null);
  const written = useFleet((s) => s.written.get(id) ?? null);
  const state = useWriting((s) => s.of.get(id) ?? null);
  const now = useNow();
  const told = words !== null && (words.doing !== '' || words.made !== '' || words.next !== '');
  const newer = written !== null && (!told || time(written.at) > time(words.at)) ? written : null;
  const local = machineOf(id) === ipc.localMachine; // only here is there a conversation to read
  const when = newer !== null ? SIDE.written(ageOf(newer.at, now)) : !told ? null : words.at === null ? SIDE.own : SIDE.said(ageOf(words.at, now));
  if (!local && !told && newer === null && (words === null || words.charge === '')) return null;
  return (
    <Part title={SIDE.stands} beside={when} act={local && state !== 'writing' && (
      <button type="button" onClick={() => void write(id)} className="cursor-default rounded-sm font-normal text-fg-muted outline-focus hover:text-fg focus-visible:outline-2">{newer !== null || told ? SIDE.again : SIDE.write}</button>
    )}>
      {state === 'writing' && <p className="m-0 mb-2"><QuietSpinner label={SIDE.writing} /></p>}
      {state !== null && state !== 'writing' && <p role="alert" className="m-0 mb-2 text-ui-sm text-danger [overflow-wrap:anywhere]">{SIDE.failed(state.failed)}</p>}
      {newer !== null ? (
        <div data-work-written="" className="text-ui text-fg"><PlainMessage text={newer.text} diagrams={false} /></div>
      ) : told ? (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-[5px] text-ui">
          {([[BLOCKS.doing, words.doing], [BLOCKS.made, words.made], [BLOCKS.next, words.next]] as const).map(([word, text]) => text !== '' && (
            <div key={word} className="contents"><dt className="text-fg-faint">{word}</dt><dd className="m-0 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{text}</dd></div>
          ))}
        </dl>
      ) : (
        state !== 'writing' && <p className="m-0 text-ui text-fg-muted [overflow-wrap:anywhere]">{words !== null && words.charge !== '' ? words.charge : SIDE.nothing}</p>
      )}
    </Part>
  );
}
