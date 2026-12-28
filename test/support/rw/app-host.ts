import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appReplay, appTrace, record, type Trace } from './app.ts';
import { olderEnd } from './observation.ts';
import { roster, streamMarkers, type Cell } from './scenarios.ts';

export interface AppHost {
  stamp(): Promise<number>;
  start(app: string, historyOrdinal?: number, awaitListing?: boolean): Promise<void>;
  trace(engine: string): Promise<Trace[]>;
  arm(app: string, engine: string, barrier: string, ordinal: number, delayOlder: boolean, markers?: Record<number,string>, gap?: {launchId:string;seq:number}): Promise<void>;
  reads(barrier: string): Promise<{reads:number; repeated:number; earlyPage?:boolean}>;
  emit(engine: string): Promise<void>;
}

export function expireQueue(scratch:string,entry:{queueId:string;createdAt:string}) {
  const flag = join(scratch,'rw-expiry');
  writeFileSync(flag+'.new',JSON.stringify({id:entry.queueId,createdAt:Date.parse(entry.createdAt)}));
  renameSync(flag+'.new',flag);
  return () => existsSync(flag+'.seen') && readFileSync(flag+'.seen','utf8')===entry.queueId;
}

export function prepareApp(scratch: string,cell?:Cell,extraModule?:string) {
  const preload = join(scratch, 'app-probe.cjs');
  const watch = JSON.stringify(join(__dirname,'app-watch.cjs'));
  const expiry = cell?.key==='B/queue-race:local';
  const extra = extraModule ? `,require(${JSON.stringify(extraModule)})(${JSON.stringify(scratch)})` : '';
  writeFileSync(preload, `require(${watch})(${JSON.stringify(scratch)},${expiry}${extra})\n`);
  return {
    env: { MAWS_E2E_ENGINE_BIN: appReplay(scratch), MAWS_MACHINE_ROLE: 'laptop', MAWS_E2E_ATTENTION_GRACE_MS: '0' },
    nodeArgs: ['--require', preload],
  };
}

