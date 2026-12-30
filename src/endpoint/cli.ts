// `mawsd endpoint <command>` (Interfaces §F; O2 M6 delegates them through `daemon.endpoint`, with `enroll` and `keys`
// as `mawsd`'s own aliases):
//
//   enroll [--name N] [--replace] [--wait [s]] [--json]   the code is the request's `secret` (stdin), never an argument
//   provision [--name N] [--wait [s]] [--json]   a `smns-provision-v2.` code, as `enroll` reads its code (O14 M1)
//   retire [--not-after ISO] [--json]   a delegated machine retires its certificate, frees its hub row, destroys its keys
//   unenroll [--json]      back to `enrollment: none` on this machine alone: RL10 unserved, the keys destroyed
//   keys [--json] | status [--json]
//   sync [--json]          the org state read from the hub now and a listed enrollment promoted, answered as `status`
//                          (P5 O7 M10: a member's listing is seen at once, not at the next periodic read)
//   revoke <file|->        a signed org state (or {states, transitions}) delivered by hand, adopted as from the hub
//   grant <file|->         a signed grant, kept by the ledger's rule (grants.ts)
//   policy [--read-only on|off] [--ceiling MODE|settings] [--json]
//   legacy status          the DX1 org key: held, retired (bytes kept), purged or none (O14 M5a: the org state retires it)
//   legacy purge           deletes the retired key's bytes for good, the stale copies' too (O14's final brief)
//   attest-history [--former NAME]… [--project ID] [--check] [--json]
//                          signs the machine's phase-1 history, or checks what the hub keeps of it (history.ts, O14 M4);
//                          one run at a time, its start and end in mawsd's log
//
// `-` reads the file's content from the request's `secret`, as `mawsd`'s client sends stdin. Exit codes are O2's: 0
// done, 1 failed, 2 not available here, 3 not running, 4 enrolled with the hub but not yet listed in the org state.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { decodeProvisioningCodeV2, isIsoMillis, keyId, stateHash, type ProvisioningCodeV2, type SignedOrgState } from 'org-protocol';
import { keysAnswer, policyAnswer, statusAnswer } from './answers';
import { EnrollError, enrollAttended, localEnrollment, promoteIfListed } from './enroll';
import { attestHistory, checkHistory, historyNames, type Attested, type Checked } from './history';
import { defaultMachineName, provisionInto } from './provision';
import type { Endpoint } from './endpoint';
import { acceptGrant } from './grants';
import { isCeiling } from './policy';

export const EXIT = { done: 0, failed: 1, notHere: 2, notRunning: 3, notListed: 4 } as const;

type Out = { code: number; out: string };

const USAGE = `usage: mawsd endpoint enroll [--name N] [--replace] [--wait [s]] [--json] | provision [--name N] [--wait [s]] [--json]
                     | retire [--not-after ISO] [--json] | unenroll [--json] | keys [--json] | status [--json] | sync [--json]
                     | revoke <file|-> | grant <file|-> | policy [--read-only on|off] [--ceiling MODE|settings] [--peer-rpc on|off] | legacy status | legacy purge
                     | attest-history [--former NAME]… [--project ID] [--check] [--json]`;
/** `--wait` with no number waits this long (O2 M6). */
const DEFAULT_WAIT_S = 300;

export async function runCli(endpoint: Endpoint, command: string, args: readonly string[], secret?: string): Promise<Out> {
  if (endpoint.parts === null) return { code: EXIT.notRunning, out: 'the endpoint has not started' };
  try {
    switch (command) {
      case 'local-enrollment': {
        const ctx = endpoint.enrollContext();
        const flags = args[0] === 'prompt' ? parse(normalizeWait(args.slice(1)), { name: { type: 'string' }, replace: { type: 'boolean' }, wait: { type: 'string' } }).values : null;
        const legacy = args[0] === 'watch' && ctx.state.attempt === null && ctx.state.enrollment?.state === 'hub-confirmed' ? await endpoint.syncAfter() : undefined;
        const result = await localEnrollment(ctx, args[0] === 'watch' ? [] : args, secret, flags === null ? undefined : { name: flags.name, replace: flags.replace === true });
        if (legacy?.refused && result.state === 'waiting' && !result.canEnd) result.problem = 'verification';
        return { code: EXIT.done, out: JSON.stringify(result) };
      }
      case 'enroll':
        return await enroll(endpoint, args, secret);
      case 'provision':
        return await provision(endpoint, args, secret);
      case 'retire':
        return await retire(endpoint, args);
      case 'unenroll':
        return await unenroll(endpoint, args);
      case 'keys':
        return await keys(endpoint, args);
      case 'status':
        return status(endpoint, args);
      case 'sync':
        return await sync(endpoint, args);
      case 'revoke':
        return await revoke(endpoint, args, secret);
      case 'grant':
        return await grant(endpoint, args, secret);
      case 'policy':
        return policy(endpoint, args);
      case 'legacy':
        return legacy(endpoint, args);
      case 'attest-history':
        return await attestHistoryCommand(endpoint, args);
      default:
        return { code: EXIT.failed, out: USAGE };
    }
  } catch (error) {
    if (error instanceof EnrollError || error instanceof UsageError) return { code: EXIT.failed, out: error.message };
    return { code: EXIT.failed, out: `${command} failed: ${(error as Error).message}` };
  }
}

