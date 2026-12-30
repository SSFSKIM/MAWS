// ssh's questions, each a dialog over the run's sheet (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, A12 to A15, §13; also over a machine's page, for what is done to its MAWS there, RW11 H5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
// The kind and the origin are main's (A13); the dialog names the origin and never the destination in its place:
// a first contact (A14, Claude Desktop's model: the key type and fingerprint in their own box, Cancel and Trust and
// connect; the focus is on Cancel, so that Return trusts nothing nobody looked at), a password, a local key's passphrase (marked as this Mac's), a server's challenge (its text drawn as the
// server's own, quoted in its own box, never a label or a title), and ssh's own confirm and notice. A question whose
// origin is not the destination says it is on the way. The answer goes to main once (`ssh.add.answer`, at most the
// wire's 4096 characters) and is held nowhere else; a send that fails is released, so it can be answered again. Cancel,
// Esc and the dialog's close answer null; once an answer is on its way, they stop the run, so they work at every point.
import { useState } from 'react';
import type { SshPromptShown } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { FIELD, PRIMARY } from '../sessions/ui';
import { ADD } from './copy';
import { unanswered } from './start';

const ANSWER_MAX = 4096; // `ssh.add.answer`'s bound (schema/ssh.ts)

type Origin = Extract<SshPromptShown, { kind: 'password' }>['origin'];

/** The host a question concerns, or null for this Mac or an unknown one. */
const hostOf = (origin: Origin): string | null => (origin.kind === 'host' ? origin.host : null);
/** A13: "It is on the way to {host}." for a question whose origin is a host that is not the destination. */
const onTheWay = (origin: Origin, host: string): string | null => (origin.kind === 'host' && !origin.destination ? ADD.onTheWay(host) : null);

