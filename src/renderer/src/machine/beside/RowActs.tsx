// What a row of a machine's setup offers (RW10 G11, P2): the likeliest thing by its word, the others behind the three dots.
// Each opens the sheet that asks.
import { DropdownMenu } from 'radix-ui';
import type { Thing } from '@shared/customized/list';
import { MoreIcon } from '../../ui/icons';
import { ROW_ACT } from '../Folders';
import { CHANGE, type Act } from './change-words';

const plain = (label: string): string => label.replace('…', '');
export function RowActs({ acts, name, begin }: { acts: readonly Act[]; name: string; begin(thing: Thing): void }) {
  const [first, ...rest] = acts;
  if (first === undefined) return null;
  return (
    <>
      <button type="button" aria-label={`${plain(first.label)} ${name}`} className={ROW_ACT} onClick={() => begin(first.thing)}>{first.label}</button>
      {rest.length > 0 && (
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button type="button" aria-label={CHANGE.more(name)} className={`${ROW_ACT} inline-flex items-center`}><MoreIcon className="size-4" /></button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-32 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
              {rest.map(({ thing, label }) => <DropdownMenu.Item key={thing.do} onSelect={() => begin(thing)} className="flex h-7 cursor-default items-center rounded-sm px-2 outline-none data-[highlighted]:bg-bg-hover">{label}</DropdownMenu.Item>)}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </>
  );
}
