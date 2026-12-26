// A session's questions asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md),
// in its sheet's column above the sheet's own cards.
import { AskCard, type SheetHost } from '../../../../src/renderer/src/sheet';
import type { AsksStore, ShownAsk } from '../asks';

export function Asks({ store, asks, host }: { store: AsksStore; asks: readonly ShownAsk[]; host: SheetHost }) {
  return (
    <div data-asks="" className="flex min-w-0 flex-col gap-2 p-3 not-last:pb-0">
      {asks.map(({ ask, draft, standing }) => (
        <AskCard key={ask.id} ask={ask} draft={draft} standing={standing} host={host} onDraft={(next) => store.draft(ask.id, next)} onSend={() => store.send(ask.id)} onDismiss={() => store.dismiss(ask.id)} />
      ))}
    </div>
  );
}
