// The remote setup's sheet (P5 O7 M9, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Remote setup";
// remote-setup.ts for the reads and the act). For a project with no checkout on the chosen machine: which of its folders
// holds it (the word cut, W166: no paragraph first; the privacy warning comes when a private folder is opened), the
// other checkouts' paths listed first, then the machine's home a page at a time (N175: a quiet spinner while it is read); the chosen folder's trust read there, its trust card shown when it isn't
// trusted (accepted, the spawn carries `trust: 'accepted'`), then the folder registered (Touch ID) and the New chat tab
// pointed at it. For a registered checkout the machine refused untrusted at Send: its trust card alone, then the Send
// again. Every step has a way back or out; a refusal is said in words and leaves the sheet where it was.
// 2026-11-06 (the machine first): the sheet is "New project" on the machine, naming no org project: any folder there, git
// or not, becomes a project of its own and the tab's place there (its project's name on the chip); the other checkouts'
// paths are suggested when the tab's local project has an org project. The trust card of the machine's home (a chat in no
// project there, `~`) reads that home's trust by its name.
import { useEffect, useRef, useState } from 'react';
import type { FolderEntry } from '@shared/ipc/schema/machine';
import type { TrustState } from '@shared/sessions/trust';
import { elsewhereFor, sayFolder } from '../ipc/place';
import { closeDialog, useDialogs } from './dialogs';
import { checkToStart, sayNoTools } from './chosen-folder';
import { useRemoteSpawn, type SpawnTarget } from './remote-spawn';
import { discardChat } from '../keymap/actions-runtime'; // RW9 F2
import { BEFORE_CHAT } from './folder-words';
import { goToFolder, holdsNothing, moveFiles, openIn, showFiles } from './open-folder';
import { checkTrust, listFolders, openFolderThere, registerFolder, SETUP_WORDS, type FolderPage, type SetupRequest } from './remote-setup';
import { QuietSpinner } from '../ui/spinner';
import { Sheet } from './Sheet';
import { TrustCard } from './TrustCard';
import { PRIMARY, QUIET, SECONDARY } from './ui';
import { UnavailableButton } from '../ui/tip';

// A greyed primary button drawn `aria-disabled` (board ticket 815), as PRIMARY draws a `disabled` one.
const PRIMARY_UNAVAILABLE = 'aria-disabled:cursor-default aria-disabled:border-fg-faint aria-disabled:bg-fg-faint aria-disabled:hover:bg-fg-faint';

type FolderRequest = Extract<SetupRequest, { kind: 'folder' }>;
type Step =
  | { kind: 'browse' }
  | { kind: 'confirmOpen'; entry: FolderEntry }
  | { kind: 'busy'; words: string; quiet: boolean } // quiet: a read, under the quiet spinner its words name (N182); else the words stand (Touch ID's)
  | { kind: 'trust'; directory: string; trust: TrustState };

const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
// Whether `request`'s sheet is still the dialog shown: a read or the act answering after Cancel, Escape or a replacing
// dialog applies nothing, and closes nothing but its own sheet.
const showing = (request: SetupRequest) => {
  const open = useDialogs.getState().open;
  return open?.kind === 'remoteSetup' && open.request === request;
};
const ROW = 'flex h-7 w-full cursor-default items-center gap-2 rounded-sm px-2 text-left text-ui outline-accent hover:bg-bg-hover focus-visible:outline-2';

export function RemoteSetupSheet({ request }: { request: SetupRequest }) {
  if (request.kind === 'add') return <AddSetup request={request} />;
  return request.kind === 'folder' ? <FolderSetup request={request} /> : <TrustSetup request={request} />;
}

