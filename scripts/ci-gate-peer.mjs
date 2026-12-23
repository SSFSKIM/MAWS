// scripts/ci-gate.sh's peer: the commit a PEER_E2E group checks the tested tree against (gate.yml; the two-build check,
// e2e/cross-build.spec.ts), resolved here, where the history is, so the plan job's shallow checkout and a rerun of the
// run read the same peer. The candidate is `--peer <ref>`, else the merge base with origin/master (fetched first; a
// failed fetch takes local origin/master). Both map to the first master first-parent commit containing the candidate:
// a merged branch's draft commit was never a master state. Each tree's wire is its src/shared/ipc/wire-manifest.json's
// major and minor. Prints the trailers, `Peer: <sha>`, `Peer-Wire: <major>.<minor>` and `Wire: <major>.<minor>`, one per
// line, from which gate-plan.mjs adds the peer groups to a run whose two wires are a minor apart; nothing when the tested
// tree has no manifest, is its own peer (master's own tree), or its peer has no manifest. `--peer none` prints nothing.
// What it decided is said on stderr. Exits 2 when an asked-for peer cannot be used, and when the merge base cannot be
// found (a shallow checkout, or one with no merge base with origin/master), or a requested peer is outside master
// ancestry, naming --peer; else 0.
// `--peer-exact <ref>` names the peer as one commit and no other: it is not mapped. A build that machines run can be a
// master ancestor off master's first-parent chain (it came in as a merge's second parent), and the merge that contains
// it is a different tree. The commit must hold a manifest and be an ancestor of origin/master (exit 2 otherwise, naming
// --peer-exact), it cannot be given beside --peer (exit 2), and stderr says it was taken exactly, with its full sha.
// Explicit --gates peer groups require different minors within one major, including when --peer is none: the PEER_E2E
// groups, and the PEER_NAMED_E2E groups, which take a peer only when named (gate-plan.mjs). One exception:
// an equal wire (same major and minor) is admitted for an exact peer, `--peer-exact` beside peer groups named in --gates,
// so a change to a stored form alone, which takes no WIRE_MINOR bump, is checked against the build the machines run; the
// spec skips its wire-skew assertions for such a pair, and stderr says `equal wire: stored forms only`. Never the tested
// commit itself, and never under --peer, which maps to a first-parent master state rather than a named build.
// One case names the tested commit itself (perf-under-load DL-67): `--peer-exact <the tested commit>` beside
// PEER_NAMED_E2E groups alone runs the load scene's A/B/A of that build against itself, which measures the comparison's
// own noise. No other build is checked, so it needs no master state; a PEER_E2E group beside it would check a build
// against itself and pass vacuously, and is refused as before.
// Usage: node scripts/ci-gate-peer.mjs --git-dir <dir> --sha <commit> [--peer <ref>|none | --peer-exact <ref>] [--gates <list>]
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { workflowEnv } from './ci-gate-alerts.mjs';

export const MANIFEST = 'src/shared/ipc/wire-manifest.json';

// A tree's wire, `<major>.<minor>`, or null when it holds no manifest (a tree before protocol 3).
export function wireAt(git, rev) {
  let text;
  try {
    text = git('show', `${rev}:${MANIFEST}`);
  } catch {
    return null;
  }
  const { major, minor } = JSON.parse(text);
  if (!Number.isInteger(major) || !Number.isInteger(minor)) throw new Error(`${rev}:${MANIFEST} names no integer major and minor`);
  return `${major}.${minor}`;
}

