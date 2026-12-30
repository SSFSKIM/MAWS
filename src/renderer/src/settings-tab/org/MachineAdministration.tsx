// A machine's administration on its own page (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The
// page"): what its row in Settings › Org has, its owners, who else may use it, its key and removing it, with the same sheets
// and under the same rules (./MachineRow.tsx, ./MachinesGroup.tsx). Nothing of it is read before it is opened: its rights are
// the machine's own word, asked of the machine.
import { useEffect, useState, type ReactNode } from 'react';
import { formatClock } from '@shared/app/date-format';
import type { OrgChange, OrgStatus, OrgView } from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { MACHINE } from '../../machine/copy';
import { Part } from '../../machine/Part';
import { DisclosureBody } from '../../ui/disclosure';
import { ChevronDownIcon } from '../../ui/icons';
import { QuietSpinner } from '../../ui/spinner';
import { ORG } from '../copy';
import { TEXT_ACTION } from '../parts';
import { ChangeSheet } from './ChangeSheet';
import { EnrollSheet } from './EnrollSheet';
import { GrantSheet, RegrantSheet, type GrantDraft } from './GrantSheet';
import { Rights, useGrantsView } from './MachineRow';
import { inWords, memberName, OutcomeLine, signInOf, Unread, useDisclosed, type Outcome, type Registered, type ViewMachine } from './parts';

/** The org as main holds it, read while `on`, and again at each change of it. */
function useOrg(on: boolean): { status: OrgStatus | null; view: OrgView | null; failed: boolean } {
  const [held, setHeld] = useState<{ status: OrgStatus | null; view: OrgView | null; failed: boolean }>({ status: null, view: null, failed: false });
  useEffect(() => {
    if (!on) return;
    let live = true;
    let latest = 0;
    const read = async () => {
      const mine = ++latest;
      const [status, view] = await Promise.all([ipc.invoke('org.status', undefined), ipc.invoke('org.view', undefined)]);
      if (live && mine === latest) setHeld((was) => ({ status: status.ok ? status.value : was.status, view: view.ok ? view.value : was.view, failed: !status.ok || !view.ok }));
    };
    void read();
    const off = ipc.on('org.changed', () => void read());
    return () => {
      live = false;
      off();
    };
  }, [on]);
  return held;
}

const ownersOf = (view: OrgView, { owners }: ViewMachine): string => (owners === 'org' ? ORG.ownedByOrg : inWords(owners.map((id) => (view.members.find((m) => m.id === id)?.you === true ? 'You' : memberName(view.members, id)))));

/** Who can give the person the right they lack, by name. */
export function MayGive({ machine }: { machine: MachineRef }) {
  const { view } = useOrg(true);
  const found = view?.machines.find(({ ref }) => ref === machine);
  if (view == null || found === undefined) return null;
  return <>{MACHINE.canGive(found.owners === 'org' ? 'An admin of the org' : inWords(found.owners.map((id) => memberName(view.members, id))))}</>;
}

export function MachineAdministration({ machine, name }: { machine: MachineRef; name: string }) {
  const disclosed = useDisclosed();
  return (
    <Part label={MACHINE.parts.administration} name="administration">
      <button type="button" aria-expanded={disclosed.open} aria-controls={disclosed.open ? disclosed.id : undefined} onClick={disclosed.toggle}
        className="flex h-(--row-h) w-full cursor-default items-center gap-2 rounded-sm px-2 text-left text-fg-muted outline-focus select-none hover:bg-bg-hover focus-visible:outline-2">
        <span className="min-w-0 truncate">{MACHINE.administration}</span>
        <ChevronDownIcon className={`ml-auto size-3.5 transition-transform motion-reduce:transition-none ${disclosed.open ? '' : '-rotate-90'}`} />
      </button>
      <DisclosureBody open={disclosed.open} id={disclosed.id}>
        <Opened machine={machine} name={name} />
      </DisclosureBody>
    </Part>
  );
}

function Opened({ machine, name }: { machine: MachineRef; name: string }) {
  const { status, view, failed } = useOrg(true);
  const found = view?.machines.find(({ ref }) => ref === machine);
  if (status?.state === 'registered' && view != null && found !== undefined) return <Rows machine={found} view={view} status={status} />;
  if (!failed && (status === null || view === null)) return <div className="flex h-(--row-h) items-center px-2"><QuietSpinner label={ORG.reading} /></div>;
  return <p className="m-0 px-2 py-[5px] text-ui-sm text-fg-muted">{status !== null && status.state !== 'registered' ? ORG.notSignedIn : failed ? MACHINE.notRead : MACHINE.gone(name)}</p>;
}

type Sheet = { signIn: string } & ({ at: 'grant'; draft: GrantDraft | null } | { at: 'regrant' } | { at: 'change'; title: string; change: OrgChange } | { at: 'enroll'; follow: number | null });