class UsageError extends Error {}

function parse<const T extends ParseArgsOptionsConfig>(args: readonly string[], options: T, positionals = 0) {
  try {
    const parsed = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
    if (parsed.positionals.length > positionals) throw new Error(`unexpected argument ${parsed.positionals[positionals]}`);
    return parsed;
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n${USAGE}`);
  }
}

/** `--wait` with an optional number of seconds after it, as `--wait=<s>` (`DEFAULT_WAIT_S` when none follows). */
function normalizeWait(args: readonly string[]): string[] {
  const normalized: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--wait') normalized.push(args[i]);
    else if (/^\d+$/.test(args[i + 1] ?? '')) normalized.push(`--wait=${args[++i]}`);
    else normalized.push(`--wait=${DEFAULT_WAIT_S}`);
  }
  return normalized;
}

/** `--wait`'s seconds in milliseconds, 0 when it is absent. */
function waitOf(wait: string | undefined, absent = 0): number {
  const waitS = wait === undefined ? absent : Number(wait);
  if (!Number.isFinite(waitS) || waitS < 0) throw new UsageError(`--wait takes a number of seconds, not ${wait}\n${USAGE}`);
  return waitS * 1000;
}

async function enroll(endpoint: Endpoint, args: readonly string[], secret: string | undefined): Promise<Out> {
  const { values } = parse(normalizeWait(args), { name: { type: 'string' }, replace: { type: 'boolean' }, wait: { type: 'string' }, json: { type: 'boolean' } });
  if (secret === undefined || secret.trim() === '') return { code: EXIT.failed, out: 'the enrollment code is read from stdin (or the hidden prompt), never from an argument' };
  const waitMs = waitOf(values.wait);
  const { result, refused } = await enrollAttended(endpoint.enrollContext(), { code: secret, name: values.name, replace: values.replace === true, waitMs });
  const code = result.state === 'org-listed' ? EXIT.done : EXIT.notListed;
  if (values.json) return { code, out: JSON.stringify({ enrollment: result.state, name: result.name, org: result.org, ref: result.ref, ...(refused === undefined ? {} : { refused }) }) };
  const out =
    result.state === 'org-listed'
      ? `enrolled: ${result.name} in ${result.org}, listed in the org state`
      : `enrolled with the hub: ${result.name} in ${result.org}, not yet listed in the org state${refused === undefined ? '' : ` (the last state read was refused: ${refused})`}; a member's app lists it, and \`mawsd endpoint keys\` shows when`;
  return { code, out };
}

/**
 * `provision` (O14 M1): the code from the request's secret, the name from `--name` or the host's; waits `--wait` (300 s
 * when absent) for the certificate to be live. Exit 0 when live, 4 while `hub-confirmed`, 1 on a refusal.
 */
async function provision(endpoint: Endpoint, args: readonly string[], secret: string | undefined): Promise<Out> {
  const { values } = parse(normalizeWait(args), { name: { type: 'string' }, wait: { type: 'string' }, json: { type: 'boolean' } });
  if (secret === undefined || secret.trim() === '') return { code: EXIT.failed, out: 'the provisioning code is read from stdin (or the hidden prompt), never from an argument' };
  const waitMs = waitOf(values.wait, DEFAULT_WAIT_S);
  let code: ProvisioningCodeV2;
  try {
    code = decodeProvisioningCodeV2(secret.trim());
  } catch (error) {
    throw new EnrollError(`not a provisioning code: ${(error as Error).message.replace(/^provisioning code: /, '')}`);
  }
  const { state } = endpoint.parts!;
  const name = values.name ?? state.provisioning?.redeemed.machine ?? (state.enrolled ? state.enrollment?.name : undefined) ?? defaultMachineName();
  const { result, refused } = await provisionInto(endpoint.enrollContext(), { ...code, name, waitMs });
  const exit = result.state === 'org-listed' ? EXIT.done : EXIT.notListed;
  if (values.json) return { code: exit, out: JSON.stringify({ enrollment: result.state, name: result.name, org: result.org, ref: result.ref, delegated: true, ...(refused === undefined ? {} : { refused }) }) };
  const out =
    result.state === 'org-listed'
      ? `provisioned: ${result.name} in ${result.org}, certified under the delegation ${code.delegation.id}`
      : `provisioned with the hub: ${result.name} in ${result.org}, its certificate not yet live${refused === undefined ? '' : ` (${refused})`}; \`provision\` again resumes it`;
  return { code: exit, out };
}

/** `retire` (O14 M1): a delegated machine's departure (retire.ts). */
async function retire(endpoint: Endpoint, args: readonly string[]): Promise<Out> {
  const { values } = parse(args, { 'not-after': { type: 'string' }, json: { type: 'boolean' } });
  const notAfter = values['not-after'];
  if (notAfter !== undefined && !isIsoMillis(notAfter)) throw new UsageError(`--not-after takes an ISO time with milliseconds in UTC (2026-10-28T12:00:00.000Z), not ${notAfter}\n${USAGE}`);
  const outcome = await endpoint.retire(notAfter === undefined ? {} : { notAfter });
  if (values.json) return { code: EXIT.done, out: JSON.stringify(outcome) };
  switch (outcome.kind) {
    case 'nothing':
      return { code: EXIT.done, out: 'nothing to retire: this machine holds no certificate and no credential' };
    case 'retired':
      return { code: EXIT.done, out: `retired: ${outcome.name} (certificate ${outcome.keyId} not after ${outcome.notAfter}); the hub row is gone; the keys are destroyed` };
    case 'uncertified':
      return { code: EXIT.done, out: `retired: ${outcome.name}, whose certificate the hub never held (${outcome.reason}); the hub row is gone; the keys are destroyed` };
    case 'orphaned':
      return { code: EXIT.done, out: `retired: ${outcome.name} here; the hub no longer took its credential, so its row and any certificate are an admin's to drop (\`machine drop ${outcome.name}\`); the keys are destroyed` };
  }
}

/** `unenroll` (O14 M1): local, talks to no hub, refuses no enrollment state. */
async function unenroll(endpoint: Endpoint, args: readonly string[]): Promise<Out> {
  const { values } = parse(args, { json: { type: 'boolean' } });
  const { aside, keyIds } = await endpoint.unenroll();
  const kept = basename(aside);
  if (values.json) return { code: EXIT.done, out: JSON.stringify({ enrollment: 'none', destroyed: keyIds, aside: kept }) };
  return { code: EXIT.done, out: `enrollment: none; ${keyIds.length} private key(s) destroyed (their ids kept in ${kept}/keys.json), the rest of the state moved to ${kept}/` };
}

// `keys`, `status` and `policy` (unset) render through answers.ts, which `mawsd` renders them with before it loads
// the module (presence.ts): change what they say there, and both say it.
async function keys(endpoint: Endpoint, args: readonly string[]): Promise<Out> {
  const { values } = parse(args, { json: { type: 'boolean' } });
  const { state, services } = endpoint.parts!;
  const enrollment = state.enrolled ? state.enrollment : null;
  const key = endpoint.key;
  const out = keysAnswer(
    {
      ref: services.machine.ref,
      enrollment,
      pending: enrollment === null ? (state.provisioning?.redeemed ?? (state.attempt === null ? null : { machine: state.attempt.name, org: state.attempt.org })) : null,
      ...(enrollment === null || state.attempt === null ? {} : { attempt: { name: state.attempt.name, org: state.attempt.org, keyId: state.attempt.machineKey.keyId, since: state.attempt.at } }),
      delegation: state.delegation,
      key: enrollment === null && state.attempt !== null ? { keyId: state.attempt.machineKey.keyId, heldKeys: 0 } : key === null || enrollment === null ? null : { keyId: await keyId(key.pub), heldKeys: state.ledger?.heldKeys.length ?? 0 },
      refusing: state.refusing,
    },
    values.json === true,
  );
  return { code: EXIT.done, out };
}

function status(endpoint: Endpoint, args: readonly string[]): Out {
  const { values } = parse(args, { json: { type: 'boolean' } });
  return { code: EXIT.done, out: statusAnswer(endpoint.status(), values.json === true) };
}

/**
 * `sync` (P5 O7 M10): the hub's org state read by a read that begins after this call (one in flight may predate the
 * member's listing), then `promoteIfListed`, so an enrollment the member has listed is `org-listed` now and its hub link
 * opens, not at the next periodic read (SYNC_EVERY_MS). A read that fails is logged, as every sync's is, and the answer
 * says the state as it stands. Answered as `status`; exit 0 listed, 4 enrolled with the hub but not yet listed, 1 not
 * enrolled.
 */
async function sync(endpoint: Endpoint, args: readonly string[]): Promise<Out> {
  const { values } = parse(args, { json: { type: 'boolean' } });
  const { state } = endpoint.parts!;
  if (!state.enrolled && state.attempt === null) return { code: EXIT.failed, out: 'not enrolled: there is no org state to read' };
  await endpoint.syncAfter();
  await endpoint.enrollContext().attempt.look(); // RW11 H3: a look in flight asked the hub a moment ago; its word is the hub's
  await promoteIfListed(endpoint.enrollContext());
  // judged on the state after the read: an unenrollment or retirement while it was held leaves none
  const now = endpoint.status();
  const code = now.enrollment === 'org-listed' ? EXIT.done : now.enrollment === 'hub-confirmed' ? EXIT.notListed : EXIT.failed;
  return { code, out: statusAnswer(now, values.json === true) };
}

/** The content of `<file|->`: a path read here, or `-` for the request's `secret`. */
function content(args: readonly string[], secret: string | undefined, what: string): unknown {
  const { positionals } = parse(args, {}, 1);
  const source = positionals[0];
  if (source === undefined) throw new UsageError(`${what}: give a file, or - for stdin\n${USAGE}`);
  const text = source === '-' ? secret : readFileSync(source, 'utf8');
  if (text === undefined) throw new UsageError(`${what}: nothing came on stdin`);
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${what}: not JSON`);
  }
}

async function revoke(endpoint: Endpoint, args: readonly string[], secret: string | undefined): Promise<Out> {
  const value = content(args, secret, 'revoke');
  const { state, org } = endpoint.parts!;
  if (!state.enrolled || !org.ready) return { code: EXIT.failed, out: 'not enrolled in an org: there is no state to apply it to' };
  const delivered = value as { states?: unknown; transitions?: unknown; state?: unknown };
  const states = Array.isArray(value) ? value : 'state' in delivered ? [value] : (delivered.states ?? []);
  const result = await org.adopt(states, delivered.transitions ?? []);
  if (result.adopted > 0) return { code: EXIT.done, out: `adopted: the org state is at version ${org.head().state.version}${result.rewound ? ' (a recovery rewind)' : ''}` };
  const head = org.head();
  const held = (states as SignedOrgState[]).find((s) => s?.state?.version === head.state.version);
  if (held !== undefined && (await stateHash(held.state)) === (await stateHash(head.state))) return { code: EXIT.done, out: `already held: the org state is at version ${head.state.version}` };
  return { code: EXIT.failed, out: `refused: ${result.refused ?? 'nothing newer than the head'}` };
}

async function grant(endpoint: Endpoint, args: readonly string[], secret: string | undefined): Promise<Out> {
  const value = content(args, secret, 'grant');
  const { state, org, services } = endpoint.parts!;
  const result = await acceptGrant(state, org, services.machine.ref, value, new Date(endpoint.deps.now()));
  if (!result.ok) return { code: EXIT.failed, out: `refused: ${result.reason}` };
  endpoint.channels.refreshCaps();
  const g = result.grant.body;
  return { code: EXIT.done, out: `kept: version ${g.version} for member ${g.member}, ${g.rights.length === 0 ? 'no rights' : g.rights.join(', ')}` };
}

function policy(endpoint: Endpoint, args: readonly string[]): Out {
  const { values } = parse(args, { 'read-only': { type: 'string' }, ceiling: { type: 'string' }, 'peer-rpc': { type: 'string' }, json: { type: 'boolean' } });
  const readOnly = values['read-only'];
  const peerRpc = values['peer-rpc'];
  if (readOnly !== undefined && readOnly !== 'on' && readOnly !== 'off') throw new UsageError('--read-only is on or off');
  if (peerRpc !== undefined && peerRpc !== 'on' && peerRpc !== 'off') throw new UsageError('--peer-rpc is on or off');
  if (values.ceiling !== undefined && !isCeiling(values.ceiling)) throw new UsageError('the ceiling is one of plan, default, acceptEdits, auto, dontAsk, bypassPermissions, or settings for the machine\'s defaultMode');
  if (readOnly !== undefined || values.ceiling !== undefined || peerRpc !== undefined) {
    if (endpoint.parts!.state.refusing !== null) return { code: EXIT.failed, out: `the endpoint's state is refused (${endpoint.parts!.state.refusing}): nothing is written` };
    endpoint.policy.set({
      ...(readOnly === undefined ? {} : { read_only: readOnly === 'on' }),
      ...(values.ceiling === undefined || !isCeiling(values.ceiling) ? {} : { ceiling: values.ceiling }),
      ...(peerRpc === undefined ? {} : { allow_peer_rpc: peerRpc === 'on' }),
    });
    // P5 O7 M3: a machine made read-only ends the terminals and forwards its devices hold open (`removed`).
    endpoint.streams.recheck();
  }
  return { code: EXIT.done, out: policyAnswer(endpoint.policy.current(), values.json === true) };
}