// The paired transport gets these operations only, never paths, transcript
// contents or arbitrary reads/writes. All arguments are synthetic or X1 keys.
export function appHost(scratch: string, claudeConfigDir: string): AppHost {
  const check = (engine:string) => {
    if (typeof engine !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(engine)) throw new Error('bad engine');
    return join(scratch, engine);
  };
  const slot = (barrier:string) => {
    if (typeof barrier !== 'string' || !/^[a-f\d]{32}:B\/[a-z-]+:[a-z/-]+#\d{1,2}$/.test(barrier)) throw new Error('invalid slot');
    const [key, index] = barrier.slice(33).split('#');
    const cell = roster.find(c => c.protocol === 'app-session' && c.key === key);
    if (!cell || +index >= cell.count) throw new Error('unknown app row');
    return +index;
  };
  function put(file:string, value:unknown) {
    writeFileSync(file + '.new', JSON.stringify(value));
    renameSync(file + '.new', file);
  }
  return {
    async stamp() { return performance.now(); },
    async start(app,historyOrdinal,awaitListing=false) {
      if (typeof app !== 'string' || !/^[a-zA-Z0-9_:-]{1,128}$/.test(app)) throw new Error('bad app');
      if (historyOrdinal!==undefined) {
        if (typeof awaitListing!=='boolean' || !Number.isInteger(historyOrdinal) || historyOrdinal<0 || historyOrdinal>=40) throw new Error('invalid history');
        put(join(scratch,'rw-history'),{app,ordinal:historyOrdinal,awaitListing,
          target:Array.from({length:32},(_,i)=>record(historyOrdinal,olderEnd-31+i))});
      }
      writeFileSync(join(scratch, 'rw-profile'), claudeConfigDir);
      writeFileSync(join(scratch, 'rw-starting'), app);
    },
    async trace(engine) { check(engine); return appTrace(scratch, engine); },
    async arm(id, engine, barrier, ordinal, delayOlder, markers, gap) {
      const prefix = check(engine);
      if (slot(barrier) !== ordinal || typeof delayOlder !== 'boolean' || readFileSync(prefix+'.owner','utf8') !== id) throw new Error('wrong launch');
      if (markers && (Object.keys(markers).length !== streamMarkers.length || !barrier.includes(':B/stream:') ||
        !streamMarkers.every((v,i) => markers[v] === barrier.split('#')[0] + '#' + (ordinal+i)))) throw new Error('unmatched stream');
      put(prefix + '.armed', { barrier, expected: record(ordinal, 0), markers });
      const launch = appTrace(scratch,engine).findLast(e=>e.kind==='launch')?.launch;
      const kind = barrier.slice(35).split(':')[0];
      // The long-gap reader requests a replacement first. A prefetch
      // during that opening cannot pay for the later explicit navigation.
      const older = kind==='older' || (kind==='long-drop' && !gap);
      if (older && kind==='long-drop') await this.reads(barrier); // restore the journal even on a rejected page
      if (older && existsSync(join(scratch,'rw-early-page'))) throw new Error('older page read before gesture');
      const index = older ? olderEnd : kind==='search' ? 7 : kind==='child' ? 3 :
        kind==='long-drop' ? 32799 : ['short-drop','upgrade','rollback'].includes(kind) ? 63 : delayOlder ? 32767 : 31;
      // The 5,000-event ring ordinarily falls back to the journal. Withdraw
      // just this scratch launch's segment while the reader resubscribes.
      // Its writer keeps its descriptor; the transcript is untouched.
      if (gap) {
        if (kind!=='long-drop' || !launch || !/^[a-zA-Z0-9_:-]+$/.test(id) || typeof gap.launchId!=='string' || !/^[a-zA-Z0-9_-]+$/.test(gap.launchId) ||
          !Number.isSafeInteger(gap.seq) || gap.seq<1) throw new Error('invalid cursor');
        const file = join(dirname(claudeConfigDir),'engine-host','journal',id,gap.launchId+'.jsonl');
        renameSync(file,file+'.rw-held');
      }
      const anchor = kind==='child' ? Array.from({length:4},(_,i)=>record(ordinal,i)).join('') : record(ordinal,index);
      const window = older ? Array.from({length:32},(_,i)=>record(ordinal,olderEnd-31+i)) : undefined;
      // Withhold background history from latest-view milestones, not each
      // explicit request once the user is traversing older history.
      put(join(scratch,'rw-app-watch'), {barrier,id,delayOlder:delayOlder && !older && kind!=='search',engine,launch,anchor,index,gap,window});
    },
    async reads(barrier) {
      slot(barrier);
      const watch = join(scratch,'rw-app-watch');
      if (existsSync(watch)) {
        const arm = JSON.parse(readFileSync(watch,'utf8'));
        if (arm.barrier===barrier && arm.gap) {
          const file = join(dirname(claudeConfigDir),'engine-host','journal',arm.id,arm.gap.launchId+'.jsonl');
          if (existsSync(file+'.rw-held')) renameSync(file+'.rw-held',file);
        }
      }
      if (/:B\/cold-long:/.test(barrier) && existsSync(join(scratch,'rw-all-reads'))) console.log('ALLREADS ' + readFileSync(join(scratch,'rw-all-reads'),'utf8').slice(-12_000)); // TEMP
      const report = join(scratch, 'rw-app-reads');
      if (!existsSync(report)) throw new Error('app host observer not installed');
      const reads = readFileSync(report, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line) as { barrier:string; range:unknown })
        .filter(r => r.barrier === barrier);
      // A request made before the gesture can reply after it. At final audit
      // this disqualifies only the page, not the entire released attempt.
      const earlyPage = /:B\/(older|long-drop):/.test(barrier) && existsSync(join(scratch,'rw-early-page'));
      return { reads:reads.length, repeated:reads.length - new Set(reads.map(r => JSON.stringify(r.range))).size,
        ...(earlyPage && {earlyPage}) };
    },
    async emit(engine) {
      const path = check(engine) + '.emit';
      if (!existsSync(path) || readFileSync(path).length) throw new Error('stream not ready');
      appendFileSync(path, '1');
    },
  };
}
