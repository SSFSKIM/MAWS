// One NativeRoute.pairedPipe at the initiating daemon, matched by the
// peer-rpc-preload in that same actor. No other traffic shares this meter.
import type { NativeRoute } from './route';
import { roster } from './scenarios';
import { attemptSchema } from './evidence';

export type RpcState = {ready:boolean;idle:boolean;calls:number;overlap:boolean;entryGapMs?:number};
export type RpcObserver = {
  ping():Promise<{carrier:'relay';rtt:number}>;
  read():RpcState | Promise<RpcState>;
  end():RpcState | Promise<RpcState>;
};

export function startPeerRpcMeter(route:NativeRoute, barrier:string, observer:RpcObserver) {
  const slot = /^[a-f0-9]{32}:([^#]+)#(0|[1-9]\d*)$/.exec(barrier);
  const cell = slot && roster.find(row=>row.key===slot[1]);
  if (!cell || cell.protocol!=='peer-rpc' || route.direct || cell.path!==route.path || Number(slot[2])>=cell.count)
    throw new Error('expected peer RPC relay barrier');
  const spawn = cell.scene.id==='peer/spawn';
  const busy = cell.scene.id.startsWith('peer/busy-');
  let sample:Awaited<ReturnType<NativeRoute['calibrate']>> | undefined;
  let started = false, ended = false;
  let from:NativeRoute['traffic'] | undefined;

  // A normal warm slot has exactly one setup spawn. A measured cold spawn
  // uses an independent control actor for calibration, never this subject.
  async function calibrate() {
    if (started || from || ended) throw new Error('repeated peer calibration');
    started = true;
    const state = await observer.read();
    if (route.revision!==1 || state.ready!==true || state.idle!==true || state.calls!==1 || state.overlap!==false)
      throw new Error('missing idle setup spawn');
    sample = await route.calibrate(barrier,()=>observer.ping());
  }

  // Capture at the invocation barrier, after starting any unrelated blocker.
  // The caller joins the cold control's sample and bounds its age to release.
  function read() {
    if (from || ended || (!sample && (started || !spawn || route.revision!==0)))
      throw new Error('invalid peer release');
    const probe = sample ? sample() : null;
    from = route.traffic;
    return probe;
  }

  async function end(receipt?:{outcome:string;retries:number}) {
    const to = route.traffic;
    ended = true;
    const {calls,overlap,ready,idle,entryGapMs} = await observer.end();
    if (busy && (entryGapMs===undefined || !Number.isSafeInteger(entryGapMs) || entryGapMs<0))
      throw new Error('missing peer entry interval');
    const control = spawn && !!sample;
    const base = spawn ? 1 : busy ? 3 : 2;
    const failed = receipt && receipt.outcome!=='ok';
    if (!from || overlap!==busy || !Number.isSafeInteger(calls) || calls<base || route.droppedBytes ||
        (receipt && (control || !attemptSchema.shape.outcome.safeParse(receipt.outcome).success ||
          !Number.isSafeInteger(receipt.retries) || receipt.retries<0)))
      throw new Error('unverified peer exchange');
    const up = to.up-from.up, down = to.down-from.down;
    // A sender retry counts a door request, which can fail before pool entry.
    // Preserve actual failure traffic (even a one-way request), not a pass:
    // every additional dial still needs a corresponding observed recovery.
    if (failed) {
      if (calls>base+receipt.retries || route.revision<1 || route.revision>2*(1+calls-base) ||
          up<0 || down<0 || up+down<=0)
        throw new Error('unverified failed peer invocation');
      return {wireBytes:up+down,calls,overlap,...(busy && {entryGapMs})};
    }
    // X2 verifies each recovery against the same operation. Every credited
    // exchange must have used this calibrated session, including the query.
    // With concurrent dispatch the foreground may finish before the blocker.
    if (ready!==true || (!busy && idle!==true) || route.revision!==1 || calls!==base+(receipt?.retries??0))
      throw new Error('unverified peer exchange');
    if (control ? up!==0 || down!==0 : up<=0 || down<=0)
      throw new Error('unverified peer traffic');
    return {wireBytes:up+down,calls,overlap,...(busy && {entryGapMs})};
  }

  return {calibrate,read,end};
}