/**
 * The DX1 org key, which the org state retires (`legacyRetired`, O14 M5a) and every endpoint follows: `status` says
 * what is held of it, `purge` deletes the retired key's bytes for good (O14's final brief). O10's `legacy retire` is
 * gone: a local deletion was undone at the next RL10 hello, and a machine enrolled later never learned of it.
 */
function legacy(endpoint: Endpoint, args: readonly string[]): Out {
  const { positionals } = parse(args, {}, 1);
  const key = endpoint.rl10.legacy;
  if (positionals[0] === 'retire') {
    return { code: EXIT.failed, out: 'the org state retires the legacy org key now (`deployment admin keys retire`); every endpoint follows its head. `legacy purge` deletes the bytes after.' };
  }
  if (positionals[0] === 'status') {
    const { status, stale } = key.status();
    const copies = stale > 0 && status !== 'retired (bytes kept)' ? ` (${stale} cop${stale === 1 ? 'y' : 'ies'} of an earlier enrollment's under stale-<time>/, which \`legacy purge\` deletes)` : '';
    return { code: EXIT.done, out: `${status}${copies}` };
  }
  if (positionals[0] !== 'purge') return { code: EXIT.failed, out: USAGE };
  const deleted = key.purge();
  if (deleted.length === 0) return { code: EXIT.done, out: 'nothing to purge: no bytes of the legacy org key are held' };
  return { code: EXIT.done, out: `purged: the legacy org key's bytes are deleted from ${deleted.join(', ')}` };
}