function Rows({ machine, view, status }: { machine: ViewMachine; view: OrgView; status: Registered }) {
  const signIn = signInOf(status);
  const grants = useGrantsView(machine.ref, signIn);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  if (sheet !== null && sheet.signIn !== signIn) setSheet(null); // the sign-in it opened under has ended
  const { name, ref, certified, keyId } = machine;
  const may = view.maySign && !certified;
  const admin = view.members.find((m) => m.you)?.role === 'admin';
  const enrolling = status.enrolling?.replace === ref ? status.enrolling : null;
  const damaged = grants.view?.ok === false && grants.view.reason === 'damaged';
  const mayGrant = machine.mayGrant && !damaged;
  const shown = grants.view?.ok === true ? grants.view : null;
  const unread = grants.view?.ok === false ? (damaged ? ORG.grantsDamaged : ORG.grantsUnread(name, ORG.grantRefusals[grants.view.reason])) : shown === null && grants.failed ? ORG.grantsUnread(name) : null;
  const open = (next: { [K in Sheet['at']]: Omit<Extract<Sheet, { at: K }>, 'signIn'> }[Sheet['at']]) => {
    if (signIn === null) return;
    setOutcome(null);
    if (next.at === 'grant' || next.at === 'regrant') grants.reload();
    setSheet({ ...next, signIn } as Sheet);
  };
  const close = () => setSheet(null);
  return (
    <div className="pb-1">
      <Row label={MACHINE.owners} act={may && <Act onPress={() => open({ at: 'change', title: ORG.changeTitles['machine.owners'](name), change: { kind: 'machine.owners', ref, owners: machine.owners } })}>{ORG.ownersAction}</Act>}>
        {certified && machine.delegation !== null ? ORG.certifiedOwners(machine.delegation) : ownersOf(view, machine)}
      </Row>
      <Row label={MACHINE.mayUse} act={mayGrant && signIn !== null && <Act onPress={() => open({ at: 'grant', draft: null })}>{ORG.grant}</Act>}>
        {unread !== null ? <Unread line={unread} retry={grants.reload} />
        : shown === null ? (signIn === null ? <span className="text-fg-muted">{ORG.notSignedIn}</span> : <QuietSpinner label={ORG.reading} />)
        : shown.grants.length === 0 && shown.missing.length === 0 && shown.live ? <span className="text-fg-muted">{MACHINE.nobodyElse}</span>
        : <Rights machine={machine} view={view} shown={shown} mayGrant={mayGrant} signAgain={(draft) => open({ at: 'grant', draft })} regrant={() => open({ at: 'regrant' })} />}
      </Row>
      <Row label={MACHINE.key} act={may && admin && enrolling === null && <Act onPress={() => open({ at: 'enroll', follow: null })}>{ORG.reenroll}</Act>}>
        <span className="font-mono text-[12px] text-fg-muted select-text">{keyId}</span>
        {enrolling !== null && (
          <>
            <span className={enrolling.problem === null ? 'text-fg-muted' : 'text-warning'}>{enrolling.problem === null ? ORG.reenrollingUntil(formatClock(Date.parse(enrolling.expires))) : ORG.enrollProblems[enrolling.problem]}</span>
            <Act onPress={() => open({ at: 'enroll', follow: enrolling.generation })}>{ORG.enrollShow}</Act>
          </>
        )}
      </Row>
      {may && (
        <Row label={MACHINE.remove} act={<Act danger onPress={() => open({ at: 'change', title: ORG.changeTitles['machine.drop'](name), change: { kind: 'machine.drop', ref, revoke: false } })}>{MACHINE.removeAct(name)}</Act>}>
          <span className="text-fg-muted">{MACHINE.nothingDeleted(name)}</span>
        </Row>
      )}
      {!may && !certified && <p className="m-0 px-2 py-1 text-ui-sm text-fg-muted">{MACHINE.onlyAdmins}</p>}
      <div className="px-2"><OutcomeLine outcome={outcome} /></div>
      {sheet?.at === 'grant' && <GrantSheet machine={machine} members={view.members} grants={shown} unread={unread} onRetry={grants.reload} may={mayGrant} draft={sheet.draft} onClose={close} onSaved={setOutcome} />}
      {sheet?.at === 'regrant' && <RegrantSheet machine={machine} members={view.members} grants={shown} unread={unread} onRetry={grants.reload} may={mayGrant} onClose={close} onSaved={setOutcome} />}
      {sheet?.at === 'change' && <ChangeSheet title={sheet.title} change={sheet.change} members={view.members} may={may} signIn={signIn} onClose={close} onSigned={(version) => setOutcome({ text: ORG.signed(version), refused: false })} />}
      {sheet?.at === 'enroll' && <EnrollSheet replace={machine} follow={sheet.follow} enrolling={status.enrolling} may={may} signIn={signIn} onClose={close} />}
    </div>
  );
}

/** What it is, what it is now, and the act that changes it at the end; the act under it where there is no room. */
function Row({ label, act, children }: { label: string; act?: ReactNode; children: ReactNode }) {
  return (
    <div data-admin-row="" className="grid min-h-(--row-h) grid-cols-[88px_minmax(0,1fr)_auto] items-start gap-x-2 px-2 py-[5px] @xl/machine:grid-cols-[104px_minmax(0,1fr)_auto]">
      <span className="text-ui-sm leading-5 text-fg-muted">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 leading-5 [overflow-wrap:anywhere]">{children}</div>
      <span className="-my-px">{act}</span>
    </div>
  );
}
const Act = ({ onPress, danger = false, children }: { onPress(): void; danger?: boolean; children: ReactNode }) => (
  <button type="button" className={`${TEXT_ACTION} ${danger ? 'text-danger! hover:text-danger!' : ''}`} onClick={onPress}>{children}</button>
);