// The trust of a registered checkout: read at once, its card, and the Send asked again once it is accepted.
function TrustSetup({ request }: { request: Extract<SetupRequest, { kind: 'trust' }> }) {
  const { target } = request;
  const [trust, setTrust] = useState<TrustState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const { checkout } = target;
    if (checkout === null) return; // a refused Send had a place: only that place's trust is asked
    let live = true;
    void checkTrust(target.machine, target.name, checkout, target.folder?.binding).then((read) => {
      if (!live || !showing(request)) return;
      if (read.ok) setTrust(read.trust);
      else setError(read.words);
    });
    return () => {
      live = false;
    };
  }, [request, target]);
  const accept = () => {
    if (!showing(request)) return;
    useRemoteSpawn.getState().choose(request.tab, { ...target, trust: 'accepted' });
    closeDialog();
    request.then?.();
  };
  return (
    <Sheet title={SETUP_WORDS.trustTitle(target.name)} width="w-[min(480px,90vw)]">
      {trust !== null ? (
        <TrustCard trust={trust} busy={false} acceptLabel={SETUP_WORDS.trustAndStart} onAccept={accept} onDecline={closeDialog} />
      ) : (
        <div className="flex flex-col gap-3">
          {error !== null ? (
            <Alert words={error} />
          ) : (
            target.checkout !== null && ( // N182: the read's quiet spinner, standing only while the read is out
              <div className="flex">
                <QuietSpinner label={SETUP_WORDS.checking(target.name)} />
              </div>
            )
          )}
          <div className="flex justify-end">
            <button type="button" className={SECONDARY} onClick={closeDialog}>
              {SETUP_WORDS.close}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

// RW9 F1: a chat's Send in an opened folder that is no project there yet. What starting adds there is said first, since
// others can see it; then the machine's trust card where the folder isn't trusted, then Touch ID, then the Send again.
function AddSetup({ request }: { request: Extract<SetupRequest, { kind: 'add' }> }) {
  const { target, tab } = request;
  const { machine, name, checkout } = target;
  const [trust, setTrust] = useState<TrustState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void checkTrust(machine, name, checkout!).then((read) => {
      if (!live) return;
      if (read.ok) setTrust(read.trust);
      else setError(read.words);
    });
    return () => {
      live = false;
    };
  }, [machine, name, checkout]);
  const add = async (accepted: boolean) => {
    setBusy(true);
    setError(null);
    // the folder may be another since the sheet opened, and that one is nobody's to add
    const check = await checkToStart(tab, target);
    if (!showing(request)) return;
    if (check === 'changed') return closeDialog();
    if (!check.ok) return (setBusy(false), setError(check.words));
    const added = await registerFolder(machine, name, checkout!);
    if (!showing(request)) return;
    setBusy(false);
    if (!added.ok) return setError(added.words);
    if (added.checkout !== checkout) return setError(BEFORE_CHAT.filedElsewhere(name, added.checkout)); // the start would go there and not to the folder
    useRemoteSpawn.getState().choose(tab, { ...target, checkout: added.checkout, label: added.label, ...(accepted && { trust: 'accepted' as const }) });
    closeDialog();
    request.then();
  };
  return (
    <Sheet title={BEFORE_CHAT.start(name)} width="w-[min(480px,90vw)]">
      <div className="flex flex-col gap-3">
        <p className="m-0 font-mono text-ui-sm break-all text-fg-muted">{checkout}</p>
        <p className="m-0">{BEFORE_CHAT.adds(name)}</p>
        {trust !== null && !trust.trusted ? (
          <TrustCard trust={trust} busy={busy} acceptLabel={SETUP_WORDS.trustAndStart} onAccept={() => void add(true)} onDecline={closeDialog} />
        ) : (
          <div className="flex items-center justify-end gap-2">
            {trust === null && error === null && <QuietSpinner label={SETUP_WORDS.checking(name)} />}
            <button type="button" className={SECONDARY} onClick={closeDialog}>
              Cancel
            </button>
            <button type="button" className={PRIMARY} disabled={trust === null || busy} onClick={() => void add(false)}>
              {BEFORE_CHAT.addAndStart}
            </button>
          </div>
        )}
        {busy && (
          <p role="status" className="m-0 text-ui-sm text-fg-muted">
            {SETUP_WORDS.registering(name)}
          </p>
        )}
        {error !== null && <Alert words={error} />}
      </div>
    </Sheet>
  );
}

function FolderSetup({ request }: { request: FolderRequest }) {
  const { machine, name, home } = request;
  const [path, setPath] = useState<string | null>(null); // the folder shown; null: the home
  const [page, setPage] = useState<FolderPage>(request.first);
  const reads = useRef(0); // the folder reads out: the page shown stays while one is, under the quiet spinner (N175)
  const [reading, setReading] = useState(false);
  const [opened, setOpened] = useState<readonly string[]>([]); // the private folders the person opened
  const [step, setStep] = useState<Step>({ kind: 'browse' });
  const [error, setError] = useState<string | null>(null);
  const label = (at: string) => (home !== null && within(at, home) ? `~${at.slice(home.length)}` : at);

  const show = async (next: string | null, open = opened, cursor?: string) => {
    setError(null);
    const inside = next !== null && open.some((root) => within(next, root));
    reads.current += 1;
    setReading(true);
    const read = await listFolders(machine, name, { path: next, ...(inside && { open: true }), ...(cursor !== undefined && { cursor }) });
    reads.current -= 1;
    if (reads.current === 0) setReading(false);
    if (!read.ok) return setError(read.words);
    setPath(next);
    setPage((before) => (cursor !== undefined ? { entries: [...before.entries, ...read.page.entries], cursor: read.page.cursor } : read.page));
  };
  const enter = (entry: FolderEntry) => {
    if (entry.protected && !opened.some((root) => within(entry.path, root))) setStep({ kind: 'confirmOpen', entry });
    else void show(entry.path);
  };
  const openPrivate = (entry: FolderEntry) => {
    const now = [...opened, entry.path];
    setOpened(now);
    setStep({ kind: 'browse' });
    void show(entry.path, now);
  };
  const up = () => {
    if (path === null) return;
    const parent = parentOf(path);
    void show(home !== null && within(parent, home) && parent !== home ? parent : null);
  };

  // the chosen folder: its trust read there, its card when it isn't trusted, then registered
  const use = async (directory: string) => {
    setError(null);
    if (request.opens === true) {
      setStep({ kind: 'busy', words: SETUP_WORDS.opening, quiet: true });
      const opening = await openFolderThere(machine, name, directory, opened.some((root) => within(directory, root)));
      if (!showing(request)) return;
      if (!opening.ok) return fail(opening.words);
      // RW9 F2: a folder that is open is gone to, unless this chat holds something of the person's, which was meant for it
      const { checkout, folder } = opening.target;
      const open = holdsNothing(request.tab) ? openIn({ machine, path: checkout!, id: folder!.id }, request.tab) : null;
      closeDialog();
      if (open !== null) {
        const held = elsewhereFor(open);
        if (held !== null && held.folder === undefined) {
          // it couldn't be opened there: it is now
          useRemoteSpawn.getState().choose(open, { ...held, folder: folder! });
          sayFolder(open, held, null);
        }
        goToFolder(open);
        return void discardChat(request.tab);
      }
      const went = moveFiles(request.tab, folder!.path);
      useRemoteSpawn.getState().choose(request.tab, opening.target);
      sayFolder(request.tab, opening.target, null); // what was said of a folder at that path before
      if (!opening.tools) return sayNoTools(request.tab, opening.target, true);
      if (!went) showFiles(request.tab); // else the file that was open stays in front
      return;
    }
    setStep({ kind: 'busy', words: SETUP_WORDS.checking(name), quiet: true });
    const read = await checkTrust(machine, name, directory);
    if (!showing(request)) return;
    if (!read.ok) return fail(read.words);
    if (read.trust.trusted) return register(directory, false);
    setStep({ kind: 'trust', directory, trust: read.trust });
  };
  const register = async (directory: string, accepted: boolean) => {
    if (!showing(request)) return;
    setStep({ kind: 'busy', words: SETUP_WORDS.registering(name), quiet: false });
    const added = await registerFolder(machine, name, directory);
    if (!showing(request)) return;
    if (!added.ok) return fail(added.words);
    const target: SpawnTarget = { machine, name, checkout: added.checkout, key: null, label: added.label, ...(accepted && { trust: 'accepted' as const }) };
    useRemoteSpawn.getState().choose(request.tab, target);
    closeDialog();
  };
  const fail = (words: string) => {
    setError(words);
    setStep({ kind: 'browse' });
  };

  if (step.kind === 'trust') {
    const { directory } = step;
    return (
      <Sheet title={SETUP_WORDS.trustTitle(name)} width="w-[min(480px,90vw)]">
        <TrustCard trust={step.trust} busy={false} acceptLabel={SETUP_WORDS.trust} onAccept={() => void register(directory, true)} onDecline={() => setStep({ kind: 'browse' })} />
      </Sheet>
    );
  }
  return (
    <Sheet title={request.opens === true ? BEFORE_CHAT.openTitle(name) : SETUP_WORDS.title(name)} width="w-[min(480px,90vw)]">
      <div className="flex flex-col gap-3">
        {step.kind === 'confirmOpen' ? (
          <>
            <p className="m-0">{SETUP_WORDS.openPrivate(label(step.entry.path), name)}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={SECONDARY} onClick={() => setStep({ kind: 'browse' })}>
                {SETUP_WORDS.back}
              </button>
              <button type="button" className={PRIMARY} onClick={() => openPrivate(step.entry)}>
                {SETUP_WORDS.open}
              </button>
            </div>
          </>
        ) : (
          <>
            {request.suggestions.length > 0 && (
              <div role="group" aria-label={SETUP_WORDS.suggestions} className="flex flex-col gap-1">
                <p className="m-0 text-ui-sm text-fg-muted">{SETUP_WORDS.suggestions}</p>
                {request.suggestions.map((suggestion) => (
                  <button key={suggestion} type="button" className={`${ROW} font-mono text-ui-sm`} disabled={step.kind === 'busy'} onClick={() => void show(suggestion)}>
                    {label(suggestion)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-ui-sm">{path === null ? SETUP_WORDS.home : label(path)}</span>
              {reading && error === null && <QuietSpinner label={SETUP_WORDS.loading} />}
              {path !== null && (
                <button type="button" className={QUIET} disabled={step.kind === 'busy'} onClick={up}>
                  {SETUP_WORDS.up}
                </button>
              )}
            </div>
            <ul aria-label={`Folders on ${name}`} className="m-0 flex max-h-[min(280px,40vh)] list-none flex-col overflow-y-auto rounded-sm border border-border p-1">
              {page.entries.length === 0 ? (
                <li className="px-2 py-1 text-ui-sm text-fg-muted">{SETUP_WORDS.empty}</li>
              ) : (
                page.entries.map((entry) => (
                  <li key={entry.path}>
                    <button type="button" className={ROW} disabled={step.kind === 'busy'} onClick={() => enter(entry)}>
                      <span className="min-w-0 truncate">{entry.name}</span>
                      {entry.protected && <span className="ml-auto shrink-0 text-ui-sm text-fg-muted">{SETUP_WORDS.private}</span>}
                    </button>
                  </li>
                ))
              )}
            </ul>
            {page.cursor !== null && (
              <button type="button" className={`${QUIET} self-start`} onClick={() => void show(path, opened, page.cursor!)}>
                {SETUP_WORDS.more}
              </button>
            )}
            {step.kind === 'busy' &&
              (step.quiet ? (
                <div className="flex">
                  <QuietSpinner label={step.words} />
                </div>
              ) : (
                <p role="status" className="m-0 text-ui-sm text-fg-muted">
                  {step.words}
                </p>
              ))}
            {error !== null && <Alert words={error} />}
            <div className="flex items-center justify-end gap-2">
              <button type="button" className={SECONDARY} onClick={closeDialog}>
                Cancel
              </button>
              {/* board ticket 815: greyed until a folder is open, its reason the tip the keyboard reaches */}
              <UnavailableButton reason={path !== null ? null : request.opens === true ? BEFORE_CHAT.openHint : SETUP_WORDS.useHint}>
                <button type="button" className={`${PRIMARY} ${PRIMARY_UNAVAILABLE}`} disabled={path !== null && step.kind === 'busy'} onClick={() => path !== null && void use(path)}>
                  {request.opens === true ? BEFORE_CHAT.open : SETUP_WORDS.use}
                </button>
              </UnavailableButton>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function Alert({ words }: { words: string }) {
  return (
    <p role="alert" className="m-0 text-ui-sm text-danger">
      {words}
    </p>
  );
}