/**
 * The `attest-history` run in progress on each endpoint, and since when. A run reads every inventory writer's events
 * from the hub page by page, minutes on a machine with hundreds of writers, and goes on to its end when its caller stops
 * waiting; so one runs at a time, attesting or checking alike: a second is refused rather than started beside it (a
 * check beside an attest would also judge records the attest is still posting).
 */
const historyRuns = new WeakMap<Endpoint, { run: string; since: string }>();

/**
 * `attest-history`: the machine's DX1 writers under its current name and each `--former` one, attested (exit 0 when
 * every one is attested or was already, 1 when any is skipped or refused), or with `--check` judged against what the hub
 * keeps (exit 0 only when every one is `verified`). Attesting needs the legacy key in use, to check each event's code:
 * at a head that retired it (O14 M5a's tombstone, its bytes kept) nothing is attested; the check needs no key. Both need the machine listed in the org state, whose key signs.
 * One run at a time (`historyRuns`); each holds a private mawsd up until it ends, and logs its start and its outcome.
 */
async function attestHistoryCommand(endpoint: Endpoint, args: readonly string[]): Promise<Out> {
  const { values } = parse(args, { former: { type: 'string', multiple: true }, project: { type: 'string' }, check: { type: 'boolean' }, json: { type: 'boolean' } });
  const running = historyRuns.get(endpoint);
  if (running !== undefined) {
    return { code: EXIT.failed, out: `${running.run} has been in progress since ${running.since}: no second run starts beside it; its outcome is in mawsd's log (\`mawsd logs\`) when it ends` };
  }
  const { state, org, services } = endpoint.parts!;
  const enrollment = state.enrolled ? state.enrollment : null;
  if (enrollment === null) return { code: EXIT.failed, out: 'not enrolled: there is no machine key to sign with' };
  if (enrollment.state !== 'org-listed' || endpoint.key === null || !org.ready) {
    return { code: EXIT.notListed, out: `${enrollment.name} is not listed in the org state yet: nothing its key signs would verify` };
  }
  const names = historyNames(enrollment.name, values.former ?? []);
  if (typeof names === 'string') throw new UsageError(`${names}\n${USAGE}`);
  const legacy = endpoint.rl10.legacy;
  if (!values.check && legacy.retired) {
    return { code: EXIT.failed, out: 'the org state has retired the legacy org key: no event’s code is checked under it, so nothing is attested (attest before `keys retire`, or after its `--undo`; `--check` needs no key)' };
  }
  if (!values.check && !legacy.held) return { code: EXIT.failed, out: 'no legacy org key is held: no event’s code can be checked, so nothing is attested (`--check` needs none)' };
  const ctx = {
    deps: endpoint.deps,
    hub: enrollment.hub,
    credentials: enrollment.credentials,
    org: enrollment.org,
    ref: services.machine.ref,
    key: endpoint.key,
    head: org.head().state,
    certificates: org.certificates(),
    verifiesCode: (project: string, event: object) => legacy.verifies(project, event),
  };
  // Nothing above awaits, so no second run can pass the check above before this one is recorded.
  const run = values.check ? 'attest-history --check' : 'attest-history';
  historyRuns.set(endpoint, { run, since: new Date(endpoint.deps.now()).toISOString() });
  const release = services.hold(run);
  services.log(`endpoint: ${run} started under ${names.join(', ')}`);
  try {
    let answer: { code: number; writers: Array<Attested | Checked>; lines: string[] };
    if (values.check) {
      const checked = await checkHistory(ctx, names, values.project);
      answer = { code: checked.every((c) => c.outcome === 'verified') ? EXIT.done : EXIT.failed, writers: checked, lines: checked.map(checkedLine) };
    } else {
      const attested = await attestHistory(ctx, names, values.project);
      answer = { code: attested.every((a) => a.outcome === 'attested' || a.outcome === 'already') ? EXIT.done : EXIT.failed, writers: attested, lines: attested.map(attestedLine) };
    }
    const said = summary(answer.writers, names);
    services.log(`endpoint: ${run} ended, exit ${answer.code}: ${said}`);
    if (values.json) return { code: answer.code, out: JSON.stringify({ names, writers: answer.writers }) };
    return { code: answer.code, out: [...answer.lines, said].join('\n') };
  } catch (error) {
    services.log(`endpoint: ${run} failed: ${(error as Error).message}`);
    throw error;
  } finally {
    release();
    historyRuns.delete(endpoint);
  }
}