/** `of`: whose run asks: the one that adds a machine, or one that keeps a machine's MAWS (@shared/machine/update). */
export function Question({ of = 'ssh.add', run, host, title: sheetTitle, prompt }: { of?: 'ssh.add' | 'ssh.upkeep'; run: number; host: string; title: string; prompt: SshPromptShown }) {
  const [answer, setAnswer] = useState('');
  const [sent, setSent] = useState(false);
  const [failedLine, setFailed] = useState<string | null>(null); // a call that failed, under the buttons that sent it
  const send = (value: string | null) => {
    if (sent) return;
    setSent(true);
    setFailed(null);
    setAnswer(''); // held only until it is sent (A15)
    void ipc.invoke(`${of}.answer`, { run, prompt: prompt.id, answer: value }).then((result) => {
      if (result.ok) return;
      setFailed(unanswered(`${of}.answer`, result.error)[0]);
      setSent(false); // not delivered: the person answers again
    });
  };
  // before an answer is sent, the question's own cancel; after, the run's (the answer may be on its way to ssh)
  const cancel = () => {
    if (!sent) return send(null);
    void ipc.invoke(`${of}.cancel`, { run }).then((result) => !result.ok && setFailed(unanswered(`${of}.cancel`, result.error)[0]));
  };
  const muted = (line: string | null) => line !== null && <p className="m-0 text-fg-muted">{line}</p>;
  const failure = failedLine !== null && (
    <p role="alert" className="m-0 text-ui-sm text-warning">
      {failedLine}
    </p>
  );

  switch (prompt.kind) {
    case 'host-key': {
      const origin = hostOf(prompt.origin) ?? host;
      return (
        <Sheet title={ADD.hostKeyTitle(origin)} width="w-[min(500px,90vw)]" onClose={cancel} data-ssh-question="host-key">
          <SheetForm canSubmit={!sent} onSubmit={() => send('yes')} submitLabel={ADD.trust} submitClass={PRIMARY} cancelLabel={ADD.cancel} after={failure}>
            <div className="flex flex-col gap-2 text-ui-sm leading-normal">
              <p className="m-0 text-fg">{prompt.kept === false ? ADD.hostKeyNotKept : ADD.hostKeyBody}</p>
              {muted(onTheWay(prompt.origin, host))}
              <div className="flex flex-col gap-1 rounded-sm border border-border-strong bg-bg-raised p-3 font-mono break-all">
                {prompt.fingerprint === null ? (
                  <span className="whitespace-pre-wrap text-fg select-all">{prompt.text}</span>
                ) : (
                  <>
                    <span className="text-fg">{origin}</span>
                    {prompt.keyType !== null && <span className="text-fg-muted">{prompt.keyType}</span>}
                    <span className="text-fg select-all">{prompt.fingerprint}</span>
                  </>
                )}
              </div>
              {prompt.keyType !== null && <p className="m-0 text-fg-muted">{ADD.hostKeyCheck(prompt.keyType.toLowerCase())}</p>}
            </div>
          </SheetForm>
        </Sheet>
      );
    }
    case 'password':
    case 'passphrase': {
      const title = prompt.kind === 'password' ? ADD.passwordTitle(hostOf(prompt.origin) ?? host) : ADD.passphraseTitle(prompt.key);
      const again = prompt.again ? (prompt.kind === 'password' ? ADD.passwordAgain : ADD.passphraseAgain) : null;
      return (
        <Sheet title={title} onClose={cancel} data-ssh-question={prompt.kind}>
          <SheetForm canSubmit={!sent} onSubmit={() => send(answer)} submitLabel={ADD.connectButton} submitClass={PRIMARY} cancelLabel={ADD.cancel} after={failure}>
            <div className="flex flex-col gap-2 text-ui-sm leading-normal">
              {again !== null && (
                <p role="alert" className="m-0 text-warning">
                  {again}
                </p>
              )}
              {prompt.kind === 'passphrase' && <p className="m-0 text-fg">{ADD.localKey}</p>}
              <input type="password" aria-label={title} value={answer} maxLength={ANSWER_MAX} onChange={(event) => setAnswer(event.target.value.slice(0, ANSWER_MAX))} autoFocus autoComplete="off" spellCheck={false} className={FIELD} />
              {muted(ADD.notSaved)}
              {prompt.kind === 'password' && muted(onTheWay(prompt.origin, host))}
            </div>
          </SheetForm>
        </Sheet>
      );
    }
    case 'challenge': {
      const named = hostOf(prompt.origin);
      const title = named === null ? ADD.unknownAsks(host) : ADD.asks(named);
      return (
        <Sheet title={title} onClose={cancel} data-ssh-question="challenge">
          <SheetForm canSubmit={!sent} onSubmit={() => send(answer)} submitLabel={ADD.connectButton} submitClass={PRIMARY} cancelLabel={ADD.cancel} after={failure}>
            <div className="flex flex-col gap-2 text-ui-sm leading-normal">
              <ServerText text={prompt.text} />
              <input type="password" aria-label={title} value={answer} maxLength={ANSWER_MAX} onChange={(event) => setAnswer(event.target.value.slice(0, ANSWER_MAX))} autoFocus autoComplete="off" spellCheck={false} className={FIELD} />
              {muted(ADD.notSaved)}
              {muted(onTheWay(prompt.origin, host))}
            </div>
          </SheetForm>
        </Sheet>
      );
    }
    case 'confirm':
    case 'notice':
      return (
        <Sheet title={sheetTitle} onClose={cancel} data-ssh-question={prompt.kind}>
          <SheetForm focusSubmit canSubmit={!sent} onSubmit={() => send('yes')} submitLabel={prompt.kind === 'confirm' ? ADD.continue : undefined} submitClass={PRIMARY} cancelLabel={ADD.cancel} after={failure}>
            <p className="m-0 text-ui-sm whitespace-pre-wrap text-fg">{prompt.text}</p>
          </SheetForm>
        </Sheet>
      );
  }
}

/** A server's own words, quoted in their own box under "From the server": never a label, a title or the dialog's voice. */
function ServerText({ text }: { text: string }) {
  return (
    <figure className="m-0 flex flex-col gap-1">
      <figcaption className="text-fg-muted">{ADD.fromServer}</figcaption>
      <blockquote data-server-text className="m-0 max-h-40 overflow-auto rounded-sm border border-border border-l-2 border-l-border-strong bg-bg-raised px-2 py-1.5 font-mono whitespace-pre-wrap text-fg">
        {text}
      </blockquote>
    </figure>
  );
}
