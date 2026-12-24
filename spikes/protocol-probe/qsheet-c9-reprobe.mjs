// Question sheet C9, Track V: the probe's rerun, one command (doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-
// c9-sminos.md, §S9 "The rerun", V18; findings-qsheet-c9.txt). A new engine build is proved by running the probe on it,
// unattended, in the second Mac's weekly live round:
//
//   QC9_ENGINE=<the engine's binary> QC9_FEATURES=<the feature-gate cache's JSON> node spikes/protocol-probe/qsheet-c9-reprobe.mjs
//
// It makes one scratch output root under /tmp, runs both halves of the scenario into it (qsheet-c9, over the wire, then
// qsheet-c9-terminal, under tmux; each through run-pass3.mjs with PROBE_FIXTURE_ROOT set to the root), so neither writes
// into the repository's fixtures, and judges both from there with judgeQc9 (qsheet-c9-facts.mjs, the function
// qsheet-c9-reprobe.test.mjs holds the committed records to). The model is the scenario's stand-in on loopback: it spends nothing.
//
// It prints one line on stdout:
//   {"build","builtAt","valid","authorization","provenance","compaction","compactionCarries","addDirAtLaunch","same"}
// and exits 0 only where `same` is true: the run is valid in both halves and every fact is what it was on the build
// already proved. `compactionCarries` ({wire, terminal}: `contents`, `reference` or null) and `addDirAtLaunch` are
// recorded and bear on `same` in no way (qsheet-c9-facts.mjs says why). Why a run is not valid or not the same goes to
// stderr, with the scratch root, which keeps the records and reprobe.json (the line, the halves' exits and every
// control and fact) for the composite's holder.
//
// Judging records already made, as the tests do (nothing is run; `--build` stands for the engine's own build; `--legacy`
// judges M0's committed records, made before the rerun, which lack the cell wd-launch and the terminal's read of the
// directories after /add-dir):
//   node spikes/protocol-probe/qsheet-c9-reprobe.mjs --records <dir> [--build <x.y.z>] [--legacy]
import {judgeQc9} from './qsheet-c9-facts.mjs';
import {spawnSync,execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,realpathSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE=fileURLToPath(new URL('.',import.meta.url));
// A half that has not finished in this long is stopped: its records are then cut short, and the run is not valid.
const HALF_TIMEOUT_MS=3*60*60*1000;
const say=m=>process.stderr.write(`qsheet-c9-reprobe: ${m}\n`);
function usage(m){
 say(m);
 process.stderr.write('usage: QC9_ENGINE=<the engine\'s binary> QC9_FEATURES=<the feature-gate cache\'s JSON> node qsheet-c9-reprobe.mjs\n'
  +'       node qsheet-c9-reprobe.mjs --records <dir> [--build <x.y.z>] [--legacy]\n');
 process.exit(2);
}

const args=process.argv.slice(2);let records=null,build=null,legacy=false;
for(let i=0;i<args.length;i++){
 const a=args[i],v=args[i+1];
 if(a==='--records'&&v){records=resolve(v);i++;}
 else if(a==='--legacy')legacy=true;
 else if(a==='--build'&&v){if(!/^\d+\.\d+\.\d+$/.test(v))usage(`--build takes a build such as 2.1.337, not ${v}`);build=v;i++;}
 else usage(`unknown argument ${a}`);
}
if((build||legacy)&&!records)usage('--build and --legacy go with --records: a run takes its build from QC9_ENGINE, and is never legacy');

let halves=null,root=null;
if(records){if(!existsSync(records))usage(`no directory ${records}`);}
else{
 for(const k of ['QC9_ENGINE','QC9_FEATURES'])if(!process.env[k])usage(`${k} is required (never a bare claude)`);
 const engine=realpathSync(process.env.QC9_ENGINE),features=realpathSync(process.env.QC9_FEATURES);
 build=execFileSync(engine,['--version'],{encoding:'utf8',timeout:15000}).trim().split(/\s+/)[0];
 root=realpathSync(mkdtempSync('/tmp/qc9-reprobe-'));records=join(root,'fixtures','qsheet');
 say(`engine ${build}; records under ${root}`);
 // Every cell of both halves, whatever the caller's QC9_ONLY says, on the engine and the cache resolved here.
 const env={...process.env,QC9_ENGINE:engine,QC9_FEATURES:features,PROBE_FIXTURE_ROOT:root};delete env.QC9_ONLY;
 halves={};
 for(const [half,scenario] of [['wire','qsheet-c9'],['terminal','qsheet-c9-terminal']]){
  say(`running the ${half} half (${scenario})`);
  const r=spawnSync(process.execPath,[join(HERE,'run-pass3.mjs'),scenario],{cwd:HERE,env,stdio:['ignore',2,2],timeout:HALF_TIMEOUT_MS});
  halves[half]={status:r.status,signal:r.signal,...(r.error?{error:r.error.message}:{})};
 }
}

let j;
try{j=judgeQc9(records,{build,legacy});}
catch(e){j={line:{build,builtAt:null,valid:false,authorization:'invalid',provenance:'invalid',compaction:'invalid',compactionCarries:{wire:null,terminal:null},addDirAtLaunch:{wire:null,terminal:null},same:false},invalid:[`the records could not be judged: ${e.message}`],differs:[],controls:[],facts:[]};}
// A half that exited other than 0 threw somewhere, its records say where or not: the run is not valid.
for(const [half,x] of Object.entries(halves??{}))if(x.status!==0)j.invalid.push(`the ${half} half exited ${JSON.stringify(x)}`);
if(j.invalid.length){j.line.valid=false;j.line.same=false;}
process.stdout.write(JSON.stringify(j.line)+'\n');
for(const m of j.invalid)say(`not valid: ${m}`);
for(const m of j.differs)say(`not the same: ${m}`);
if(root){writeFileSync(join(root,'reprobe.json'),JSON.stringify({line:j.line,halves,invalid:j.invalid,differs:j.differs,controls:j.controls,facts:j.facts},null,1)+'\n');say(`the records and reprobe.json are under ${root}`);}
process.exitCode=j.line.same?0:1;
