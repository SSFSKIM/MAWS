// The other end of EnrollSheet. Reads only this Mac, independently of the member signed in here.
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CommandInput } from '@shared/ipc/schema';
import { enrollmentProblems, enrollmentRefusals, type LocalEnrollment as Standing, type LocalRefusal } from '@shared/machine/local-enrollment';
import { ipc } from '../../ipc/client';
import { Sheet, SheetForm } from '../../sessions/Sheet';
import { PRIMARY } from '../../sessions/ui';
import { ORG } from '../copy';
import { INPUT, Setting, TEXT_ACTION } from '../parts';

const words = ORG.here;
type Read = Exclude<Standing, { state: 'refused' }>;

export function LocalEnrollment() {
  const [standing, setStanding] = useState<Read | null>(null);
  const [problem, setProblem] = useState<LocalRefusal | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [entered, setEntered] = useState(false);
  const [ended, setEnded] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const phase = standing?.state;
  const waiting = standing?.state === 'waiting' ? standing : null;

  async function ask(input: CommandInput<'org.localEnrollment'>) {
    const id = ++latest.current;
    const act = input.action === 'start' || input.action === 'end';
    if (act) {
      setBusy(true);
      setProblem(null);
    }
    const reply = await ipc.invoke('org.localEnrollment', input);
    if (id !== latest.current) return;
    if (act) setBusy(false);
    const word = reply.ok ? reply.value : { state: 'refused' as const, reason: 'unavailable' as const };
    if (word.state === 'refused') {
      setProblem(word.reason);
      return;
    }
    if (open && waiting !== null && (word.state === 'empty' || word.keyId !== waiting.keyId)) setEnded(true);
    setStanding(word);
    if (word.state !== 'waiting' && word.refusal) setProblem(word.refusal);
    else if (act || phase !== word.state || problem === 'unavailable') setProblem(null);
  }

  // A read overtaken by a press cannot decide it. Closing the sheet stops no work, even during a start.
  const read = useEffectEvent(() => ask(open && waiting ? { action: 'watch', keyId: waiting.keyId } : { action: 'read' }));
  useEffect(() => {
    if (busy) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      await read();
      if (live) timer = setTimeout(() => void check(), phase === 'waiting' ? 2000 : 10_000);
    };
    if (phase === undefined || (open && phase !== 'approved')) void check();
    else timer = setTimeout(() => void check(), phase === 'approved' ? 10_000 : 2000); // it can be removed, or take a new key, meanwhile
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [phase, busy, open]);

  const close = () => {
    setOpen(false);
    setEntered(false);
    setEnded(false);
  };
  const start = () => {
    const input = field.current;
    if (!input || busy) return;
    const code = input.value.trim();
    input.value = '';
    setEntered(false);
    if (code) void ask({ action: 'start', code });
  };
  if (!open && standing?.state === 'approved') return null;
  if (standing === null && problem === null) return null;
  const choosing = standing?.state === 'empty' && !ended;
  return (
    <>
      <Setting label={words.label} line={standing === null && problem ? enrollmentRefusals[problem] : words.note}>
        <button type="button" className={TEXT_ACTION} onClick={() => {
          if (standing === null) void ask({ action: 'read' });
          else {
            setEnded(false);
            setOpen(true);
          }
        }}>{standing === null ? words.retry : waiting || busy ? words.show : words.open}</button>
      </Setting>
      {open && (
        <Sheet title={words.title} onClose={close}>
          <SheetForm
            cancelLabel={ORG.close}
            submitLabel={choosing ? words.next : undefined}
            submitWait={busy && choosing ? words.sending : null}
            submitClass={PRIMARY}
            canSubmit={entered && !busy}
            onSubmit={start}
            extra={!ended && waiting?.canEnd && (
              <button type="button" className={TEXT_ACTION} disabled={busy} onClick={() => void ask({ action: 'end', keyId: waiting.keyId })}>
                {words.end}
              </button>
            )}
          >
            <div className="-m-1 flex max-h-[calc(82vh-128px)] flex-col gap-3 overflow-y-auto p-1 [&>*]:shrink-0">
              {ended ? <p className="m-0">{words.ended}</p> : standing?.state === 'approved' ? (
                <p className="m-0">{words.approved(standing.name)}</p>
              ) : waiting ? (
                <>
                  <p className="m-0">{words.compare}</p>
                  <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ui-sm">
                    {waiting.org && (
                      <>
                        <dt className="text-fg-muted">{words.org}</dt>
                        <dd className="m-0 font-mono select-text">{waiting.org}</dd>
                      </>
                    )}
                    {(['name', 'ref', 'keyId'] as const).map((key) => (
                      <div key={key} className="contents">
                        <dt className="text-fg-muted">{ORG.enrollFields[key]}</dt>
                        <dd className="m-0 font-mono select-text">{waiting[key]}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="m-0 text-ui-sm text-fg-muted">{waiting.problem ? enrollmentProblems[waiting.problem] : waiting.canEnd ? words.wait : words.older}</p>
                </>
              ) : (
                <>
                  <p className="m-0 text-ui-sm text-fg-muted">{words.enter}</p>
                  <label className="flex flex-col gap-1">
                    {words.code}
                    <input type="password" ref={field} autoFocus autoComplete="off" spellCheck={false} disabled={busy} className={INPUT} onChange={(e) => setEntered(Boolean(e.target.value.trim()))} />
                  </label>
                </>
              )}
              {problem !== null && <p role="alert" className="m-0 text-ui-sm text-warning">{enrollmentRefusals[problem]}</p>}
            </div>
          </SheetForm>
        </Sheet>
      )}
    </>
  );
}
