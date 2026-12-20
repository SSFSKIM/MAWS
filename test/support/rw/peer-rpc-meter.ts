// One NativeRoute.pairedPipe at the initiating daemon, matched by the
// peer-rpc-preload in that same actor. No other traffic shares this meter.
import type { NativeRoute } from './route';
import { roster } from './scenarios';

export type RpcState = {ready:boolean;idle:boolean;calls:number;overlap:boolean};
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
    from = route.traffic;
    return sample ? sample() : null;
  }

  async function end() {
    const to = route.traffic;
    ended = true;
    const {calls,overlap,ready,idle} = await observer.end();
    // With concurrent dispatch the foreground may finish before the blocker.
    if (!from || ready!==true || (!busy && idle!==true) || route.revision!==1 || route.droppedBytes ||
        calls!==(spawn?1:busy?3:2) || overlap!==busy)
      throw new Error('unverified peer exchange');
    const up = to.up-from.up, down = to.down-from.down;
    if (spawn && sample ? up!==0 || down!==0 : up<=0 || down<=0)
      throw new Error('unverified peer traffic');
    return {wireBytes:up+down,calls,overlap};
  }

  return {calibrate,read,end};
}
