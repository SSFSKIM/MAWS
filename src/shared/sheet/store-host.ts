// What the sheet's components run for a store's host (the hosted store's H7, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet"). It is bundled with the components, so
// it imports the protocol package as types alone (test/support/protocol-guard.test.ts); what a host runs to read a
// copy is `./store.ts`.

/** S16: what a sheet drew of the body its model was made from, handed back with a Send. Every bound a press signs is
 *  read from it, never from the copy as it is at the moment of signing: the keeper, its generation, and each open
 *  question's revision and digest, by question id. */
export type SheetShown = { keeper: string; keeperGen: number; questions: Readonly<Record<string, { revision: number; digest: string }>> };
