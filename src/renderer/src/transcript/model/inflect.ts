// A model's description of a call opens with an imperative ("Kick off the build"); a line says what was done ("Kicked
// off the build") or is being done ("Kicking off the build"). Only a first word known as a verb is inflected, so other
// phrasing and other languages stay as written.

// base → [doing, past] where the regular endings do not give them
const IRREGULAR: Record<string, readonly [string, string]> = {
  become: ['becoming', 'became'], begin: ['beginning', 'began'], bisect: ['bisecting', 'bisected'], bring: ['bringing', 'brought'], build: ['building', 'built'], catch: ['catching', 'caught'],
  break: ['breaking', 'broke'], choose: ['choosing', 'chose'], cut: ['cutting', 'cut'], do: ['doing', 'did'], draw: ['drawing', 'drew'], drive: ['driving', 'drove'], find: ['finding', 'found'], get: ['getting', 'got'],
  give: ['giving', 'gave'], go: ['going', 'went'], hold: ['holding', 'held'], keep: ['keeping', 'kept'], leave: ['leaving', 'left'], let: ['letting', 'let'],
  lay: ['laying', 'laid'], make: ['making', 'made'], put: ['putting', 'put'], read: ['reading', 'read'], rebuild: ['rebuilding', 'rebuilt'], redo: ['redoing', 'redid'], remake: ['remaking', 'remade'], reread: ['rereading', 'reread'], 're-read': ['re-reading', 're-read'], rerun: ['rerunning', 'reran'],
  're-run': ['re-running', 're-ran'], reset: ['resetting', 'reset'], rewrite: ['rewriting', 'rewrote'], run: ['running', 'ran'], see: ['seeing', 'saw'], seek: ['seeking', 'sought'], send: ['sending', 'sent'],
  resend: ['resending', 'resent'], set: ['setting', 'set'], show: ['showing', 'showed'], shut: ['shutting', 'shut'], split: ['splitting', 'split'], sleep: ['sleeping', 'slept'], start: ['starting', 'started'],
  take: ['taking', 'took'], teach: ['teaching', 'taught'], tell: ['telling', 'told'], undo: ['undoing', 'undid'], unset: ['unsetting', 'unset'], wake: ['waking', 'woke'], withdraw: ['withdrawing', 'withdrew'], write: ['writing', 'wrote'], overwrite: ['overwriting', 'overwrote'],
  // a final consonant that doubles
  commit: ['committing', 'committed'], crop: ['cropping', 'cropped'], debug: ['debugging', 'debugged'], drop: ['dropping', 'dropped'], grep: ['grepping', 'grepped'], log: ['logging', 'logged'], map: ['mapping', 'mapped'],
  pin: ['pinning', 'pinned'], repin: ['repinning', 'repinned'], plan: ['planning', 'planned'], plot: ['plotting', 'plotted'], scan: ['scanning', 'scanned'], rescan: ['rescanning', 'rescanned'], skim: ['skimming', 'skimmed'], ship: ['shipping', 'shipped'], skip: ['skipping', 'skipped'], snap: ['snapping', 'snapped'],
  spot: ['spotting', 'spotted'], stop: ['stopping', 'stopped'], strip: ['stripping', 'stripped'], submit: ['submitting', 'submitted'], swap: ['swapping', 'swapped'], tag: ['tagging', 'tagged'],
  tap: ['tapping', 'tapped'], trim: ['trimming', 'trimmed'], step: ['stepping', 'stepped'], unzip: ['unzipping', 'unzipped'], wrap: ['wrapping', 'wrapped'], rewrap: ['rewrapping', 'rewrapped'], zip: ['zipping', 'zipped'], refer: ['referring', 'referred'], infer: ['inferring', 'inferred'],
};
const REGULAR = new Set((
  'abort accept activate add address adjust align allow amend analyse analyze annotate answer append apply approve archive ask assemble assert assess assign attach audit await '
  + 'back backfill balance benchmark blame boot bump cache calculate calibrate call cancel capture change check cherry-pick clarify clean clear click clone close collect combine comment compact compare compile '
  + 'complete compose compress compute configure confirm connect consolidate continue convert copy correct count crawl create cross-check customize deactivate decode define delete deploy derive describe detect '
  + 'determine diagnose diff disable discard discover dispatch display document download draft dump duplicate echo edit eliminate enable encode end enqueue ensure enter enumerate estimate evaluate examine '
  + 'execute exercise expand explain explore export expose extend extract fetch fill filter finish fire fix flag flatten flush focus fold follow force format forward free freeze gate gather generate grab '
  + 'grant group guard handle hide highlight host identify ignore implement import improve include increase index initialize inline insert inspect install instrument integrate introduce investigate invoke isolate '
  + 'iterate join kick kill launch lint link list load locate lock look lower mark match measure mention merge migrate mock modify monitor mount move name narrow navigate normalize note notify '
  + 'observe obtain open optimize order organize package park parse patch pause peek perform pick pin poll populate port post prepare press preview print probe process produce profile promote prove '
  + 'provision prune publish pull purge push query queue raise reach rearrange reattach rebase receive recheck re-check reclaim recompute reconcile record recover recreate redeploy reduce refactor refine refresh '
  + 'register regenerate reindex reinstall reject relaunch release reload remove rename render reopen reorder repair repeat replace replay reply report reproduce request require rerender rescan research '
  + 'resize resolve respond restart restore restructure resume retain retire retrieve retry return retype reuse revert review revise revoke rewind rework roll rotate sample save scaffold schedule score scroll '
  + 'search seed select separate serve settle shorten shrink sign simplify simulate sketch smoke-test sort spawn spell-check squash stage stamp stash store stream stub style subscribe summarise summarize '
  + 'supply support switch sync synchronize tail target test tidy time toggle touch trace track transcribe transfer transform translate triage trigger try tune turn type typecheck type-check '
  + 'acknowledge aggregate anchor announce arm attribute auto-merge bootstrap branch broaden bundle carry carve categorize cite claim classify coordinate correlate declare detach detail distinguish dry-run '
  + 'exclude fast-forward file finalize hand judge land lift localize number outline pair ping place point price prototype quantify rank re-render re-sync re-verify reapply recount reference reflow relate '
  + 'relay renumber restrict retarget retest reword sanity-check screenshot share shift silence size snapshot soften spot-check study sum survey synthesize tabulate tally tighten total treat unify widen '
  + 'state uncheck uninstall unlock unpack unstage update upgrade upload use validate verify view visit wait walk warm warn watch wire zoom'
).split(' '));
const VOWEL = /[aeiou]/;

