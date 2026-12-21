// The toolbar's permission mode (C7 execution document, "Composer frame" Mode): the engine's effective mode, a warning
// glyph with the refusal in words when one is set, and M5's `ModeMenu` in a popover (W2: at the toolbar's left, so it
// opens from its start). W3: never a printed "default" for a mode nothing knows yet; MAWS's own default is auto. P5 O9:
// where nothing reports the mode (`unreported`, a terminal session), the chip names no mode, only "Mode", with why;
// where the session reported it (`reportedAt`, sminos 1.27.14), its title says how long ago.
// ⇧Tab's cycle is the Composer's (`composer.cycleMode`, delivered inside the editor). UX wave U4a M5 (decision 21): the
// menu's open state is the composer store's, as the model chip's is, so ⇧⌘M opens it from the app's one handler; it closes
// as the draft hides (a docked card) and with its composer.
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels';
import { Popover } from 'radix-ui';
import { Tip } from '../../ui/tip';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { ModeMenu, modeReported, MODE_REFUSAL_WORDS, type ModeBinding } from '../../statusline';
import { ChevronDownIcon } from '../../ui/icons';
import { Mark } from '../../ui/Mark';
import { POPOVER_TICK_MS } from '../../statusline/use-now';
import { closeModeMenu, requestModeMenu, useComposerStore } from '../../stores/composer';
import { CHIP, POPOVER } from './chip-style';
import { keyboardTaken } from './close-focus';
import { useDraftShown } from './draft-shown';

// The clock a reported mode's age reads against: read again as a report arrives, and every 30 s while one is shown.
function useReportClock(at: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === undefined) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, POPOVER_TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [at]);
  return now;
}

export function ModeChip({ appSessionId, binding, onOpen }: { appSessionId: AppSessionId; binding: ModeBinding; onOpen?(): void }) {
  const requested = useComposerStore((s) => s.modeMenus.has(appSessionId));
  const shown = useDraftShown();
  useEffect(() => () => closeModeMenu(appSessionId), [appSessionId]); // a menu never outlives its composer
  useEffect(() => {
    if (!shown) closeModeMenu(appSessionId);
  }, [shown, appSessionId]);
  // an open menu reads the engine's models (the composer's `onOpen`), however it was opened
  const opened = useRef(onOpen);
  useLayoutEffect(() => void (opened.current = onOpen));
  useEffect(() => {
    if (requested) opened.current?.();
  }, [requested]);
  const open = requested && shown;
  const setOpen = (next: boolean) => (next ? requestModeMenu(appSessionId) : closeModeMenu(appSessionId));
  const now = useReportClock(binding.reportedAt);
  const refusal = binding.refusal ? MODE_REFUSAL_WORDS[binding.refusal] : null;
  const mode = binding.unreported ? null : PERMISSION_MODE_LABELS[binding.value ?? 'auto'];
  const reported = binding.reportedAt === undefined ? null : modeReported(binding.reportedAt, now);
  const why = [reported, binding.disabled].filter((part) => part !== null).join(' · ') || null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {/* board ticket 815: the refusal, else when the mode was reported and why it is changed elsewhere, is the chip's
          tooltip, which keyboard focus opens; what the name does not say is its description */}
      <Tip content={refusal ?? why} description={refusal ? null : why}>
        <Popover.Trigger aria-label={mode === null ? 'Permission mode not reported' : `Permission mode ${mode}${refusal ? ` · ${refusal}` : ''}`} className={`${CHIP} shrink-0`}>
          <Mark className={refusal ? 'size-4.5 text-warning' : 'size-4.5'}>
            <path d="M10 1.8C8.1 3 5.9 3.9 3.2 4.4v4.4c0 4.8 3 7.5 6.8 9.4 3.8-1.9 6.8-4.6 6.8-9.4V4.4C14.1 3.9 11.9 3 10 1.8Z" />
            {refusal ? (
              <path d="M10 6.1v3.6m0 3.1v.01" strokeWidth="2" />
            ) : (
              <path d="M10 1.8C8.1 3 5.9 3.9 3.2 4.4v4.4c0 4.8 3 7.5 6.8 9.4Z" stroke="none" fill="currentColor" opacity=".22" />
            )}
          </Mark>
          <span className="truncate">{mode ?? 'Mode'}</span>
          <ChevronDownIcon className="size-3.5" />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content aria-label="Permission mode" side="top" align="start" sideOffset={6} collisionPadding={8} onCloseAutoFocus={(event) => { if (keyboardTaken()) event.preventDefault(); }} className={`${POPOVER} w-72`}>
          <ModeMenu binding={binding} onDone={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
