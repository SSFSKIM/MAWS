// A model's description of a call opens with an imperative ("Kick off the build"); a line says what was done ("Kicked
// off the build") or is being done ("Kicking off the build"). Only a first word known as a verb is inflected, so other
// phrasing and other languages stay as written.

// base → [doing, past] where the regular endings do not give them
const IRREGULAR: Record<string, readonly [string, string]> = {
  become: ['becoming', 'became'], begin: ['beginning', 'began'], bisect: ['bisecting', 'bisected'], bring: ['bringing', 'brought'], build: ['building', 'built'], catch: ['catching', 'caught'],
  choose: ['choosing', 'chose'], cut: ['cutting', 'cut'], do: ['doing', 'did'], draw: ['drawing', 'drew'], find: ['finding', 'found'], get: ['getting', 'got'],
  give: ['giving', 'gave'], go: ['going', 'went'], hold: ['holding', 'held'], keep: ['keeping', 'kept'], leave: ['leaving', 'left'], let: ['letting', 'let'],
  make: ['making', 'made'], put: ['putting', 'put'], read: ['reading', 'read'], rebuild: ['rebuilding', 'rebuilt'], redo: ['redoing', 'redid'], rerun: ['rerunning', 'reran'],
  're-run': ['re-running', 're-ran'], reset: ['resetting', 'reset'], rewrite: ['rewriting', 'rewrote'], run: ['running', 'ran'], see: ['seeing', 'saw'], send: ['sending', 'sent'],
  resend: ['resending', 'resent'], set: ['setting', 'set'], show: ['showing', 'showed'], shut: ['shutting', 'shut'], split: ['splitting', 'split'], start: ['starting', 'started'],
  take: ['taking', 'took'], tell: ['telling', 'told'], undo: ['undoing', 'undid'], unset: ['unsetting', 'unset'], write: ['writing', 'wrote'], overwrite: ['overwriting', 'overwrote'],
  // a final consonant that doubles
  commit: ['committing', 'committed'], debug: ['debugging', 'debugged'], drop: ['dropping', 'dropped'], grep: ['grepping', 'grepped'], log: ['logging', 'logged'], map: ['mapping', 'mapped'],
  plan: ['planning', 'planned'], plot: ['plotting', 'plotted'], scan: ['scanning', 'scanned'], ship: ['shipping', 'shipped'], skip: ['skipping', 'skipped'], snap: ['snapping', 'snapped'],
  spot: ['spotting', 'spotted'], stop: ['stopping', 'stopped'], strip: ['stripping', 'stripped'], submit: ['submitting', 'submitted'], swap: ['swapping', 'swapped'], tag: ['tagging', 'tagged'],
  tap: ['tapping', 'tapped'], trim: ['trimming', 'trimmed'], unzip: ['unzipping', 'unzipped'], wrap: ['wrapping', 'wrapped'], zip: ['zipping', 'zipped'], refer: ['referring', 'referred'],
};
const REGULAR = new Set((
  'abort accept activate add address adjust align allow amend analyse analyze annotate answer append apply approve archive ask assemble assert assess assign attach audit await '
  + 'back backfill balance benchmark blame boot bump cache calculate call cancel capture change check cherry-pick clarify clean clear click clone close collect combine comment compact compare compile '
  + 'complete compose compress compute configure confirm connect consolidate continue convert copy correct count crawl create cross-check customize deactivate decode define delete deploy derive describe detect '
  + 'determine diagnose diff disable discard discover dispatch display document download draft dump duplicate edit eliminate enable encode end enqueue ensure enter enumerate estimate evaluate examine '
  + 'execute exercise expand explain explore export expose extend extract fetch fill filter finish fire fix flag flatten flush focus fold follow force format forward free freeze gate gather generate grab '
  + 'grant group guard handle hide highlight host identify ignore implement import improve include increase index initialize inline insert inspect install instrument integrate introduce investigate invoke isolate '
  + 'iterate join kick kill launch lint link list load locate lock look lower mark match measure mention merge migrate mock modify monitor mount move name narrow navigate normalize note notify '
  + 'observe obtain open optimize order organize package park parse patch pause peek perform pick pin poll populate port post prepare press preview print probe process produce profile promote prove '
  + 'provision prune publish pull purge push query queue raise reach rearrange reattach rebase receive recheck re-check reclaim recompute reconcile record recover recreate redeploy reduce refactor refine refresh '
  + 'register regenerate reindex reinstall reject relaunch release reload remove rename render reopen reorder repair repeat replace replay reply report reproduce request require rerender rescan research '
  + 'resize resolve respond restart restore restructure resume retain retire retrieve retry return retype reuse revert review revise revoke rewind rework roll rotate sample save scaffold schedule score scroll '
  + 'search seed select separate serve settle shorten shrink sign simplify simulate sketch smoke-test sort spawn spell-check squash stage stamp stash step store stream stub style subscribe summarise summarize '
  + 'supply support switch sync synchronize tail target test tidy time toggle touch trace track transcribe transfer transform translate triage trigger try tune turn type typecheck type-check '
  + 'uncheck uninstall unlock unpack unstage update upgrade upload use validate verify view visit wait walk warm warn watch wire zoom'
).split(' '));
// Known as verbs, but as often a noun or an adjective at the head of a phrase ("Test results", "Open tabs")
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
// A second verb of the same sentence, told from a noun by what follows it
const NEXT_VERB = /(, and then |, then |; then |; and |; | and then |, and | then | and |, )([a-z]+(?:-[a-z]+)?)(?= (?:the|a|an|its|their|his|her|my|our|your|all|any|both|each|every|it|them|that|this|these|those|whether|what|which|how|if)\b)/g;

/** The verb a description opens with, lowered, or null where its first word is no known verb. */
export function verbOf(text: string): string | null {
  const word = FIRST_WORD.exec(text.trimStart())?.[1]?.toLowerCase();
  return word !== undefined && forms(word) !== null ? word : null;
}

function inflect(text: string, form: 0 | 1): string {
  if (verbOf(text) === null) return text;
  const cased = (word: string, to: string) => (/^[A-Z]/.test(word) ? to[0]!.toUpperCase() + to.slice(1) : to);
  return text
    .replace(FIRST_WORD, (word) => cased(word, forms(word.toLowerCase())![form]))
    .replace(NEXT_VERB, (whole, join: string, word: string) => (forms(word) === null ? whole : `${join}${forms(word)![form]}`));
}
/** "Wrote a failing test" of "Write a failing test". */
export const past = (text: string): string => inflect(text, 1);
/** "Writing a failing test" of "Write a failing test". */
export const doing = (text: string): string => inflect(text, 0);
