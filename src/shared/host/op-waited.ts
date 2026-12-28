// A waited message's wake goes only from the endpoint to its own services. The words stay at the endpoint.
// The endpoint prepares its last look asynchronously and gives the launch step a synchronous decision.
import type { AppSessionId } from '../graph/ids';
import type { Waited, WaitedWhy } from '../sessions/waited';

export type WaitedLook = () => Promise<() => WaitedWhy | null>;
// An already ready engine needs just the service's check for a start still in flight.
export type WakeWaited = (id: AppSessionId, engineSessionId: string, wait: Pick<Waited, 'point' | 'until'> | 'ready', look: WaitedLook) => Promise<WaitedWhy | null>;
