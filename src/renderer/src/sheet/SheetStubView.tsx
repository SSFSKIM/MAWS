// A sheet too large to send (the hosted store's H7, Z7, "The look" KS13, clause 11:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): its record is a stub of the store's, with a title and
// no model, so a consumer mounts this in the sheet's place, and it says so. Nothing on it can be acted on.
import type { StoreMachine } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';

export interface SheetStubViewProps {
  title: string;
  machine: StoreMachine;
}

export function SheetStubView({ title, machine }: SheetStubViewProps) {
  return (
    <section data-sheet-stub="" className="flex h-full min-h-0 flex-col bg-bg text-ui text-fg">
      <div className="p-3">
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-bg-raised p-3">
          <p className="m-0 font-medium [overflow-wrap:anywhere]">{title}</p>
          <p className="m-0 text-fg-muted">{SHEET_WORDS.store.stub(machine.name)}</p>
        </div>
      </div>
    </section>
  );
}
