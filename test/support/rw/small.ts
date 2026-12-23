// The small baseline: which slots, in what order, and what they say. Clocks, claims, load windows and
// attempt validity are X1's own (evidence.ts, rig-attestation.ts); there is no local control, so no excess
// or target is judged here.
import { existsSync, readFileSync } from 'node:fs';
import { attest, matchClaim, opened, pathOf, readRig, save, sidecar, slot } from './collection.ts';
import { readAttempt, requireEvidence, type Attempt } from './evidence.ts';
import { smallHeaderSchema } from './run.ts';
import { smallAttempts, smallRoster, smallVersion } from './scenarios.ts';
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

const interventions=['retries','stalls','flaps','disruptions','retypes','clicks'] as const;
const read=(file:string):unknown=>JSON.parse(readFileSync(file,'utf8'));
type Sidecar={valid?:boolean;window?:unknown;load?:{valid?:boolean};started?:boolean;route?:string;cleanup?:string};

// The writer's half, which X1's slots do not use. A finished attempt is on disk before the checks and the teardown after
// it can throw. One whose route failed is the measurement: only its load window can still void it, and that window's
// host samples arrive only while the fixture channel is alive, so a lost channel stays a void.
export function smallWitness(dir:string,s:ReturnType<typeof slot>) {
  const facts:{started:boolean;route?:string;cleanup?:'failed'}={started:false};
  return {
    slot:{
      started(){ facts.started=true; },
      witnessed(trials:unknown[],route:string|null){ save(dir,s,trials); if (route) facts.route=route; },
    },
    routeFailed:()=>facts.route!==undefined,
    unclean(){ facts.cleanup='failed'; },
    facts:()=>facts,
  };
}

function why(record:Sidecar,host:{target?:{valid?:boolean}}|null) {
  if (record.load?.valid===false) return 'load on the Mac';
  if (host && !host.target?.valid) return 'load on the host';
  return record.window ? 'evidence or cleanup refused' : 'stopped before the last observation';
}

export function smallReport(dir:string,raw:unknown) {
  const parsed=smallHeaderSchema.safeParse(raw);
  requireEvidence(parsed.success,'not a small baseline header');
  const header=parsed.data;
  const rig=readRig(dir,header);
  const cells=smallRoster.map(cell=>{
    const run:Attempt[]=[], failed:{ordinal:number;outcome:string;route?:string;cleanup?:string}[]=[], missing:number[]=[];
    const invalid:{ordinal:number;reason:string;started:boolean|null;outcome:string|null;route?:string;violations:Record<string,number>}[]=[];
    const withheld:number[]=[];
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
      if (attempt.outcome!=='ok') failed.push({ordinal,outcome:attempt.outcome,...(route && {route}),...(cleanup && {cleanup})});
    }
    const shown=run.length>0 && !withheld.length;
    return {
      key:cell.key,planned:cell.count,measured:run.length,failed,invalid,missing,withheld,
      metrics:Object.fromEntries((shown ? cell.scene.marks : []).map(name=>{
        const {n,p50,p95,worst}=stats(run.map(t=>t.elapsed[name]));
        return [name,{n,p50,p95NearWorst:p95,worst}];
      })),
      violations:totals(run.flatMap(t=>t.violations)),
      interventions:Object.fromEntries(interventions.map(name=>[name,run.reduce((sum,t)=>sum+t.interventions[name],0)])),
      ...(shown && {host:diagnostics(run,'host'),rtt:stats(run.map(t=>t.rtt)),wireBytes:stats(run.map(t=>t.wireBytes))}),
    };
  });
  const count=(of:(c:typeof cells[number])=>number)=>cells.reduce((sum,c)=>sum+of(c),0);
  const planned=count(c=>c.planned), measured=count(c=>c.measured);
  return {
    run:smallVersion,
    // Never one of X1's own verdicts: this is a selection of its cells, at half its attempts.
    verdict:measured<planned ? 'incomplete' : header.kind==='hardware' ? 'small-measured' : header.kind,
    p95:'nearest rank: the 19th of 20 attempts, so close to the worst run and not a tail estimate',
    failures:'a failed or timed-out attempt, its route\'s failure included, stays in n, charged at least 60 s; an invalid one is listed with what it saw and is in no figure; a cell with a started attempt of unknown outcome (withheld) shows no figure',
    hub:header.hubSite,planned,measured,invalid:count(c=>c.invalid.length),missing:count(c=>c.missing.length),header,cells,
  };
}
