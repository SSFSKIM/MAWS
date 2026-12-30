// The enrollment sheet (P5 O8 M4b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "Enroll a machine"
// and *The enrollment*): this Mac as the enrolling admin's device, as `deployment admin enroll [--replace]` is. Built as
// the pairing sheet is (PairSheet.tsx).
//
// - It takes a name, or starts as "Re-enroll <machine>" from that machine's row. Make a code starts the enrollment
//   (`org.enroll.start`), and the code it answers is shown once, here only, with Copy: no status carries it, nothing
//   logs it, and the sheet drops it once the machine posts its key, the enrollment ends or the sheet closes. Beside it,
//   where to paste it in MAWS on a Mac or how to install this same build on Linux, and when the code stops working.
//   While the machine is still enrolled, replacing its key calls for an explicit `mawsd enroll --replace`.
// - It waits until the machine posts its key, then shows the name, ref and key id to compare with the machine’s window
//   or prompt, and Approve names that candidate (`{generation, digest}`); Touch ID follows in main.
// - Every start refusal and every end has its own line: a problem the status names (an expiry, `key-changed`, …), the
//   sign-in ending, an approval answered `stale` (it ended or its key changed before Touch ID) or `cancelled` with why
//   (it ended while Touch ID was open). The person's own cancel at Touch ID says nothing and leaves Approve.
// - Cancel is always there: closing the sheet while the enrollment runs cancels it, since its code can't be shown again,
//   and closing it on one that ended clears it from the page. Reopened on a running enrollment (`follow`), the sheet
//   takes it up without the code, and still says when it ends. Once this Mac can't sign (`may`), Make a code, Approve
//   and Start over are withdrawn and the sheet says why; an approval in flight still answers.
// - The sheet owns one run under one sign-in (`EnrollRun`, judged against each status by `observed`): a start owns
//   exactly the generation its answer names (main's run for that start), a run taken up the generation it was shown at;
//   no other generation is ever the sheet's, whatever its name. Once that run leaves the status, another takes its place
//   (already so when the answer comes), or the sign-in changes, the sheet's run has ended for good: no code, no Approve,
//   nothing of another's to cancel, and only an explicit Start over begins again. While a start's answer is out the
//   sheet owns no generation, and its only cancel is the sender's own null.
// - The sheet's own sign-in (`useOwnSignIn`) is latched apart from its run: once it ends, even after the run ended, the
//   sheet offers no start again under any later sign-in, the same member's included.
//   Every answer is fenced to the run that asked: a start's to its token, an approval's to its generation.
// - RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The app"): a new key's sheet says before the
//   code what it interrupts (`org.enroll.effect`), and with the code where the hub turned out older (`beside`). A name whose
//   machine is gone asks whether this is the same computer; a name another enrollment holds says whose it is, and ends it
//   on a press. The compare step names who else keeps rights. An approval another change overtook leaves Approve.
import { useEffect, useRef, useState } from 'react';
import { formatClock, formatWeekdayClock } from '@shared/app/date-format';
import type { EnrollEffect, EnrollStartResult, EnrollUnderWay, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { enrollRefusal, useOrgEnroll } from '../../stores/org-enroll';
import { ReadySheet } from '../../machine/setup/ReadySheet';
import type { AddMachineChat } from '../../sessions/dialogs';
import { Sheet, SheetForm } from '../../sessions/Sheet';
import { PRIMARY, SECONDARY } from '../../sessions/ui';
import { ORG } from '../copy';
import { INPUT, TEXT_ACTION } from '../parts';
import { failed, inWords, memberName, OutcomeLine, signInOf, useOpen, useOwnSignIn, type Outcome, type ViewMachine } from './parts';

declare const __MAWS_SOURCE__: { sha: string; committedAt: string } | null;

export function linuxInstall(build: typeof __MAWS_SOURCE__) {
  const path = build === null ? 'master' : build.sha;
  const pin = build === null ? '' : ` -s -- ${build.sha} ${build.committedAt.slice(0, 10)}`;
  return `curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/${path}/scripts/install-mawsd.sh | sh${pin}`;
}

function InstallLine({ copied, copy }: { copied: boolean; copy(line: string): void }) {
  const line = linuxInstall(typeof __MAWS_SOURCE__ === 'undefined' ? null : __MAWS_SOURCE__);
  return (
    <>
      <p className="m-0 text-fg-muted">{ORG.enrollMac}</p>
      <p className="m-0 text-fg-muted">{ORG.enrollLinux}</p>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 rounded-sm border border-border bg-bg-raised px-2 py-1 font-mono break-all text-fg select-all">{line}</span>
        <button type="button" className={TEXT_ACTION} aria-label={copied ? ORG.copiedLinux : ORG.copyLinux} onClick={() => copy(line)}>
          {copied ? ORG.copied : ORG.copyLinux}
        </button>
      </div>
    </>
  );
}

type Refused = Extract<EnrollStartResult, { ok: false }>;
type Code = { value: string; expires: string };
// A start refusal whose detail main words as the line already does (U11a board 540, §B); any other's detail follows the line.
const SAID = new Set<Refused['reason']>(['not-root', 'not-admin', 'shape', 'machine-name-taken', 'certified-machine', 'no-machine', 'cancelled']);

/**
 * The sheet's own enrollment. `choosing`: none yet, a refused start's answer with it. `starting`: a start this sheet sent
 * (`token`), under `owner`, its answer still out: no generation is its own yet. `running`: its run, latched at the
 * `generation` the start's answer named (`token` null for a run taken up), and the code while it may show. `ended`: its
 * run left the status, or the sign-in ended; final.
 */
export type EnrollRun =
  | { at: 'choosing'; refused: Refused | null }
  | { at: 'starting'; owner: string; token: number }
  | { at: 'running'; owner: string; generation: number; token: number | null; code: Code | null }
  | { at: 'ended'; why: 'gone' | 'signed-out'; generation: number | null };

/**
 * The run as the status `enrolling` and the sign-in `signIn` leave it; the same object when nothing changed. A start
 * waits on its answer whatever the status shows. The code goes once the machine posts its key or the run ends with a
 * problem.
 */
export function observed(run: EnrollRun, enrolling: OrgEnrollingStatus, signIn: string | null): EnrollRun {
  if (run.at === 'choosing' || run.at === 'ended') return run;
  if (signIn !== run.owner) return { at: 'ended', why: 'signed-out', generation: run.at === 'running' ? run.generation : null };
  if (run.at === 'starting') return run;
  if (enrolling === null || enrolling.generation !== run.generation) return { at: 'ended', why: 'gone', generation: run.generation };
  if (run.code !== null && (enrolling.candidate !== null || enrolling.problem !== null)) return { ...run, code: null };
  return run;
}

/**
 * A start's answer (null: the command failed), taken only by the start that sent it, still waiting on it: a refusal
 * returns to choosing, and an ok latches the run the answer names, with its code (`observed` then ends it if that run is
 * no longer the status's).
 */
export function started(run: EnrollRun, token: number, answer: EnrollStartResult | null): EnrollRun {
  if (run.at !== 'starting' || run.token !== token) return run;
  if (answer === null || !answer.ok) return { at: 'choosing', refused: answer };
  return { at: 'running', owner: run.owner, generation: answer.generation, token, code: { value: answer.code, expires: answer.expires } };
}

const generationOf = (run: EnrollRun): number | null => (run.at === 'running' || run.at === 'ended' ? run.generation : null);

/** A problem's line, with who ended it or whose identity the machine has where main knows. */
export function problemLine(enrolling: NonNullable<OrgEnrollingStatus>): string {
  const { problem, ended, ender, holder } = enrolling;
  if (problem === 'ended' && ender !== null) return ORG.enrollEnded(ender.you ? ORG.groups.you : ender.name);
  if (problem === 'ended' && ended !== null && ended !== 'member') return ORG.enrollEnders[ended];
  if (problem === 'ref-taken' && holder !== null) return ORG.enrollCopied(holder);
  return problem === null ? '' : ORG.enrollProblems[problem];
}

/** An end somebody meant, or the day's, and an identity copied with its folder are facts, not warnings. */
export const problemTone = (problem: NonNullable<OrgEnrollingStatus>['problem']): string => (problem === null ? 'text-fg-muted' : problem === 'ended' || problem === 'ref-taken' || problem === 'held' ? 'text-fg' : 'text-warning');

/** How long a code waits for what it interrupts to be known; from then the sheet says that it isn't, until it is. */
const EFFECT_WAIT_MS = 5000;

/** What a new key for the machine `ref` interrupts, asked once as the sheet opens; null until main answers, or for too long. */
function useEffectOf(ref: string | null): EnrollEffect | null {
  const [effect, setEffect] = useState<EnrollEffect | null>(null);
  useEffect(() => {
    if (ref === null) return;
    let live = true;
    const late = setTimeout(() => setEffect((known) => known ?? { effect: 'unknown', silent: 'hub' }), EFFECT_WAIT_MS);
    void ipc.invoke('org.enroll.effect', { ref }).then((result) => {
      clearTimeout(late);
      if (!result.ok) failed(result.error);
      if (live) setEffect(result.ok ? result.value : { effect: 'unknown', silent: 'hub' });
    });
    return () => {
      live = false;
      clearTimeout(late);
    };
  }, [ref]);
  return effect;
}

/**
 * Who else holds rights on the machine whose key came, by name: its other owners, and whoever its own ledger gives some, not
 * who is only being given or has only been asked to lose them. Null while unread or where nobody is known to.
 */
function useRightsOn(ref: string | null): string | null {
  const [read, setRead] = useState<{ ref: string; names: string } | null>(null);
  useEffect(() => {
    if (ref === null) return;
    let live = true;
    void Promise.all([ipc.invoke('org.grants.view', { ref }), ipc.invoke('org.view', undefined)]).then(([grants, view]) => {
      if (!live || !grants.ok || !grants.value.ok || !view.ok || view.value === null) return;
      const { members, machines } = view.value;
      const me = members.find((m) => m.you)?.id;
      const owners = machines.find((m) => m.ref === ref)?.owners ?? [];
      const names = (owners === 'org' ? [] : owners.filter((member) => member !== me)).map((member) => `${memberName(members, member)} (${ORG.rightsOwner})`);
      for (const g of grants.value.grants) {
        const rights = g.state === 'on-machine' ? g.rights : (g.now ?? []);
        if (rights.length > 0) names.push(`${memberName(members, g.member)} (${inWords(rights.map((right) => ORG.rightWords[right]))})`);
      }
      if (names.length > 0) setRead({ ref, names: inWords(names) });
    });
    return () => {
      live = false;
    };
  }, [ref]);
  return read !== null && read.ref === ref ? read.names : null;
}

const effectLine = (effect: EnrollEffect, name: string): string => (effect.effect === 'works' ? ORG.reenrollWorks : effect.effect === 'stops' ? ORG.reenrollStops[effect.older] : effect.silent === 'machine' ? ORG.reenrollUnknown.machine(name) : ORG.reenrollUnknown.hub);

function approveOutcome(result: SignResult): Outcome {
  if (result.ok || result.reason === 'enroll-ended') return null; // the status says that it ended, and why
  if (result.reason === 'cancelled') return result.detail === undefined ? null : { text: ORG.enrollEndedDuring, refused: true };
  if (result.reason === 'stale') return { text: [ORG.enrollEndedBefore, result.detail].filter((part) => part !== undefined && part !== '').join(' · '), refused: true };
  return { text: [ORG.notEnrolled, ORG.signReasons[result.reason], result.detail].filter((part) => part !== undefined && part !== '').join(' · '), refused: true };
}

type Props = {
  /** The machine a re-enrollment replaces; null for a new one. */
  replace: ViewMachine | null;
  /** RW11 H2: the chat it was opened from, which the machine is offered to at the end. */
  chat?: AddMachineChat | null;
  /** The running enrollment's generation to take up; null to start one. */
  follow: number | null;
  enrolling: OrgEnrollingStatus;
  may: boolean;
  /** The sign-in standing now (`signInOf`); null while none does. */
  signIn: string | null;
  onClose(): void;
};

export function EnrollSheet({ replace, chat = null, follow, enrolling, may, signIn, onClose }: Props) {
  const open = useOpen();
  const own = useOwnSignIn(signIn);
  const tokens = useRef(0);
  const [name, setName] = useState('');
  const [run, setRun] = useState<EnrollRun>(() => (follow !== null && signIn !== null ? { at: 'running', owner: signIn, generation: follow, token: null, code: null } : { at: 'choosing', refused: null }));
  const [copied, setCopied] = useState<'code' | 'line' | null>(null);
  // An approval in flight, and its answer, each by the generation it was for: shown only beside that run.
  const [approving, setApproving] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<{ generation: number; outcome: Outcome } | null>(null);
  const [approved, setApproved] = useState<{ generation: number; name: string; ref: MachineRef } | null>(null);

  const seen = observed(run, enrolling, signIn);
  if (seen !== run) setRun(seen);
  const generation = generationOf(seen);
  const ours = seen.at === 'running' ? enrolling : null; // the status names this run (observed checked its generation)
  const done = approved !== null && approved.generation === generation ? approved : null;
  const said = outcome !== null && outcome.generation === generation ? outcome.outcome : null;

  const machineName = replace?.name ?? (name.trim() || (ours?.name ?? ''));
  const effect = useEffectOf(replace?.ref ?? null);
  /** MAWS on the machine is older: it threw its old key away as it took the code. */
  const stops = effect?.effect === 'stops' && effect.older === 'machine';
  const [ending, setEnding] = useState(false);
  const [notEnded, setNotEnded] = useState<string | null>(null);
  /** `as`: another name than the field's, taken into it; `same`: the person says it is the computer the name belonged to. */
  const start = ({ as = machineName, same = false }: { as?: string; same?: boolean } = {}) => {
    if (as === '' || own.ended || signIn === null) return;
    const token = ++tokens.current;
    if (replace === null) setName(as);
    setCopied(null);
    setOutcome(null);
    setApproved(null);
    setNotEnded(null);
    setRun({ at: 'starting', owner: signIn, token });
    void ipc.invoke('org.enroll.start', replace === null ? { name: as, ...(same ? { same: true as const } : {}) } : { name: as, replace: replace.ref }).then((result) => {
      if (!open.current) return;
      if (!result.ok) failed(result.error);
      setRun((current) => started(current, token, result.ok ? result.value : null));
    });
  };
  /** RW11 H3: ends the enrollment that holds the name, on the person's press, and starts again. */
  const endOther = (other: EnrollUnderWay) => {
    setEnding(true);
    setNotEnded(null);
    void ipc.invoke('org.enroll.end', { id: other.id }).then((result) => {
      if (!open.current) return;
      setEnding(false);
      if (!result.ok) failed(result.error);
      if (!result.ok || !result.value.ok) return setNotEnded(ORG.endFailed);
      if (result.value.state === 'listed') return setNotEnded(ORG.endListed(machineName));
      start();
    });
  };
  const startOver = () => {
    setRun({ at: 'choosing', refused: null });
    setOutcome(null);
    setApproved(null);
  };
  const approve = () => {
    const candidate = ours?.candidate;
    if (seen.at !== 'running' || candidate == null) return;
    const asked = seen.generation;
    setApproving(asked);
    setOutcome(null);
    void ipc.invoke('org.enroll.approve', { generation: asked, digest: candidate.digest }).then((result) => {
      if (!open.current) return;
      setApproving((current) => (current === asked ? null : current));
      if (!result.ok) failed(result.error);
      else if (result.value.ok) setApproved({ generation: asked, name: candidate.name, ref: candidate.ref as MachineRef });
      else setOutcome({ generation: asked, outcome: approveOutcome(result.value) });
    });
  };
  const close = () => {
    // Its own run alone is cancelled (a running one, since its code can't be shown again; one ended with a problem, to
    // clear it from the page), by its generation, or a start whose run isn't shown yet as null: main cancels nothing
    // else (`not-current`, which needs no word once the sheet has closed). `observed` has already ended the run that left
    // the status or outlived its sign-in.
    if ((seen.at === 'starting' || seen.at === 'running') && done === null) {
      void ipc.invoke('org.enroll.cancel', { generation: seen.at === 'running' ? seen.generation : null }).then((result) => {
        if (!result.ok) failed(result.error);
      });
    }
    onClose();
  };
  const copy = (kind: 'code' | 'line', value: string) => {
    void navigator.clipboard.writeText(value).then(
      () => open.current && setCopied(kind),
      () => open.current && setCopied(null),
    );
  };

  const refused = seen.at === 'choosing' ? seen.refused : null;
  /** RW11 H3: the refusal is a question with answers of its own, in place of Make a code. */
  const choice = refused?.reason === 'name-bound' || refused?.underWay !== undefined;
  const problem = ours?.problem ?? null;
  const candidate = ours?.candidate ?? null;
  const code = seen.at === 'running' ? seen.code : null;
  const pending = approving !== null && approving === generation;
  // A start, or a start again, only under the sheet's own sign-in, and never over another enrollment under way.
  const mayStart = may && !own.ended;
  /** RW11 H3: the enrollment in the way, which the main button ends; `as`: the name it goes by, where the computer is what it holds. */
  const inTheWay = !mayStart ? null : refused?.underWay !== undefined ? { other: refused.underWay, as: null } : problem === 'held' && ours?.underWay !== undefined ? { other: ours.underWay, as: ours.holder } : null;
  const form =
    inTheWay !== null
      ? { submit: ORG.endAndStart, can: !ending, act: () => endOther(inTheWay.other), cancel: ORG.close }
      : seen.at === 'choosing'
      ? { submit: mayStart && !choice ? ORG.makeCode : undefined, can: machineName !== '' && (replace === null || effect !== null), act: () => start(), cancel: ORG.cancel }
      : seen.at === 'ended' || problem !== null
          ? { submit: mayStart ? ORG.startOver : undefined, can: !pending, act: startOver, cancel: ORG.close }
          : { submit: may ? ORG.approve : undefined, can: candidate !== null && !pending, act: approve, cancel: ORG.cancelEnrollment };
  const expires = ours?.expires ?? code?.expires ?? null;
  const rights = useRightsOn(candidate?.ref ?? null);

  // RW11 H2: signed isn't done: the machine is to answer, and to be worked on, as after the way over SSH
  if (done !== null) {
    const again = replace !== null;
    return <ReadySheet machine={done.ref} name={done.name} added={!again} title={again ? ORG.reenrollTitle(done.name) : undefined} lead={again ? ORG.reenrolled(done.name) : undefined} chat={chat} onClose={onClose} />;
  }
  return (
    <Sheet title={replace === null ? ORG.enrollTitle : ORG.reenrollTitle(replace.name)} width="w-[min(520px,90vw)]" onClose={close}>
      <SheetForm submitLabel={form.submit} submitClass={PRIMARY} canSubmit={form.can} onSubmit={form.act} cancelLabel={form.cancel} pressOnly={inTheWay !== null && !inTheWay.other.mine}>
        <div className={`flex flex-col gap-2 text-ui-sm leading-normal${code === null ? '' : ' max-h-[calc(82vh-136px)] overflow-y-auto [&>*]:shrink-0'}`}>
          {seen.at === 'choosing' ? (
            <>
              {replace === null ? (
                <>
                  <label className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-fg-muted">{ORG.machineName}</span>
                    <input aria-label={ORG.machineName} value={name} onChange={(e) => (setName(e.target.value), refused !== null && setRun({ at: 'choosing', refused: null }))} spellCheck={false} autoComplete="off" autoFocus className={INPUT} />
                  </label>
                  <p className="m-0 text-fg-muted">{ORG.enrollNameNote}</p>
                </>
              ) : (
                <>
                  <p className="m-0 text-fg-muted">{ORG.reenrollNote(replace.name)}</p>
                  {effect !== null && <p className={`m-0 ${effect.effect === 'works' ? 'text-fg' : 'text-warning'}`}>{effectLine(effect, replace.name)}</p>}
                  <p className="m-0 text-fg-muted">{ORG.reenrollStolen}</p>
                </>
              )}
              {refused?.reason === 'name-bound' && mayStart ? (
                <div role="alert" className="flex flex-col items-start gap-2">
                  <p className="m-0 text-warning">{ORG.nameBound(machineName)}</p>
                  <span className="flex flex-wrap items-center gap-2">
                    <button type="button" className={SECONDARY} onClick={() => start({ same: true })}>
                      {ORG.sameComputer}
                    </button>
                    {refused.suggest !== undefined && (
                      <button type="button" className={SECONDARY} onClick={() => start({ as: refused.suggest })}>
                        {ORG.otherComputer(refused.suggest)}
                      </button>
                    )}
                  </span>
                </div>
              ) : inTheWay !== null ? (
                <UnderWay name={machineName} {...inTheWay} failed={notEnded} />
              ) : refused !== null && (
                <p role="alert" className="m-0 text-warning">
                  {[ORG.enrollRefusals[refused.reason], SAID.has(refused.reason) ? undefined : refused.detail].filter((part) => part !== undefined && part !== '').join(' · ')}
                </p>
              )}
            </>
          ) : seen.at === 'ended' ? (
            <p className="m-0 text-fg-muted">{seen.why === 'signed-out' ? ORG.enrollSignedOut : ORG.enrollGone}</p>
          ) : inTheWay !== null ? (
            <UnderWay name={machineName} {...inTheWay} failed={notEnded} />
          ) : problem !== null ? (
            <p role="alert" className={`m-0 ${problemTone(problem)}`}>
              {problemLine(ours!)}
            </p>
          ) : candidate !== null ? (
            <>
              <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
                {(['name', 'ref', 'keyId'] as const).map((field) => (
                  <div key={field} className="contents">
                    <dt className="text-fg-muted">{ORG.enrollFields[field]}</dt>
                    <dd className="m-0 font-mono font-semibold break-all text-fg select-all">{candidate[field]}</dd>
                  </div>
                ))}
              </dl>
              <p className="m-0 text-fg">{ORG.enrollCompare}</p>
              {rights !== null && <p className="m-0 text-fg">{ORG.enrollRights(rights)}</p>}
              {ours?.beside === true && expires !== null && <p className="m-0 text-fg-muted">{(stops ? ORG.enrollApproveStopped : ORG.enrollApproveBy)(formatWeekdayClock(Date.parse(expires)))}</p>}
            </>
          ) : (
            <>
              {/* RW11 H3: the mint's own word, whatever was foreseen: this hub ends the old key as the code is used; else the machine's */}
              {replace !== null && (ours?.beside === false || stops) && <p className="m-0 text-warning">{ORG.reenrollStops[ours?.beside === false ? 'hub' : 'machine']}</p>}
              {code !== null ? (
                <>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="max-h-28 min-w-0 flex-1 overflow-y-auto rounded-sm border border-border bg-bg-raised px-2 py-1 font-mono break-all text-fg select-all">{code.value}</span>
                    <button type="button" className={TEXT_ACTION} onClick={() => copy('code', code.value)}>
                      {copied === 'code' ? ORG.copied : ORG.copyCode}
                    </button>
                  </div>
                  <p className="m-0 text-fg-muted">{ORG.enrollCodeNote}</p>
                  {replace === null ? <InstallLine copied={copied === 'line'} copy={(line) => copy('line', line)} /> : (
                    <p className="m-0 text-fg-muted">
                      {ORG.enrollRun} <span className="font-mono text-fg">{ORG.enrollReplaceCommand}</span> {ORG.enrollReplacePaste}
                    </p>
                  )}
                </>
              ) : (
                seen.at === 'running' && seen.token === null && <p className="m-0 text-fg-muted">{ORG.enrollCodeGone}</p>
              )}
              {expires !== null && <p className="m-0 text-fg-muted">{ORG.enrollExpires(formatClock(Date.parse(expires)))}</p>}
              <p className="m-0 text-fg-muted">{ORG.enrollWaiting(ours?.name ?? machineName)}</p>
            </>
          )}
          {/* What a cancel can't withdraw once signed: beside Approve, and while an approval is pending however the enrollment stands */}
          {done === null && (pending || (candidate !== null && problem === null && seen.at === 'running')) && <p className="m-0 text-fg-muted">{ORG.pairDurable}</p>}
          <OutcomeLine outcome={said} />
          {own.ended && done === null && !(seen.at === 'ended' && seen.why === 'signed-out') && <p className="m-0 text-fg-muted">{ORG.enrollSignInEnded}</p>}
          {!may && done === null && <p className="m-0 text-warning">{ORG.enrollCantSign}</p>}
        </div>
      </SheetForm>
    </Sheet>
  );
}

/** RW11 H3: the enrollment that holds the name, or the computer under the name `as`: whose, since when, and what its end does. */
function UnderWay({ name, as, other, failed: line }: { name: string; as: string | null; other: EnrollUnderWay; failed: string | null }) {
  const since = formatWeekdayClock(Date.parse(other.since));
  const who = as !== null && as !== name ? (other.mine ? ORG.underWayAsMine(as, since) : ORG.underWayAs(as, other.by, since)) : other.mine ? ORG.underWayMine(name, since) : ORG.underWay(name, other.by, since);
  return (
    <div role="alert" className="flex flex-col gap-2">
      <p className="m-0 text-warning">
        {who} {other.mine ? ORG.underWayOpen.mine : ORG.underWayOpen.theirs}
      </p>
      {line !== null && <p className="m-0 text-warning">{line}</p>}
    </div>
  );
}

/**
 * Enroll with a code… (the Add machine… picker's last row, board 934): this sheet for a new machine, over the org the
 * shell follows (stores/org-enroll.ts) rather than the page's own read, offering a start only while the menu's own check
 * (`enrollRefusal`, main's) would. A new machine's enrollment this sheet's path started, already running when it opens,
 * is taken up, as the page's Show… does; one an SSH run owns is never (A36: it is that run's, and its keys are compared
 * there).
 */
export function EnrollNewMachine({ chat, onClose }: { chat: AddMachineChat | null; onClose(): void }) {
  const status = useOrgEnroll((s) => (s.status?.state === 'registered' ? s.status : null));
  const may = useOrgEnroll((s) => enrollRefusal(s) === null);
  const enrolling = status?.enrolling ?? null;
  const [follow] = useState(() => (enrolling !== null && enrolling.replace === null && enrolling.owner === 'sheet' ? enrolling.generation : null));
  return <EnrollSheet replace={null} chat={chat} follow={follow} enrolling={enrolling} may={may} signIn={status === null ? null : signInOf(status)} onClose={onClose} />;
}
