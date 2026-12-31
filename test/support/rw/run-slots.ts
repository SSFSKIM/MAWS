// Runs attempts one after another on a Mac, each a process of its own that may die: which may still start, and when to stop.
import { QUIET_LOAD_BELOW, QUIET_READ_EVERY_MS } from '../../../e2e/support/quiet.ts';

export const timeLimit = 'time limit'; // the one `stop` that is nobody's fault

type Work = {key:string;ordinal:number};
type End={line:string;fault:boolean;refused:boolean;load:boolean;cleanup:boolean};

/**
 * Runs the slots there is time for. Exit 0 when they are done or the time is up, 1 for the harness, 3 for the Mac's load.
 * `stop` says why it ended before the last of them, or right after it for a reason that bars whatever would come next.
 * Calls in the same run share `streak`: a new time budget is not a result between two lost slots.
 */
export async function runSlots(work:Work[],{minutes,slot,run,clear,say,now,sleep,load,streak={fault:0,load:0}}:{
  minutes:number;slot:number;run:(item:Work)=>Promise<End>;clear:()=>Promise<{ended:string[];left:string[]}>;say:(line:string)=>void;
  now:()=>number;sleep:(ms:number)=>Promise<void>;load:()=>number;streak?:{fault:number;load:number};
}):Promise<{faults:number;exit:number;stop?:string}> {
  const last=now()+(minutes-slot)*60_000; // the last moment a slot may start
  let faults=0;
  const stopped=(exit:number,why:string,rest:number)=>{
    say('stopped: '+why+'; '+rest+' '+(rest===1 ? 'slot' : 'slots')+' of this call not started');
    return {faults,exit,stop:why};
  };
  // What the last slot started is gone before the next one, or the call ends here: another call's slot too, if it was killed.
  const leftover=async()=>{
    const {ended,left}=await clear();
    if (ended.length) say('ended what the last slot left running: '+ended.join('; '));
    return left.join('; ');
  };
  let left=await leftover(), stop:string|undefined;
  if (left) return stopped(1,'still running from the last slot: '+left,work.length);
  for (const [i,item] of work.entries()) {
    const rest=work.length-i;
    if (now()>last) {
      say('time limit: '+rest+' slots of this call not started');
      stop=timeLimit;
      break;
    }
    // Before the claim, while waiting costs no slot. One quiet read is enough: the slot's own admission is still the rule.
    for (let first=true;load()>=QUIET_LOAD_BELOW;first=false) {
      if (now()+QUIET_READ_EVERY_MS>last) return stopped(3,'the Mac stayed loaded (load '+load()+') for the time this call had',rest);
      if (first) say('waiting for quiet: load '+load());
      await sleep(QUIET_READ_EVERY_MS);
    }
    const end=await run(item);
    say(end.line);
    if (end.fault) { faults++; streak.fault++; }
    else if (end.load) streak.load++;
    else streak.fault=streak.load=0;
    left=await leftover();
    if (left) return stopped(1,'still running from the last slot: '+left,rest-1);
    if (end.cleanup) return stopped(1,'that slot\'s cleanup failed',rest-1);
    if (end.refused) { stop='refused'; break; } // so would every later one be, and none has been used up
    if (streak.fault===2) return stopped(1,'two harness faults in a row',rest-1);
    if (streak.load===2) return stopped(3,'the Mac was too loaded for two slots in a row',rest-1);
  }
  return {faults,exit:faults ? 1 : 0,...(stop && {stop})};
}
