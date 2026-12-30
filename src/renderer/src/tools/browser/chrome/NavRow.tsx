// E4a (Task 3.3): the chrome's second row (Design §4 "Navigation row"): Back, Forward, Reload (Stop while the page
// loads), the address field, (cua #90) the extensions action bar, the partition pill (cua #90: with its profile
// popover), the control slot, later children's
// extras (E4d's Comment toggle), and the overflow menu. While the page loads a thin bar runs along the row's foot, as Codex's toolbar shows it; it sits
// over the row's border, so the row keeps its height. U12a: before the overflow menu, the device size's chip while one is on.
// RW9 F7: no pill beside a page of another machine, whose cookies are that machine's own and no profile's
// (src/main/browser/machine-storage.ts); the tab says whose page it is.
// The word cut (T452): beside it, before it, the zoom's chip while the page is not at 100%.
import { useState, type RefObject } from 'react';
import { DEFAULT_PARTITION, type BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { IconButton } from '../../../app/IconButton';
import { ipc } from '../../../ipc/client';
import { navigate } from '../actions';
import { BROWSER_COPY } from '../copy';
import { useChromeExtras } from '../extras';
import { whoseLocalhost } from '../forward';
import { BackIcon, CloseIcon, ForwardIcon, ReloadIcon } from '../icons';
import { ActionBar } from './ActionBar';
import { AddressField } from './AddressField';
import { ControlSlot } from './ControlSlot';
import { OverflowMenu } from './OverflowMenu';
import { PartitionPill } from './PartitionPill';
import { ViewportChip } from './ViewportChip'; // U12a
import { ZoomChip } from './ZoomChip'; // the word cut
import type { Room } from '../viewport'; // U12a

export interface NavRowProps {
  appSessionId: AppSessionId;
  surface: 'panel' | 'main';
  tab: BrowserTab | null;
  addressRef: RefObject<HTMLInputElement | null>;
  owns: boolean;
  room: Room | null; // U12a: the room of this chrome's pane while it holds the view
  onFind(): void;
}

export function NavRow({ appSessionId, surface, tab, addressRef, owns, room, onFind }: NavRowProps) {
  const extras = useChromeExtras();
  const loading = tab?.loading ?? false;
  // cua #90: the address field's slot, whose width folds the action bar; held in state (a callback ref), since the field
  // swaps its root element between an internal tab's and a page's, and the bar must measure the one on screen
  const [addressBox, setAddressBox] = useState<HTMLDivElement | null>(null);
  return (
    <div data-browser-nav="" className="relative flex h-9 shrink-0 items-center gap-0.5 px-1">
      <IconButton label={BROWSER_COPY.back} unavailable={tab?.canGoBack ? null : BROWSER_COPY.noBack} onClick={() => tab && navigate(tab.tabId, 'back')}>
        <BackIcon />
      </IconButton>
      <IconButton label={BROWSER_COPY.forward} unavailable={tab?.canGoForward ? null : BROWSER_COPY.noForward} onClick={() => tab && navigate(tab.tabId, 'forward')}>
        <ForwardIcon />
      </IconButton>
      {loading ? (
        <IconButton label={BROWSER_COPY.stop} onClick={() => tab && navigate(tab.tabId, 'stop')}>
          <CloseIcon />
        </IconButton>
      ) : (
        <IconButton label={BROWSER_COPY.reloadPage} unavailable={!tab || tab.url === '' ? BROWSER_COPY.noReload : null} onClick={() => tab && navigate(tab.tabId, 'reload')}>
          <ReloadIcon />
        </IconButton>
      )}
      <AddressField appSessionId={appSessionId} surface={surface} tab={tab} inputRef={addressRef} boxRef={setAddressBox} />
      {tab && <ActionBar tab={tab} addressBox={addressBox} /> /* cua #90 */}
      {(tab === null || whoseLocalhost(tab, ipc.localMachine) === null) && <PartitionPill appSessionId={appSessionId} surface={surface} partition={tab?.partition ?? DEFAULT_PARTITION} />}
      {tab?.control === 'agent' && <ControlSlot tab={tab} />}
      {tab && extras.map((Extra, index) => <Extra key={index} tab={tab} appSessionId={appSessionId} surface={surface} />)}
      {tab && <ZoomChip tab={tab} owns={owns} /> /* drawn while not at 100%, or while its steps are open */}
      {tab && room && <ViewportChip tab={tab} room={room} />}
      <OverflowMenu appSessionId={appSessionId} surface={surface} tab={tab} owns={owns} room={room} onFind={onFind} />
      {loading && (
        <div aria-hidden data-browser-loading="" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
          <div className="size-full animate-pulse bg-accent motion-reduce:animate-none" />
        </div>
      )}
    </div>
  );
}
