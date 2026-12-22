import { attemptSchema, readAttempt, requireEvidence } from './evidence.ts';
import type { peerSlot } from './collection.ts';
import { fixture } from './x2.ts';

interface Controller {
  ask(op:string,input:Record<string,unknown>):Promise<Record<string,unknown>>;
  close():Promise<void>;
  admit():Promise<void>;
  endLoad():void;
}

export async function localTrial({collection,cell,ordinal}:ReturnType<typeof peerSlot>, pipe:Controller) {
  const barrier=collection+':'+cell.key+'#'+ordinal;
  try {
    requireEvidence(cell.sender==='peer' && cell.path==='local','expected local peer control');
    const armed=await pipe.ask('arm',{barrier,version:fixture});
    requireEvidence(armed.version===fixture && armed.barrier===barrier && armed.ready===true,'peer setup did not bind this slot');
    await pipe.admit();
    // The guard brackets the peer's work. Neither pipe latency nor the Mac
    // clock supplies a sender mark. A timed-out action still owes a trial.
    let reply;
    try { reply=await pipe.ask('trigger',{barrier}); }
    finally { pipe.endLoad(); }
    const attempt=attemptSchema.safeParse(reply.trial);
    requireEvidence(attempt.success,'invalid local peer result');
    const evidence=readAttempt(cell,ordinal,attempt.data,collection);
    requireEvidence(!Object.values(evidence.hops).includes('standin'),'simulated local peer');
    return attempt.data;
  } finally { await pipe.close(); }
}
