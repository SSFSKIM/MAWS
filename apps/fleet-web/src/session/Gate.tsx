// The gate screens (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3; ux-wave's answers 3 and 9): the
// local page's pairing screen is the model (apps/sheet-page/src/pairing/PairingScreen.tsx), one centred column and one
// step a screen. Adding to the Home Screen, on an iPhone's Safari tab and before pairing; the code from a Mac; the
// fingerprint to compare, large and in the mono face, grouped as the Mac shows it; paired, with the sign-in offered.
// Under a coarse pointer every tap target is 44 pixels high and the code's field is 16-pixel text (iOS zooms below it).
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { formatClock } from '@shared/app/date-format';
import { GATE, refusalOf } from './copy';
import type { Me } from './hub';
import { asksToInstall } from './install';
import type { PairingController } from './pairing';

export const PRIMARY =
  'flex h-8 items-center justify-center rounded-sm bg-accent font-medium text-bg outline-accent pointer-coarse:h-11 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-bg-hover disabled:text-fg-faint disabled:hover:opacity-100';
export const QUIET = 'self-center rounded-sm px-2 text-ui-sm text-fg-muted underline-offset-2 outline-accent pointer-coarse:min-h-11 hover:text-fg hover:underline focus-visible:outline-2';

/** One step: a box in the middle of the ground, its heading, and what it holds. */
export function Step({ id, heading, children, below }: { id: string; heading: string; children: ReactNode; below?: ReactNode }) {
  return (
    // the window is no scroller (the app's base styles), so the screen scrolls itself where the window is short
    <main data-fleet-page data-step={id} className="h-full overflow-auto bg-bg text-ui text-fg">
      <div className="flex min-h-full flex-col items-center justify-center gap-3.5 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <section aria-labelledby={`${id}-heading`} className="flex w-full max-w-[420px] flex-col gap-4 rounded-lg border border-border bg-bg-raised p-6">
          <h1 id={`${id}-heading`} className="text-[17px] leading-[1.3] font-semibold">
            {heading}
          </h1>
          {children}
        </section>
        {below}
      </div>
    </main>
  );
}

export function Loading() {
  return (
    <main data-fleet-page data-step="loading" className="flex h-full items-center justify-center bg-bg text-ui-sm text-fg-muted">
      {GATE.loading}
    </main>
  );
}

function InstallStep({ onContinue }: { onContinue(): void }) {
  return (
    <Step
      id="install"
      heading={GATE.install.heading}
      below={
        <button type="button" className={QUIET} onClick={onContinue}>
          {GATE.install.continue}
        </button>
      }
    >
      <p className="-mt-2 text-fg-muted">{GATE.install.what}</p>
      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5">
        {GATE.install.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </Step>
  );
}

/** The sign-in as the gate offers it: the controller's, whether it is under way, and why the last one was refused. */
export type GateSignIn = { start(): void; busy: boolean; refusal: string | null };

function Refusal({ refusal }: { refusal: string | null }) {
  if (refusal === null) return null;
  return (
    <p data-testid="sign-in-refusal" role="alert" className="m-0 text-danger">
      {refusal}
    </p>
  );
}

function PairStep({ controller, note, blocked, signIn, below }: { controller: PairingController; note: string | null; blocked: boolean; signIn?: GateSignIn; below?: ReactNode }) {
  const [code, setCode] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (code.trim() === '' || pairing || blocked) return;
    setPairing(true);
    setRefusal(null);
    try {
      await controller.pair(code);
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      setPairing(false);
    }
  };

  return (
    <Step
      id="pair"
      heading={GATE.pair.heading}
      below={
        <>
          {signIn && (
            <button type="button" className={QUIET} disabled={signIn.busy} onClick={signIn.start}>
              {signIn.busy ? GATE.listed.signingIn : GATE.passkeyHeld}
            </button>
          )}
          {blocked && (
            <button type="button" className={QUIET} onClick={() => void controller.forget()}>
              {GATE.forget}
            </button>
          )}
        </>
      }
    >
      {below}
      <Refusal refusal={signIn?.refusal ?? null} />
      {note !== null && (
        <p data-testid="pair-note" role="status" className="-mt-2 text-fg-muted">
          {note}
        </p>
      )}
      <p className="-mt-2 text-fg-muted">{GATE.pair.what}</p>
      <div className="flex flex-col gap-1.5">
        <span>{GATE.pair.where}</span>
        <code className="rounded-sm border border-border bg-bg px-2.5 py-[7px] font-mono text-ui break-all select-all">{GATE.pair.command}</code>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pair-code">{GATE.pair.label}</label>
          <textarea
            id="pair-code"
            rows={4}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={blocked}
            placeholder={GATE.pair.placeholder}
            aria-invalid={refusal !== null}
            aria-describedby={refusal !== null ? 'pair-refusal' : undefined}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setRefusal(null);
            }}
            className="w-full resize-none rounded-sm border border-border-strong bg-bg px-3 py-2 font-mono text-ui break-all text-fg outline-accent placeholder:text-fg-faint focus:outline-2 focus:-outline-offset-1 disabled:text-fg-faint"
          />
          {refusal !== null && (
            <p id="pair-refusal" role="alert" className="text-danger">
              {refusal}
            </p>
          )}
        </div>
        <button type="submit" disabled={code.trim() === '' || pairing || blocked} className={PRIMARY}>
          {pairing ? GATE.pair.pairing : GATE.pair.submit}
        </button>
      </form>
    </Step>
  );
}

