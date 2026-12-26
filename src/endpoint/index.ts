// The endpoint module's entry (docs/doperpowers/plans/2026-10-27-p5-o10-endpoint.md, Interfaces §F): the machine's one
// door to the outside, inside `mawsd`. Nothing outside src/endpoint/ imports anything here but this file (eslint.config.js).
import { Endpoint, type EndpointOptions, type FleetOptions, type InboxOptions, type MessageOptions, type QuestionOptions } from './endpoint';
import type { EnrollmentState } from './enroll';
import type { DelegatedInput } from './provision';

export type { Endpoint, EndpointOptions, FleetOptions, InboxOptions, MessageOptions, QuestionOptions }; // FleetOptions: Fleet View's kinds (FV2), which mawsd's fleet-seam.ts gives; QuestionOptions: the `question` kind (H4), mawsd's question-seam.ts; MessageOptions: the `message` kind (H5), mawsd's message-seam.ts
export type { DelegatedInput, EnrollmentState };
export type { EndpointModule, EndpointServices } from './services';
export type { CheckoutSource } from './sources';
export type { SheetBindingSource } from './targets'; // the question sheet's C6.1: mawsd's sheet-seam.ts
export type { SheetHoldings, SheetRetry, SheetWaiting, SheetWaitingSource } from './sheet-count'; // the question sheet's C6.3: mawsd's sheet-seam.ts
export type { SheetReach, SheetReachSink } from './sheet-reach'; // the question sheet's C6.4: mawsd's sheet-reach.ts
export type { EndpointStatus } from './status';
export type { DoorAnswer, DoorContext, KindAdmit, KindRead, KindStatus, PressTarget, StoreKind } from './store/kind'; // the hosted store (H2): a kind, which mawsd's store-seam.ts gives
export type { TaskStoreOptions } from '@shared/task-store/source'; // the hosted store (H3): the board kind's source and switch, which mawsd's task-store-seam.ts gives
export type { StoreTiming } from './store/timing';

export function createEndpoint(options?: EndpointOptions): Endpoint {
  return new Endpoint(options);
}

/**
 * Delegated enrollment (O14's provisioning code supplies `input`; P5 Decision Log 35) of a started endpoint: its state
 * and its ref are the endpoint's, which the code does not carry. `mawsd endpoint provision` is the same transaction,
 * the code read from its secret.
 */
export function enrollDelegated(input: DelegatedInput, endpoint: Endpoint): Promise<EnrollmentState> {
  return endpoint.enrollDelegated(input);
}
