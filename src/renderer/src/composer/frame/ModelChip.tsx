// The model label opens the catalogue directly. /effort and /fast are still direct routes to their controls.
// Only a reported model is confirmed: keep the request marked until the engine catches up.
import { ChevronDownIcon } from '../../app/IconButton';
import { keyboardTaken } from './close-focus';
import { Popover } from 'radix-ui';
import { Tip } from '../../ui/tip';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useMachineModels } from '../../stores/lane-a';
import { closeChipWidget, requestChipWidget, useComposerStore } from '../../stores/composer';
import { SELECTOR } from '../../widgets/copy';
import { slashWidget, useRegisteredWidgets } from '../mentions/widgets';
import type { ModelBinding } from './bindings';
import { CHIP } from './chip-style';
import { useDraftShown } from './draft-shown';

// The tooltip: the row's whole display name and the alias ("GLM 5.3 (OpenRouter) · glm-5.3"), once where they are one.
const tooltipOf = ({ name }: ModelBinding): string => (name === null ? 'Model and effort' : name.alias === null || name.alias === name.display ? name.display : `${name.display} · ${name.alias}`);

const chipWidget = (name: string) => {
  const widget = slashWidget(name);
  return widget?.placement === 'modelChip' ? widget : null;
};

export function ModelChip({ appSessionId, binding, onOpen, onClosed }: { appSessionId: AppSessionId; binding: ModelBinding; onOpen?(): void; onClosed?(): void }) {
  useRegisteredWidgets(); // the chip opens once C11's registrations land
  useMachineModels(appSessionId); // a terminal session's names are its machine's
  const open = useComposerStore((s) => s.chipWidgets.get(appSessionId) ?? null);
  const nonce = open?.nonce ?? null;
  // an open menu reads the engine's models (the composer's `onOpen`), however it was opened
  const opened = useRef(onOpen);
  useLayoutEffect(() => void (opened.current = onOpen));
  useEffect(() => {
    if (nonce !== null) opened.current?.();
  }, [nonce]);
  useEffect(() => () => closeChipWidget(appSessionId), [appSessionId]); // a menu never outlives its composer
  const shown = useDraftShown(); // nor its draft: a docked card hiding the toolbar closes it (draft-shown.ts)
  useEffect(() => {
    if (!shown) closeChipWidget(appSessionId);
  }, [shown, appSessionId]);

  const Widget = open ? chipWidget(open.name)?.component : undefined;
  const muted = [binding.name?.fast ? 'Fast' : null, binding.name?.effort ?? null].filter((part) => part !== null).join(' ');
  return (
    <Popover.Root
      open={shown && open !== null && Widget !== undefined}
      onOpenChange={(next) => {
        if (!next) closeChipWidget(appSessionId);
        else if (chipWidget('model')) requestChipWidget(appSessionId, 'model', '');
      }}
    >
      {/* board ticket 815: why it can't change, else the whole name and the alias, is the chip's tooltip, which keyboard
          focus opens, and its description */}
      <Tip content={binding.disabled ?? tooltipOf(binding)} description={binding.disabled ?? tooltipOf(binding)}>
        <Popover.Trigger aria-label={`Model ${binding.label}${binding.requested ? `, ${SELECTOR.setting}` : ''}`} className={CHIP}>
          <span className="truncate font-medium text-fg">{binding.name?.name ?? binding.label}</span>
          {muted !== '' && <span className="min-w-0 truncate text-fg-muted">{muted}</span>}
          {binding.requested && (
            <span aria-hidden className="shrink-0 text-fg-faint">
              {SELECTOR.setting}
            </span>
          )}
          <ChevronDownIcon className="size-3.5" />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content
          aria-label="Model and effort"
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!keyboardTaken()) onClosed?.(); // a menu opened from this one keeps the keyboard (close-focus.ts)
          }}
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[var(--radix-popover-content-available-width)] overflow-y-auto rounded-lg border border-border bg-bg-overlay text-ui text-fg shadow-float"
        >
          {open && Widget && <Widget key={`${open.name}:${open.nonce}`} appSessionId={appSessionId} args={open.args} close={() => closeChipWidget(appSessionId)} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
