// Question sheet C9's probe, the terminal half: what to do with the pane while a typed `/add-dir <dir>` is answered
// (qsheet-c9-terminal.mjs, `addLive`). A pure function of the pane's text, so the tests hold it to the panes M0 recorded.
// On engine 2.1.337 the command raises two dialogs in turn (qsheet-c9-t-wd.ndjson's panes):
//   the trust dialog   "Adding a new directory: <dir>", "❯ No, leave it out" above "Yes, add it": answered yes;
//   the workspace one  "Add directory to workspace <dir>", "❯ 1. Yes, for this session" selected: confirmed, and only
//                      that choice (never "remember this directory");
// and then the confirmation "Added <dir> as a working directory for this session", which alone ends the addition. A
// dialog that names another directory, or whose selection is not the expected one, is refused.
export function addDirStep(pane,dir){
 const text=String(pane);
 if(text.includes(`Added ${dir} as a working directory for this session`))return {done:true};
 const names=text.includes(dir);
 if(/Add directory to workspace/.test(text)){
  if(!names)throw new Error(`/add-dir: the workspace dialog does not name ${dir}`);
  if(!/❯ 1\. Yes, for this session/.test(text))throw new Error('/add-dir: the workspace dialog\'s selection is not "Yes, for this session"');
  return {answer:'workspace: yes, for this session',keys:['Enter'],gone:/Add directory to workspace/};
 }
 if(/Yes, add it/.test(text)){
  if(!names)throw new Error(`/add-dir: the trust dialog does not name ${dir}`);
  if(!/❯ No, leave it out/.test(text))throw new Error('/add-dir: the trust dialog\'s selection is not "No, leave it out"');
  return {answer:'trust: yes, add it',keys:['Down','Enter'],gone:/Yes, add it/};
 }
 return {wait:true};
}