/** The fingerprint as the Mac shows it, `xxxxx-xxxxx`: large, in the mono face. */
function Fingerprint({ value }: { value: string }) {
  return (
    <p data-testid="fingerprint" className="m-0 text-center font-mono text-[28px] leading-tight font-semibold tracking-[0.12em] text-fg select-all">
      {value}
    </p>
  );
}

/** A quiet line the gate shows over its step: what a sign-out could not turn off. */
function Note({ note }: { note: string | null }) {
  if (note === null) return null;
  return (
    <p data-testid="gate-note" role="status" className="m-0 text-ui-sm text-fg-muted">
      {note}
    </p>
  );
}

export function Gate({ controller, me, signIn, note = null }: { controller: PairingController; me: Me; signIn?: GateSignIn; note?: string | null }) {
  const view = useSyncExternalStore(controller.subscribe, controller.view);
  const [continued, setContinued] = useState(false);
  const forget = (
    <button type="button" className={QUIET} onClick={() => void controller.forget()}>
      {GATE.forget}
    </button>
  );

  if (!view.loaded) return <Loading />;
  if (view.foreign) {
    return (
      <Step id="foreign" heading={GATE.foreign.heading} below={forget}>
        <p className="-mt-2 text-fg-muted">{GATE.foreign.what}</p>
      </Step>
    );
  }
  const { record, fingerprint } = view;
  if (record === null || record.state.kind === 'expired' || record.state.kind === 'removed') {
    // Asked before pairing, never over a pairing this browser already has (ux-wave's answer 3).
    if (record === null && !continued && asksToInstall(navigator as Navigator & { standalone?: boolean })) return <InstallStep onContinue={() => setContinued(true)} />;
    const pairNote = record === null ? null : record.state.kind === 'expired' ? GATE.pair.expired : GATE.pair.removed;
    return <PairStep controller={controller} note={pairNote} blocked={record?.state.kind === 'removed'} signIn={signIn} below={<Note note={note} />} />;
  }
  if (record.state.kind === 'pending') {
    return (
      <Step
        id="pending"
        heading={GATE.pending.heading}
        below={
          <button type="button" className={QUIET} onClick={() => void controller.forget()}>
            {GATE.pending.cancel}
          </button>
        }
      >
        {fingerprint !== null && <Fingerprint value={fingerprint} />}
        <p className="m-0 text-fg">{GATE.pending.what}</p>
        <p role="status" className="m-0 text-ui-sm text-fg-muted">
          {GATE.pending.waiting(formatClock(Date.parse(record.state.expires)))}
        </p>
      </Step>
    );
  }
  return (
    <Step
      id="listed"
      heading={GATE.listed.heading}
      below={
        <>
          {forget}
          <p className="m-0 max-w-[420px] text-center text-ui-sm text-fg-muted">{GATE.forgetWhat}</p>
        </>
      }
    >
      <p className="-mt-2 text-fg-muted">{GATE.listed.what(me.org.name)}</p>
      <Note note={note} />
      <Refusal refusal={signIn?.refusal ?? null} />
      <button type="button" className={PRIMARY} disabled={signIn === undefined || signIn.busy} onClick={signIn?.start}>
        {signIn?.busy ? GATE.listed.signingIn : GATE.listed.signIn}
      </button>
    </Step>
  );
}
