// The small baseline: which slots, in what order, and what they say. Clocks, claims, load windows and
// attempt validity are X1's own (evidence.ts, rig-attestation.ts); there is no local control, so no excess
// or target is judged here. small-run.ts runs the slots on one Mac.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { attest, matchClaim, opened, pathOf, readRig, save, sidecar, slot } from './collection.ts';
import { readAttempt, requireEvidence, type Attempt } from './evidence.ts';
import { smallHeaderSchema } from './run.ts';
import { roundTripMs, smallAttempts, smallRoster, smallVersion } from './scenarios.ts';
import { diagnostics, stats, totals } from './score.ts';

// One attempt of every cell per round. The producer alternates and the route changes every other slot;
// rotating the four pairs (mod 4) and the five journeys (mod 5) together puts each cell at each of the
// round's 20 places exactly once over the 20 rounds, so drift on a machine is shared by every cell.
export function smallSchedule() {
  const journeys=[...new Set(smallRoster.map(c=>c.scene.id.split('/')[1]))];
  const pairs=[['A','direct'],['B','relay'],['A','relay'],['B','direct']];
  const turn=<T,>(list:T[],by:number)=>list.map((_,i)=>list[(i+by)%list.length]);
  return Array.from({length:smallAttempts},(_,ordinal)=>turn(journeys,ordinal).flatMap(name=>
    turn(pairs,ordinal).map(([owner,route])=>({key:`${owner}/${name}:macos/${route}/quick`,ordinal})))).flat();
}

/** What a run still owes: a claimed slot is never run again, whatever its claim came to. */
export const unclaimed=(dir:string,collection:string)=>
  smallSchedule().filter(({key,ordinal})=>!existsSync(sidecar(dir,slot(collection,key,ordinal))));

const interventions=['retries','stalls','flaps','disruptions','retypes','clicks'] as const;
const read=(file:string):unknown=>JSON.parse(readFileSync(file,'utf8'));
type Sidecar={valid?:boolean;window?:unknown;load?:{valid?:boolean};started?:boolean;quiet?:false;route?:string;cleanup?:string;beside?:string[];facts?:{reader?:string}[]};

// The writer's half, which X1's slots do not use. A finished attempt is on disk before the checks and the teardown after
// it can throw. One that did not succeed is the measurement: only its load window can still void it, and a paired
// window's host samples arrive only while the fixture channel is alive, so a lost channel stays a void. `beside` is the
// one-Mac runner's list of other runs' processes that were there when the slot began.
export function smallWitness(dir:string,s:ReturnType<typeof slot>,beside='[]') {
  const others=JSON.parse(beside) as string[];
  const facts:{started:boolean;quiet?:false;route?:string;cleanup?:'failed';beside?:string[]}={started:false,...(others.length>0 && {beside:others})};
  let failed=false;
  return {
    slot:{
      // On disk before the action, so a slot killed in its setup is not taken for one whose outcome was lost.
      started(){
        facts.started=true;
        writeFileSync(sidecar(dir,s),JSON.stringify({...read(sidecar(dir,s)) as object,...facts}));
      },
      witnessed(trials:{outcome:string;[more:string]:unknown}[],route:string|null){
        save(dir,s,trials);
        failed=trials.some(t=>t.outcome!=='ok');
        if (route) facts.route=route;
      },
    },
    failed:()=>failed,
    unquiet(){ facts.quiet=false; },
    unclean(){ facts.cleanup='failed'; },
    facts:()=>facts,
  };
}

function why(record:Sidecar,host:{target?:{valid?:boolean}}|null) {
  if (record.quiet===false) return 'no quiet admission';
  if (record.load?.valid===false) return 'load on the Mac';
  if (host && !host.target?.valid) return 'load on the host';
  return record.window ? 'evidence or cleanup refused' : 'stopped before the last observation';
}

/** How a slot of a one-Mac run ended. A fault is the harness's: neither the product's result nor the Mac's load. */
export function slotEnd(dir:string,s:ReturnType<typeof slot>) {
  if (!existsSync(sidecar(dir,s))) return {end:'refused before its claim',fault:true,refused:true,load:false,cleanup:false};
  const record=read(sidecar(dir,s)) as Sidecar;
  const cleanup=!!record.cleanup, unclean=cleanup && 'cleanup failed';
  if (record.valid!==true) {
    const reason=why(record,null);
    const load=['no quiet admission','load on the Mac'].includes(reason);
    return {end:['void: '+reason,unclean].filter(Boolean).join(', '),fault:!load,refused:false,load,cleanup};
  }
  const [{outcome}]=read(pathOf(dir,s)) as [{outcome:string}];
  return {end:[outcome,record.route,unclean].filter(Boolean).join(', '),fault:false,refused:false,load:false,cleanup};
}

const settings={
  isolated:'one Mac, simulated network: the app and its host share this Mac, a loopback hub and shaped loopback routes; not a two-machine result, and not a full X1 result',
  hardware:'two machines over their real routes; not a full X1 result',
  fixture:'made-up evidence',
};

