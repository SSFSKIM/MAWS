// How long an enrollment's two hub steps may take (P5 O10, O11 M3; board ticket 934's A28,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md). A module with no import of its own, so `mawsd enroll`'s
// command line (src/mawsd/cli.ts), which never loads the endpoint module, waits for the very budgets the endpoint
// (src/endpoint/enroll.ts, hub-http.ts) works within.

/** How long a redemption answered `busy` or `mint-failed` is retried: from 2 s, doubling, within 60 s in all. */
export const REDEEM_BUDGET_MS = 60_000;

/** How long a request with a credential minted moments ago is retried while Access refuses it at its edge. */
export const ADMIT_MS = 90_000;
