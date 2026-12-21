// What findings-attention-triage-mod.txt says of the terminal's /complete and /snooze (mods/maws-triage), held to the
// recorded runs (scenarios/pass3/attention-triage-mod.mjs, engine 2.1.337).
import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const load=arm=>{const text=readFileSync(new URL(`./fixtures/uxwave/attention-triage-${arm}-2.1.337.json`,import.meta.url),'utf8');assert.doesNotMatch(text,/\/Users\/|machineID|userID|\.local"/,arm+': nothing of the machine');return JSON.parse(text);};
const rows=(steps,name)=>steps.find(s=>s.step.startsWith(name)).rows.filter(r=>r.subtype==='local_command');
const echo=(name,args)=>`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`;
const bodies=step=>step.acts.map(a=>JSON.parse(a.body));

test('attention-triage: both commands run at once while a turn runs, and their rows are written when it ends',()=>{
 for(const {steps} of [load('terminal'),load('background')]){
  const running=steps.filter(s=>s.step.startsWith('turn running'));assert.ok(running.length>0);
  for(const s of running){assert.equal(s.mainTurnsAnswered,1);assert.equal(s.rows.filter(r=>r.subtype==='local_command').length,0);assert.match(s.pane,/│ (Snoozed until|Completed\.)/,'the toast');}
 }
 const {steps}=load('terminal');const ended=rows(steps,'the turn ended');
 assert.deepEqual(ended.map(r=>r.content),[echo('snooze','tomorrow 9am'),'<local-command-stdout>maws-triage: Snoozed until tomorrow at 9:00.</local-command-stdout>',echo('complete',''),'<local-command-stdout>maws-triage: Completed.</local-command-stdout>']);
 assert.ok(ended.every(r=>r.type==='system'&&r.isDisplayOnly===undefined&&r.origin===undefined));
});

test('attention-triage: the row pair of a command, and an act older than its rows',()=>{
 const {steps}=load('terminal');const [command,output]=rows(steps,'idle, before any prompt');
 assert.deepEqual([command.type,command.isMeta,command.content],['system',false,echo('snooze','2h')]);
 assert.equal(output.parentUuid,command.uuid);assert.deepEqual(output.commandRun,{command:'snooze',args:'2h',plugin:'maws-triage'});assert.equal(output.isDisplayOnly,true);
 const [act]=bodies(steps.find(s=>s.step.startsWith('idle, before any prompt')));
 assert.deepEqual(Object.keys(act),['v','sessionId','act','until','at']);assert.equal(Date.parse(act.until)-Date.parse(act.at),2*3600e3);assert.ok(act.at<=command.timestamp);
 assert.ok(steps.at(-1).acts.every(a=>/^[0-9a-f-]{36}\.json$/.test(a.name)));
 const ids=bodies(steps.at(-1)).map(a=>a.sessionId);assert.equal(new Set(ids.slice(0,-1)).size,1);assert.notEqual(ids.at(-1),ids[0],'the conversation after /clear');
});

test('attention-triage: no command starts a turn or is offered to the model',()=>{
 const {steps}=load('terminal');const requests=steps.flatMap(s=>s.requests);assert.equal(requests.filter(r=>r.main).length,3,'the two prompts and the tool result');
 for(const r of requests){assert.ok(!r.tools?.some(t=>/snooze|complete/i.test(t)));for(const t of r.texts??[])if(/snooze/i.test(t.text))assert.match(t.text,/^<(command-name|local-command-stdout)>/);}
 const last=requests.at(-1).texts.map(t=>t.text).join('\n');assert.match(last,/Snoozed until tomorrow/,'said while a turn ran');assert.doesNotMatch(last,/until you wake it/,'said while idle');
});

test('attention-triage: the skills folder is an install that leaves nothing behind',()=>{
 const run=load('skills');const [copied,listed,,removed,after]=run.steps;
 assert.deepEqual([copied.files.removed,copied.files.changed],[[],{}]);assert.ok(Object.keys(copied.files.added).every(k=>k.startsWith('skills/maws-triage/')));
 assert.deepEqual(listed.plugins.map(p=>[p.id,p.scope,p.enabled]),[['maws-triage@skills-dir','user',true]]);
 assert.deepEqual(removed.files.changed,{});assert.deepEqual(after.plugins,[]);assert.deepEqual(Object.keys(run.left),['settings.json','skills/']);
 assert.match(run.after[0].pane,/Unknown command: \/snooze/);
 const market=load('marketplace');assert.ok(Object.keys(market.left).some(k=>k.endsWith('/.orphaned_at')));assert.deepEqual(JSON.parse(market.left['settings.json']).extraKnownMarketplaces,{});
});

test('attention-triage: a session as MAWS runs it neither lists nor runs them',()=>{
 const run=load('headless');assert.deepEqual([run.listed.initialize,run.listed.init[0].slash,run.listed.init[0].skills,run.acts],[[],[],[],[]]);
 assert.equal(run.requests.filter(r=>r.main).length,1);
 for(const p of run.prompts.slice(1))assert.match(p.frames.find(f=>f.type==='result').result,/isn't available in this environment/);
});
