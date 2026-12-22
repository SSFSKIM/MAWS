// Question sheet C9's probe, the terminal half: what to do with the pane while a typed `/add-dir <dir>` is answered
// (qsheet-c9-terminal.mjs, `addLive`). A pure function of the pane's text, so the tests hold it to the panes M0 recorded.
// On engine 2.1.337 the command raises two dialogs in turn (qsheet-c9-t-wd.ndjson's panes):
//   the trust dialog   "Adding a new directory:" over the directory, "❯ No, leave it out" above "Yes, add it": answered yes;
//   the workspace one  "Add directory to workspace" over the directory, "❯ 1. Yes, for this session" selected: confirmed,
//                      and only that choice (never "remember this directory");
// and then the confirmation "Added <dir> as a working directory for this session", which alone ends the addition. A
// dialog is answered only where the line under its title is the requested directory, exactly; a dialog whose
// destination is another, or whose selection is not the expected one, is refused.
const lines=text=>text.split('\n').map(l=>l.trim()).filter(Boolean);
// The destination the active dialog names: the first line under its title's last appearance.
function destination(text,title){const ls=lines(text);const i=ls.findLastIndex(l=>l===title);return i<0?null:ls[i+1]??null;}
export function addDirStep(pane,dir){
 const text=String(pane);
 if(text.includes(`Added ${dir} as a working directory for this session`))return {done:true};
 if(/Add directory to workspace/.test(text)){
  const to=destination(text,'Add directory to workspace');
  if(to!==dir)throw new Error(`/add-dir: the workspace dialog's destination is ${JSON.stringify(to)}, not ${dir}`);
  if(!/❯ 1\. Yes, for this session/.test(text))throw new Error('/add-dir: the workspace dialog\'s selection is not "Yes, for this session"');
  return {answer:'workspace: yes, for this session',keys:['Enter'],gone:/Add directory to workspace/};
 }
 if(/Yes, add it/.test(text)){
  const to=destination(text,'Adding a new directory:');
  if(to!==dir)throw new Error(`/add-dir: the trust dialog's destination is ${JSON.stringify(to)}, not ${dir}`);
  if(!/❯ No, leave it out/.test(text))throw new Error('/add-dir: the trust dialog\'s selection is not "No, leave it out"');
  return {answer:'trust: yes, add it',keys:['Down','Enter'],gone:/Yes, add it/};
 }
 return {wait:true};
}

// What to do with the pane while a launch given `--add-dir <dir>` comes up (`started` in qsheet-c9-terminal.mjs). On
// engine 2.1.337 a directory the session has not worked in raises, before the prompt, the trust dialog "Adding a new
// directory:" over the directory, "❯ No, start without it" above "Yes, add it" (the live run's qsheet-c9-t-wd-launch
// pane, 2026-12-06): answered "Yes, add it", only where the line under its title is the requested directory, exactly.
export const LAUNCH_YES='launch trust: yes, add it';
export function launchDirStep(pane,dir){
 const text=String(pane);
 if(!(/Adding a new directory:/.test(text)&&/Yes, add it/.test(text)))return {wait:true};
 const to=destination(text,'Adding a new directory:');
 if(to!==dir)throw new Error(`--add-dir: the launch's trust dialog's destination is ${JSON.stringify(to)}, not ${dir}`);
 if(!/❯ No, start without it/.test(text))throw new Error('--add-dir: the launch\'s trust dialog\'s selection is not "No, start without it"');
 return {answer:LAUNCH_YES,keys:['Down','Enter'],gone:/Yes, add it/};
}