// { trailers, notes, status }: the trailer lines, the lines for stderr, and the exit status.
export function resolvePeer({ git, sha, peer, peerExact = '', gates = '' }) {
  const notes = [];
  const say = (line) => notes.push(`ci-gate: ${line}`);
  if (peer && peerExact) {
    say('--peer and --peer-exact cannot both be given: --peer maps a commit to the first master state that contains it, --peer-exact takes it as given');
    return { trailers: [], notes, status: 2 };
  }
  // The asked-for peer and the flag that named it; an exact one skips the mapping below.
  const exact = Boolean(peerExact);
  const flag = exact ? '--peer-exact' : '--peer';
  if (exact) peer = peerExact;
  // `all` remains the plan's default set, not an explicit request for any one peer group.
  const asked = gates.split(/[\s,]+/).filter((gate) => gate.startsWith('e2e:'));
  let groups = [];
  let named = new Set();
  if (asked.length > 0) {
    try {
      const env = workflowEnv(git('show', `${sha}:.github/workflows/gate.yml`));
      const listed = (list) => (list ?? '').split(/[\s,]+/).filter(Boolean).map((group) => `e2e:${group}`);
      named = new Set(listed(env.PEER_NAMED_E2E));
      const peers = new Set([...listed(env.PEER_E2E), ...named]);
      groups = asked.filter((gate) => peers.has(gate));
    } catch (error) {
      say(`cannot read the tested tree's peer groups: ${error.message}`);
      return { trailers: [], notes, status: 2 };
    }
  }
  const refuseGroups = (pair) => {
    say(`${groups.join(', ')} cannot check ${pair}; pass --peer <ref> naming a master commit a minor apart within the same major (or --peer-exact <ref> naming a build of this same wire, for stored forms alone), or leave ${groups.join(', ')} out of --gates`);
    return { trailers: [], notes, status: 2 };
  };
  // `none` is --peer's word for no peer; after --peer-exact it is a ref like any other, and names no commit.
  const none = !exact && peer === 'none';
  if (none && groups.length === 0) return { trailers: [], notes, status: 0 };
  const wire = wireAt(git, sha);
  if (none) return refuseGroups(`peer none (--peer none), wire unavailable; this tree's wire ${wire ?? 'unavailable (no manifest)'}`);
  if (wire === null) {
    if (groups.length > 0) return refuseGroups("this tree's wire unavailable (no manifest)");
    if (!peer) return { trailers: [], notes, status: 0 };
    say(`${flag} ${peer}: the tested tree has no ${MANIFEST}, so no wire to check against another build`);
    return { trailers: [], notes, status: 2 };
  }
  let base;
  let how;
  // A checkout that cannot find the merge base would silently drop the check a bump needs: refuse it instead.
  const refused = (why) => {
    say(`${why}, so this tree's peer cannot be found: pass --peer <ref> (the build to check it against) or --peer none`);
    return { trailers: [], notes, status: 2 };
  };
  // A peer can be reachable through a merge while its earlier first-parent master states are truncated.
  // Neither explicit refs nor merge bases can establish the first containing state in a shallow checkout.
  if (git('rev-parse', '--is-shallow-repository') === 'true') {
    say(`${peer ? `${flag} ${peer}: ` : ''}this checkout is shallow, so the peer's ${exact ? 'ancestry' : 'first-parent master state'} cannot be established; fetch complete history or pass --peer none`);
    return { trailers: [], notes, status: 2 };
  }
  if (peer) {
    try {
      base = git('rev-parse', '--verify', '--quiet', `${peer}^{commit}`);
    } catch {
      say(`${flag} ${peer}: no such commit`);
      return { trailers: [], notes, status: 2 };
    }
    how = `${flag} ${peer}`;
    // An explicit ref without a manifest remains an error even if a later containing master commit has one.
    if (wireAt(git, base) === null) {
      say(`the peer ${base.slice(0, 8)} (${how}) has no ${MANIFEST}`);
      return { trailers: [], notes, status: 2 };
    }
    // The tested commit against itself (see the header): the named-peer groups alone, on any commit
    if (exact && base === sha && groups.length > 0 && groups.every((group) => named.has(group))) {
      say(`peer ${base} is the tested commit itself (${how}): ${groups.join(', ')} run this build against itself; wire ${wire}`);
      return { trailers: [`Peer: ${base}`, `Peer-Wire: ${wire}`, `Wire: ${wire}`], notes, status: 0 };
    }
  }
  // Explicit peers need the current master ancestry too, not only the default merge-base selection.
  try {
    git('fetch', '--quiet', 'origin', 'master');
  } catch {
    say('warning: fetching origin/master failed; resolving the peer against the local origin/master');
  }
  if (!peer) {
    try {
      base = git('merge-base', 'origin/master', sha);
    } catch {
      return refused(`${sha.slice(0, 8)} has no merge base with origin/master (none fetched, or a single-branch checkout)`);
    }
    how = 'the merge base with origin/master';
  }
  try {
    git('merge-base', '--is-ancestor', base, 'origin/master');
  } catch {
    say(`${flag} ${peer || base}: ${base.slice(0, 8)} is not an ancestor of origin/master (or its ancestry is unavailable)`);
    return { trailers: [], notes, status: 2 };
  }
  // Two graph walks, not one ancestry subprocess per master commit. Keep them separate: --first-parent with
  // --ancestry-path can prune an off-chain candidate before finding its containing merge and return nothing.
  // An exact peer is that commit: no walk, and no other tree in its place.
  const masterStates = exact ? [base] : git('rev-list', '--first-parent', 'origin/master').split('\n');
  if (!masterStates.includes(base)) {
    const candidate = base;
    const descendants = new Set(git('rev-list', '--ancestry-path', `${candidate}..origin/master`).split('\n'));
    base = masterStates.findLast((commit) => descendants.has(commit));
    say(`peer ${candidate.slice(0, 8)} is not a master state; using ${base.slice(0, 8)}, the first master commit that contains it`);
  }
  if (base === sha && groups.length === 0) {
    say(`the peer would be the tested commit itself (${how}), so no peer`);
    return { trailers: [], notes, status: 0 };
  }
  const peerWire = wireAt(git, base);
  if (peerWire === null) {
    if (groups.length > 0) return refuseGroups(`peer ${base.slice(0, 8)}, wire unavailable (no manifest); this tree's wire ${wire}`);
    say(`the peer ${base.slice(0, 8)} (${how}) has no ${MANIFEST}${peer ? '' : ', so no peer'}`);
    return { trailers: [], notes, status: peer ? 2 : 0 };
  }
  const [major, minor] = wire.split('.');
  const [peerMajor, peerMinor] = peerWire.split('.');
  // The pair as the note names it: a minor apart, or the equal wire an exact peer group run is admitted at.
  const apart = major === peerMajor && minor !== peerMinor ? ', a minor apart' : '';
  const equal = exact && groups.length > 0 && wire === peerWire && base !== sha ? ', equal wire: stored forms only' : '';
  if (groups.length > 0 && !apart && !equal) return refuseGroups(`peer ${base.slice(0, 8)}, wire ${peerWire}; this tree's wire ${wire}`);
  if (exact) say(`peer ${base} taken exactly (${how}), not mapped to a first-parent master state: wire ${peerWire}; this tree's ${wire}${apart}${equal}`);
  else say(`peer ${base.slice(0, 8)} (${how}), wire ${peerWire}; this tree's ${wire}${apart}`);
  return { trailers: [`Peer: ${base}`, `Peer-Wire: ${peerWire}`, `Wire: ${wire}`], notes, status: 0 };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { 'git-dir': { type: 'string' }, sha: { type: 'string' }, peer: { type: 'string', default: '' }, 'peer-exact': { type: 'string', default: '' }, gates: { type: 'string', default: '' } } });
  if (!values['git-dir'] || !values.sha) {
    process.stderr.write('ci-gate-peer: --git-dir and --sha are required\n');
    process.exit(2);
  }
  const git = (...args) => execFileSync('git', ['-C', values['git-dir'], ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  const { trailers, notes, status } = resolvePeer({ git, sha: values.sha, peer: values.peer, peerExact: values['peer-exact'], gates: values.gates });
  for (const line of notes) process.stderr.write(`${line}\n`);
  for (const line of trailers) process.stdout.write(`${line}\n`);
  process.exit(status);
}