function forms(verb: string): readonly [string, string] | null {
  if (Object.hasOwn(IRREGULAR, verb)) return IRREGULAR[verb]!;
  if (!REGULAR.has(verb)) return null;
  if (verb.endsWith('ee') || verb.endsWith('ye')) return [`${verb}ing`, `${verb}d`];
  if (verb.endsWith('ie')) return [`${verb.slice(0, -2)}ying`, `${verb}d`];
  if (verb.endsWith('e')) return [`${verb.slice(0, -1)}ing`, `${verb}d`];
  if (verb.endsWith('y') && !VOWEL.test(verb.at(-2) ?? '')) return [`${verb}ing`, `${verb.slice(0, -1)}ied`];
  return [`${verb}ing`, `${verb}ed`];
}

const FIRST_WORD = /^([A-Za-z]+(?:-[a-z]+)?)(?=[\s:,]|$)/;
// A later verb of the same sentence. A word that is a noun as often ("the logs and build output") counts as one only
// before a determiner, right after a verb ("Commit and push"), or as the sentence's own last step ("Fix the test and push").
const JOINED = /(, and then |, then |; then |; and |; | and then |, and | then | and |, )([a-z]+(?:-[a-z]+)?)(?=([\s,;.:]|$)(?:(the|a|an|its|their|his|her|my|our|your|all|any|both|each|every|it|them|that|this|these|those|whether|what|which|how|if|at|up|with|into|PRs?|CI|main|auto-merge|for (?:the|a|an|any|its|it|new|other|more)|until)\b)?)/g;
const LAST_STEP = /^(?:push|commit|rerun|re-run|merge|deploy|retry|restart|stop)$/;
const NOUN_TOO = new Set((
  'address answer append approach archive arm attempt audit back balance benchmark blame boot branch break build bump bundle cache call cancel capture catch cause change claim clean click clone close code comment commit compact compress copy '
  + 'count crop cut debug delete design detail diff display document download draft draw drive drop dump duplicate edit end estimate exercise export extract file fill filter flag flush focus follow force format forward free '
  + 'freeze gate grant group guard hand handle highlight hold host hide import increase index input insert install iterate join judge kick kill land launch lift lint link live load lock log look lower make map mark match measure mention merge mock model monitor '
  + 'mount move name narrow note number order outline own package pair park parse patch pause peek pick pin ping place plan plot point poll pool port post preview price print probe process produce profile prototype provision pull purge '
  + 'push queue raise range rank reach rebuild record reference reject relay release reload repair repeat replay reply report request rerun rescan research reset resize restart result return review rework roll sample save scan '
  + 'schedule scope score screenshot scroll search seed select separate set shape share shift ship sign size sketch skip snap snapshot sort split spot squash stage stamp start state stash step stop store stream strip stub study style submit sum '
  + 'supply support survey swap switch sync tag tail take tally tap target test time toggle total touch trace track transfer transform trigger trim try tune turn type upgrade upload use view visit wait walk warm watch wire wrap zip zoom'
).split(' '));

/** The verb a description opens with, lowered, or null where its first word is no known verb. */
export function verbOf(text: string): string | null {
  const word = FIRST_WORD.exec(text.trimStart())?.[1]?.toLowerCase();
  return word !== undefined && forms(word) !== null ? word : null;
}

function inflect(text: string, form: 0 | 1): string {
  if (verbOf(text) === null) return text;
  const first = FIRST_WORD.exec(text)![0];
  let after = 0; // where the verb before ended, when nothing stands between it and the next join
  const opening = forms(first.toLowerCase())![form];
  return opening[0]!.toUpperCase() + opening.slice(1) + text.slice(first.length).replace(JOINED, (whole, join: string, word: string, end: string, determiner: string | undefined, at: number, rest: string) => {
    const verb = forms(word);
    if (verb === null || (NOUN_TOO.has(word) && !join.includes('then') && determiner === undefined && at !== after && !(LAST_STEP.test(word) && (at + whole.length === rest.length || (end === ',' && word !== 'merge'))))) return whole;
    after = at + whole.length;
    return join + verb[form];
  });
}
/** "Wrote a failing test" of "Write a failing test". */
export const past = (text: string): string => inflect(text, 1);
/** "Writing a failing test" of "Write a failing test". */
export const doing = (text: string): string => inflect(text, 0);