function attestedLine(a: Attested): string {
  const at = `${a.project}/${a.writer}`;
  if (a.outcome === 'attested') return `attested ${at} through ${a.upTo}`;
  if (a.outcome === 'already') return `already attested ${at} through ${a.upTo}`;
  if (a.outcome === 'skipped') return `skipped ${at}: seq ${a.seq} ${a.reason}`;
  return `refused ${at}: ${a.refusal}`;
}

function checkedLine(c: Checked): string {
  const at = `${c.project}/${c.writer}`;
  if (c.outcome === 'verified') return `verified ${at} through ${c.upTo}`;
  if (c.outcome === 'mismatch') return `mismatch ${at}: ${c.reason}`;
  if (c.outcome === 'missing') return `missing ${at}: the hub serves its events short of seq ${c.upTo}`;
  return `uncovered ${at}: no attestation reaches seq ${c.upTo}`;
}

/** `n outcome, …` over the writers, and the names they were asked under. */
function summary(rows: ReadonlyArray<{ outcome: string }>, names: string[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.outcome, (counts.get(r.outcome) ?? 0) + 1);
  const said = [...counts].map(([outcome, n]) => `${n} ${outcome}`).join(', ');
  return `${rows.length === 0 ? 'no DX1 writer' : said} under ${names.join(', ')}`;
}