export function smallReport(dir:string,raw:unknown) {
  const parsed=smallHeaderSchema.safeParse(raw);
  requireEvidence(parsed.success,'not a small baseline header');
  const header=parsed.data;
  const rig=readRig(dir,header);
  const pings=new Map<string,number[]>();
  const cells=smallRoster.map(cell=>{
    const run:Attempt[]=[], failed:{ordinal:number;outcome:string;reader?:string;route?:string;cleanup?:string}[]=[], missing:number[]=[];
    const invalid:{ordinal:number;reason:string;started:boolean|null;outcome:string|null;route?:string;violations:Record<string,number>}[]=[];
    const withheld:number[]=[], readers:string[]=[], beside:{ordinal:number;processes:string[]}[]=[];
    const switching=cell.scene.id.endsWith('/switch');
    for (let ordinal=0;ordinal<cell.count;ordinal++) {
      const s=slot(header.collection,cell.key,ordinal);
      const metadata=sidecar(dir,s);
      if (!existsSync(metadata)) {
        requireEvidence(!opened(dir,s),'attempt without its claim');
        missing.push(ordinal);
        continue;
      }
      const record=read(metadata) as Sidecar;
      const host=existsSync(metadata+'.target') ? read(metadata+'.target') as {target?:{valid?:boolean}} : null;
      matchClaim(s,header,rig,record);
      const trials=opened(dir,s) ? read(pathOf(dir,s)) as unknown[] : null;
      requireEvidence(!trials || trials.length===1,'bad attempt shard');
      const attempt=trials && readAttempt(cell,ordinal,trials[0],header.collection);
      requireEvidence(!attempt || header.kind!=='hardware' || !Object.values(attempt.hops).includes('standin'),'simulated hop');
      const {started,route,cleanup}=record;
      if (record.beside) beside.push({ordinal,processes:record.beside});
      requireEvidence(!route || (attempt && attempt.outcome!=='ok'),'failed route without its failed attempt');
      if (record.valid!==true) {
        invalid.push({ordinal,reason:why(record,host),started:started ?? null,outcome:attempt?.outcome ?? null,
          ...(route && {route}),violations:totals(attempt?.violations ?? [])});
        // It may have been a failure, and nothing says whether: unknown, unless the slot closed saying it never started.
        if (!attempt && started!==false) withheld.push(ordinal);
        continue;
      }
      attest(s,header,rig,record,host);
      requireEvidence(attempt,'valid claim without its attempt');
      run.push(attempt);
      const reader=record.facts?.find(f=>f.reader)?.reader ?? 'unknown';
      readers.push(reader);
      if (attempt.outcome!=='ok') failed.push({ordinal,outcome:attempt.outcome,...(switching && {reader}),...(route && {route}),...(cleanup && {cleanup})});
    }
    pings.set(cell.path,[...pings.get(cell.path) ?? [],...run.map(t=>t.rtt)]);
    const figures=(of:Attempt[])=>{
      const shown=of.length>0 && !withheld.length;
      return {
        metrics:Object.fromEntries((shown ? cell.scene.marks : []).map(name=>{
          const {n,p50,p95,worst}=stats(of.map(t=>t.elapsed[name]));
          return [name,{n,p50,p95NearWorst:p95,worst}];
        })),
        violations:totals(of.flatMap(t=>t.violations)),
        interventions:Object.fromEntries(interventions.map(name=>[name,of.reduce((sum,t)=>sum+t.interventions[name],0)])),
        ...(shown && {host:diagnostics(of,'host'),rtt:stats(of.map(t=>t.rtt)),wireBytes:stats(of.map(t=>t.wireBytes))}),
      };
    };
    // Whether the app still held the session it was switched back to, or had to subscribe again: two different
    // actions, so a cell that has both gives no figure over the two.
    const reader=totals(readers), sides=Object.keys(reader);
    const all:Partial<ReturnType<typeof figures>> & Pick<ReturnType<typeof figures>,'metrics'>=
      switching && sides.length>1 ? {metrics:{}} : figures(run);
    return {
      key:cell.key,planned:cell.count,measured:run.length,failed,invalid,missing,withheld,beside,
      ...(switching && {reader,sides:Object.fromEntries(sides.map(side=>[side,figures(run.filter((_,i)=>readers[i]===side))]))}),
      ...all,
    };
  });
  const paths=[...new Set(smallRoster.map(c=>c.path))];
  const count=(of:(c:typeof cells[number])=>number)=>cells.reduce((sum,c)=>sum+of(c),0);
  const planned=count(c=>c.planned), measured=count(c=>c.measured);
  return {
    run:smallVersion,
    setting:settings[header.kind],
    // Never one of X1's own verdicts: this is a selection of its cells, at half its attempts.
    verdict:measured<planned ? 'incomplete' : {hardware:'small-measured',isolated:'one-mac-simulated',fixture:'fixture'}[header.kind],
    p95:'nearest rank: the 19th of 20 attempts, so close to the worst run and not a tail estimate',
    failures:'a failed or timed-out attempt, its route\'s failure included, stays in n, charged at least 60 s; an invalid one is listed with what it saw and is in no figure; a cell with a started attempt of unknown outcome (withheld) shows no figure',
    // Each measured attempt's own median ping, taken just before its action, over what the shaper adds to a round trip.
    roundTrip:{addedMs:roundTripMs(paths[0]),measured:Object.fromEntries(paths.map(path=>[path,stats(pings.get(path) ?? [])]))},
    hub:header.hubSite,planned,measured,invalid:count(c=>c.invalid.length),missing:count(c=>c.missing.length),header,cells,
  };
}
