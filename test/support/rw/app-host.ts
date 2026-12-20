import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appReplay, appTrace, record, type Trace } from './app.ts';
import { roster, streamMarkers } from './scenarios.ts';

export interface AppHost {
  stamp(): Promise<number>;
  start(app: string): Promise<void>;
  trace(engine: string): Promise<Trace[]>;
  arm(app: string, engine: string, barrier: string, ordinal: number, delayOlder: boolean, markers?: Record<number,string>): Promise<void>;
  reads(barrier: string): Promise<{reads:number; repeated:number}>;
  emit(engine: string): Promise<void>;
}

export function prepareApp(scratch: string) {
  const preload = join(scratch, 'app-probe.cjs');
  writeFileSync(preload, `require(${JSON.stringify(join(__dirname, 'app-watch.cjs'))})(${JSON.stringify(scratch)})\n`);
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
    async start(app) {
      if (typeof app !== 'string' || !/^[a-zA-Z0-9_:-]{1,128}$/.test(app)) throw new Error('bad app');
      writeFileSync(join(scratch, 'rw-profile'), claudeConfigDir);
      writeFileSync(join(scratch, 'rw-starting'), app);
    },
    async trace(engine) { check(engine); return appTrace(scratch, engine); },
    async arm(id, engine, barrier, ordinal, delayOlder, markers) {
      const prefix = check(engine);
      if (slot(barrier) !== ordinal || typeof delayOlder !== 'boolean' || readFileSync(prefix+'.owner','utf8') !== id) throw new Error('wrong launch');
      if (markers && (Object.keys(markers).length !== streamMarkers.length || !barrier.includes(':B/stream:') ||
        !streamMarkers.every((v,i) => markers[v] === barrier.split('#')[0] + '#' + (ordinal+i)))) throw new Error('unmatched stream');
      put(prefix + '.armed', { barrier, expected: record(ordinal, 0), markers });
      put(join(scratch, 'rw-app-watch'), { barrier, id, delayOlder });
    },
    async reads(barrier) {
      slot(barrier);
      const report = join(scratch, 'rw-app-reads');
      if (!existsSync(report)) throw new Error('app host observer not installed');
      const reads = readFileSync(report, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line) as { barrier:string; range:unknown })
        .filter(r => r.barrier === barrier);
      return { reads:reads.length, repeated:reads.length - new Set(reads.map(r => JSON.stringify(r.range))).size };
    },
    async emit(engine) {
      const path = check(engine) + '.emit';
      if (!existsSync(path) || readFileSync(path).length) throw new Error('stream not ready');
      appendFileSync(path, '1');
    },
  };
}
