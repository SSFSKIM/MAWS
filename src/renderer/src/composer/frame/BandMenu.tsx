// The band's own small menu (the mod client repair, U4): hides one mod's row of it, with a way back in the toast that says
// so and, for as long as one is hidden, in the "+" menu.
import { DropdownMenu } from 'radix-ui';
import type { SiteAnswer } from '../../engine-surface';
import { toast } from '../../stores/notices';
import { MoreIcon, PanelIcon } from '../../ui/icons';
import { BAND_MENU } from '../copy';
import { bandRows, hideRows, useHiddenRows } from './band-rows';

const ITEM = 'flex min-h-(--row-h) cursor-default items-center gap-2.5 rounded-sm px-2 py-1.25 outline-none select-none data-highlighted:bg-bg-hover';

function hide(mods: readonly string[]): void {
  hideRows(mods, true);
  toast({ id: `band-hidden:${mods.join()}`, level: 'info', text: BAND_MENU.hidden(mods.join(', ')), actions: [{ label: BAND_MENU.undo, run: () => hideRows(mods, false) }], dismissible: true });
}

export function BandMenu({ answer }: { answer: SiteAnswer }) {
  const hidden = useHiddenRows((s) => s.mods);
  const owners = [...new Map(bandRows(answer).map(({ mods }) => [mods.join('\n'), mods])).values()].filter((mods) => mods.some((mod) => !hidden.includes(mod)));
  if (owners.length === 0) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger aria-label={BAND_MENU.name} data-on-hover="" className="absolute top-1 right-1 inline-flex size-6 items-center justify-center rounded-sm bg-bg-raised text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[state=open]:opacity-100!">
        <MoreIcon className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" side="top" sideOffset={4} collisionPadding={8} className="z-50 max-w-80 min-w-40 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float">
          {owners.map((mods) => (
            <DropdownMenu.Item key={mods.join()} onSelect={() => hide(mods)} className={ITEM}>
              <span className="min-w-0 break-words">{BAND_MENU.hide(mods.join(', '))}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** In the "+" menu, a row for each mod hidden from the band; none where none is. */
export function HiddenBandItems() {
  const hidden = useHiddenRows((s) => s.mods);
  return hidden.map((mod) => (
    <DropdownMenu.Item key={mod} onSelect={() => hideRows([mod], false)} className={ITEM}>
      <PanelIcon />
      <span className="min-w-0 truncate">{BAND_MENU.show(mod)}</span>
    </DropdownMenu.Item>
  ));
}
