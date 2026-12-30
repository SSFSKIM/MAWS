// What a press on another machine stops there, or what goes on, in a question's row: each by the name this window has of it,
// from the id the machine gave, then the sentences beside it.
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf, bareOf, isAddress } from '@shared/machine/address';
import type { Named } from '@shared/machine/press';
import type { MachineRef } from '@shared/machine/ref';
import { displayTitle, listedTitle } from '../sessions/title';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import { MACHINE } from './copy';

export function StopsRow({ label, items, machine, more }: { label: string; items: readonly Named[]; machine: MachineRef; more: readonly string[] }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 border-t border-border py-2.5">
      <span className="pt-px text-ui-sm text-fg-muted">{label}</span>
      <div className="min-w-0">
        {items.length > 0 && (
          // a long list is moved through where it stands
          <ul aria-label={label} tabIndex={items.length > 7 ? 0 : undefined} className="m-0 max-h-[156px] list-none overflow-y-auto p-0 outline-focus focus-visible:outline-2">
            {items.map((item, at) => <li key={at} className="py-px text-fg-muted"><Item item={item} machine={machine} /></li>)}
          </ul>
        )}
        {more.map((words) => <p key={words} className={`m-0 text-fg-muted ${items.length > 0 ? 'mt-0.5 text-ui-sm' : 'py-px first:text-fg not-first:text-ui-sm'}`}>{words}</p>)}
      </div>
    </div>
  );
}

/** A name of the machine's, as this window has it; null: it isn't in any list here. */
const useName = (machine: MachineRef, session: string | undefined): { title: string; terminal: boolean } | null => {
  const id = session === undefined ? null : (addressOf(machine, session) as AppSessionId);
  const record = useSessions((s) => (id === null ? undefined : s.records.get(id)));
  const listed = useSessions((s) => (id === null ? undefined : s.listed.get(id)));
  return record === undefined && listed === undefined ? null : { title: record !== undefined ? displayTitle(record) : listedTitle(listed!), terminal: listed?.lane === 'A' };
};
const folderOf = (cwd: string): string => cwd.split('/').filter(Boolean).at(-1) ?? '/';

function Item({ item, machine }: { item: Named; machine: MachineRef }) {
  const session = useName(machine, item.session);
  const info = useTerminals((s) => (item.kind !== 'terminal' ? undefined : s.terminals.find((one) => one.machine === machine && one.ptyId !== null && (isAddress(one.ptyId) ? bareOf(one.ptyId) : one.ptyId) === item.terminal)));
  const [name, more] =
    item.kind === 'session' ? [session?.title ?? MACHINE.unlisted, session?.terminal === true ? MACHINE.inATerminal : null]
    : item.kind === 'page' ? [MACHINE.aPage, session === null ? null : MACHINE.pageOf(session.title)]
    : info?.title != null ? [info.title, MACHINE.terminalIn(folderOf(item.cwd))]
    : [MACHINE.aTerminal, MACHINE.terminalOf(folderOf(item.cwd), session?.title ?? (item.chat === undefined ? null : MACHINE.notStarted))];
  return <><span className="text-fg">{name}</span>{more !== null && (item.kind === 'page' ? `, ${more}` : ` ${more}`)}</>;
}
