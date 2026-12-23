// What the session's mods pinned with `$.ui.status`, in the row under the message box (mod client repair, U3): one quiet
// line, the newest, `+N` for the rest; the press lists them all. It takes only the room the row has left, and with too
// little for words shows their count alone. It stays while the session rests, as the last engine's mods left it.
import { Popover } from 'radix-ui';
import { useEffect, useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { readable, useWhileShown } from '../../app/shown';
import { useSurfaceLive } from '../../engine-surface';
import { seedStatus, statusLines, useModSaid } from '../../engine-surface/mod-said';
import { useTranscriptStore } from '../../stores/transcript';
import { Tip } from '../../ui/tip';
import { MOD_STATUS } from '../copy';
import { focusPopoverItself, POPOVER } from './chip-style';
import { useOpenWhileShown } from './draft-shown';

const transcriptStore = readable(useTranscriptStore);
const saidStore = readable(useModSaid);

export function PluginStatusLine({ appSessionId }: { appSessionId: AppSessionId }) {
  const live = useSurfaceLive(appSessionId);
  const read = useWhileShown(transcriptStore, (s) => s.entries[appSessionId]?.state.pluginStatus);
  useEffect(() => {
    if (live && read) seedStatus(appSessionId, read);
  }, [appSessionId, live, read]);
  const said = useWhileShown(saidStore, (s) => s.get(appSessionId));
  const lines = useMemo(() => statusLines(said), [said]);
  const [open, setOpen] = useOpenWhileShown();
  const [first] = lines;
  if (first === undefined) return null;
  const name = MOD_STATUS.name(first.plugin, first.text, lines.length - 1);
  return (
    <div data-plugin-status="" className="@container flex min-w-8 flex-1 basis-0 justify-end">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tip content={`${first.plugin} ${first.text}`}><Popover.Trigger aria-label={name} className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-ui-sm text-fg-faint outline-accent hover:bg-bg-hover hover:text-fg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 data-[state=open]:bg-bg-active">
          <span data-line="" className="hidden min-w-0 truncate @min-[9rem]:block"><span className="text-fg-muted">{first.plugin}</span> {first.text}</span>
          {lines.length > 1 && <span data-more="" className="hidden shrink-0 tabular-nums @min-[9rem]:block">+{lines.length - 1}</span>}
          <span data-count="" className="shrink-0 tabular-nums @min-[9rem]:hidden">{lines.length}</span>
        </Popover.Trigger></Tip>
        <Popover.Portal>
          <Popover.Content aria-label={MOD_STATUS.list} side="top" align="end" sideOffset={6} collisionPadding={8} onOpenAutoFocus={focusPopoverItself} className={`${POPOVER} w-80 outline-none`}>
            <ul aria-label={MOD_STATUS.list} className="m-0 flex list-none flex-col gap-1 p-1">
              {lines.map(({ plugin, text }) => (
                <li key={plugin} data-plugin={plugin} className="text-ui-sm break-words whitespace-pre-line text-fg-muted">
                  <span className="text-fg">{plugin}</span> {text}
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
