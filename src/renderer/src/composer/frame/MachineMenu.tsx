// "+ Session"'s machine menu (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The machine menu",
// A5 and P5 Decision Log 108): beside the project chip of a New chat tab, where its session will run. This Mac by
// default; the menu, asked when it opens, offers each RL2 machine that is up and holds a checkout of the same org project
// (sessions/remote-spawn.ts), by name. Another machine chosen, the chip names it and Send starts the session there
// (`session.spawn`); the word cut (C67) took the line under the row that said so again. The word cut (C71): while the
// other machines are asked, a quiet spinner under the list.
// P5 O7 M9 ("Remote setup"): a machine with no checkout of the project is offered too, to set it up there (the sheet,
// RemoteSetupSheet.tsx, chooses the machine once the folder is registered); one whose owners alone could, or that predates
// the setup, is listed greyed with why (sessions/remote-setup.ts).
// 2026-11-06 (the owner's ruling: the machine first, the place following it): the menu opens with or without a project
// and lists every up RL2 machine, one where the member can't start sessions greyed with why. A machine chosen with a
// local project takes that project's checkout there when it holds one; otherwise its place is the project chip's to
// choose (ProjectRow.tsx), there: its projects, a new project ("New project", RemoteSetupSheet.tsx) or its home.
// 2026-12-01 (the owner's ruling): two levels. The first reads This Mac and Remote machine ›, which names the remote once
// one is chosen, so it always says what is chosen; the submenu searches the machines by name and ends with Add machine…,
// the one way to add a machine from here: the Org page's enrollment sheet (settings-tab/org/EnrollSheet.tsx), greyed
// with the page's reason for someone who may not enroll. The chip shows while the app reaches an RL2 machine, or while
// this Mac may enroll one, so the first can be added from here.
import { DropdownMenu } from 'radix-ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { openDialog } from '../../sessions/dialogs';
import { useRemoteSpawn, useSpawnTarget, type SpawnTarget } from '../../sessions/remote-spawn';
import { readMachines, tabProject, type MachineChoice } from '../../sessions/remote-setup';
import { useSessions } from '../../stores/sessions';
import { useMachines } from '../../stores/machines';
import { enrollRefusal, useOrgEnroll } from '../../stores/org-enroll';
import { RefusedMenuItem } from '../../ui/refused-menu-item';
import { QuietSpinner } from '../../ui/spinner';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../../ui/tip';
import { CHIP, NOTE } from './chip-style';

export const MACHINE_WORDS = {
  local: 'This Mac',
  localLine: 'Runs on this machine',
  remote: 'Remote machine',
  title: 'Where this chat runs',
  menu: 'Choose a machine',
  machines: 'Machines', // the submenu's name
  search: 'Search machines',
  searchHint: 'Search machines…',
  none: 'No other machines',
  noMatch: 'No machine matches',
  add: 'Add machine…',
  looking: 'Looking for this project on other machines…', // the quiet spinner's name (C71)
} as const;

const LOCAL = 'local'; // This Mac's radio value (no machine ref is it)
const OPEN_KEYS = ['ArrowRight', 'Enter', ' ']; // a submenu row's (Radix's SUB_OPEN_KEYS, left to right)

// Whether this app reaches any machine over RL2 now (the org's other machines; a socket-linked profile is not one).
const useReachesRl2 = (): boolean => useMachines((s) => [...s.machines.values()].some((m) => !m.local && m.state === 'up' && (m.carrier === 'direct' || m.carrier === 'relay')));

const MENU = 'z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] rounded-md border border-border-strong bg-bg-overlay text-ui text-fg';
const ITEM = 'flex min-h-7 w-full cursor-default items-center gap-2 rounded-sm px-2 py-1 text-left outline-none select-none data-highlighted:bg-bg-hover';

// A chosen row's check, and its room on a row that is not; the first level's rows all keep the submenu chevron's room,
// so their checks stand in one column.
const Check = ({ on }: { on: boolean }) => (
  <span aria-hidden className="ml-auto w-3 shrink-0 text-accent">
    {on ? '✓' : ''}
  </span>
);
const Next = ({ shown }: { shown: boolean }) => (
  <span aria-hidden className="w-2 shrink-0 text-fg-faint">
    {shown ? '›' : ''}
  </span>
);

export function MachineMenu({ appSessionId, projectId, projectKey, disabled }: { appSessionId: AppSessionId; projectId: ProjectId | null; projectKey: string | null; disabled: string | null }) {
  const reaches = useReachesRl2();
  const refusal = useOrgEnroll(enrollRefusal); // null: this Mac may enroll a machine
  const chosen = useSpawnTarget(appSessionId, projectKey);
  const registry = useSessions((s) => s.unstarted.get(appSessionId)?.registry ?? null); // the project registry's M11
  const of = tabProject(projectId, registry);
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  const subTrigger = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const localLine = useId();
  const [choices, setChoices] = useState<MachineChoice[] | null>(null); // null while asked
  useEffect(() => {
    if (!open) return;
    let live = true;
    void readMachines(tabProject(projectId, registry)).then((found) => live && setChoices(found)); // the project registry: by the tab's project, not its label
    return () => {
      live = false;
    };
  }, [open, projectId, registry]);
  if (!reaches && refusal !== null) return null;
  const choose = (target: SpawnTarget | null) => {
    // the machine already chosen, chosen again, keeps its place there and what its setup answered (an accepted trust card)
    const kept = target !== null && chosen?.machine === target.machine ? chosen : target;
    useRemoteSpawn.getState().choose(appSessionId, kept);
  };
  const label = chosen?.name ?? MACHINE_WORDS.local;
  const toSearch = (event: SyntheticEvent) => {
    event.preventDefault(); // Radix's own: the row takes the keyboard back
    search.current?.focus();
  };
  return (
    <DropdownMenu.Root
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next && disabled !== null) return; // greyed: its press opens nothing (board ticket 815)
        if (next) setChoices(null); // asked again at each opening
        else setSub(false);
        setOpen(next);
      }}
    >
      {/* board ticket 815: greyed, it keeps Tab and says why; else what it chooses, a tooltip focus opens */}
      <Tip content={disabled ?? MACHINE_WORDS.title} description={disabled ?? MACHINE_WORDS.title} {...unavailableClickProps(disabled)}>
        <DropdownMenu.Trigger aria-label={`Machine ${label}`} className={`${CHIP} ${UNAVAILABLE_LOOK} ${chosen ? 'text-fg' : ''}`}>
          <span className="truncate">{label}</span>
          <span aria-hidden className="shrink-0 text-fg-faint">⌄</span>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content aria-label={MACHINE_WORDS.menu} aria-labelledby={undefined} side="top" align="start" sideOffset={6} collisionPadding={8} className={`${MENU} w-56 overflow-auto p-1`}>
          <DropdownMenu.RadioGroup value={chosen === null ? LOCAL : ''}>
            <DropdownMenu.RadioItem value={LOCAL} aria-label={MACHINE_WORDS.local} aria-describedby={localLine} onSelect={() => choose(null)} className={ITEM}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{MACHINE_WORDS.local}</span>
                <span id={localLine} className="text-ui-sm text-fg-muted">
                  {MACHINE_WORDS.localLine}
                </span>
              </span>
              <Check on={chosen === null} />
              <Next shown={false} />
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Sub open={sub} onOpenChange={setSub}>
            <DropdownMenu.SubTrigger
              ref={subTrigger}
              // the row's click, →, Enter or Space once pointing at it has opened the submenu hand the keyboard to the
              // search, not to the row or the submenu's first row (closed, Radix opens it and the search takes the
              // keyboard as it mounts)
              onClick={(event) => sub && toSearch(event)}
              onKeyDown={(event) => sub && OPEN_KEYS.includes(event.key) && toSearch(event)}
              className={`${ITEM} data-[state=open]:bg-bg-hover`}
            >
              <span className="min-w-0 truncate">{chosen?.name ?? MACHINE_WORDS.remote}</span>
              <Check on={chosen !== null} />
              <Next shown />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                aria-label={MACHINE_WORDS.machines}
                aria-labelledby={undefined}
                sideOffset={4}
                collisionPadding={8}
                // Esc closes this level alone, the keyboard back on its row (Radix's own closes the whole menu)
                onEscapeKeyDown={(event) => {
                  event.preventDefault();
                  setSub(false);
                  subTrigger.current?.focus();
                }}
                className={`${MENU} flex w-60 flex-col overflow-hidden shadow-float`}
              >
                <Machines field={search} choices={choices} asking={of !== null} chosen={chosen?.machine ?? null} refusal={refusal} onChoose={choose} />
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const nameOf = (choice: MachineChoice): string => (choice.kind === 'ready' ? choice.target.name : choice.name);
// The first item under the search field: where ↓ from the field lands, and where ↑ goes back to it.
const firstItem = (list: HTMLElement | null): HTMLElement | null => list?.querySelector<HTMLElement>('[role^="menuitem"]') ?? null;

// The submenu: the search field, the machines it matches, the wait, and Add machine…. It mounts as the submenu opens, so
// each opening starts with an empty search, the field holding the keyboard.
function Machines({ field, choices, asking, chosen, refusal, onChoose }: { field: RefObject<HTMLInputElement | null>; choices: MachineChoice[] | null; asking: boolean; chosen: string | null; refusal: string | null; onChoose(target: SpawnTarget): void }) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const shown = (choices ?? []).filter((choice) => nameOf(choice).toLowerCase().includes(q));
  // The field's keys are its own, its letters not the menu's typeahead; ↓ goes into the list, and Esc, Tab and ← at the
  // field's start are the menu's (← closes the submenu, as on any of its rows).
  const fieldKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      firstItem(list.current)?.focus();
      return;
    }
    const atStart = event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0;
    if (event.key === 'Escape' || event.key === 'Tab' || (event.key === 'ArrowLeft' && atStart)) return;
    event.stopPropagation();
  };
  const listKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' || event.target !== firstItem(list.current)) return;
    event.preventDefault();
    event.stopPropagation();
    field.current?.focus();
  };
  return (
    <>
      <input
        ref={field}
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={fieldKeys}
        placeholder={MACHINE_WORDS.searchHint}
        aria-label={MACHINE_WORDS.search}
        spellCheck={false}
        autoComplete="off"
        className="h-8 w-full shrink-0 border-b border-border bg-transparent px-2 text-ui text-fg outline-none placeholder:text-fg-faint"
      />
      <div ref={list} onKeyDownCapture={listKeys} className="flex min-h-0 flex-col overflow-y-auto p-1">
        <DropdownMenu.RadioGroup value={chosen ?? ''}>
          {shown.map((choice) =>
            choice.kind === 'ready' ? (
              <DropdownMenu.RadioItem key={choice.target.machine} value={choice.target.machine} textValue={choice.target.name} onSelect={() => onChoose(choice.target)} className={ITEM}>
                <span className="min-w-0 truncate">{choice.target.name}</span>
                <Check on={chosen === choice.target.machine} />
              </DropdownMenu.RadioItem>
            ) : (
              <ClosedItem key={choice.machine} label={choice.name} line={choice.words} />
            ),
          )}
        </DropdownMenu.RadioGroup>
        {choices === null && asking && (
          <div className={`${NOTE} flex`}>
            <QuietSpinner label={MACHINE_WORDS.looking} />
          </div>
        )}
        {choices !== null && shown.length === 0 && <p className={`${NOTE} m-0`}>{choices.length === 0 ? MACHINE_WORDS.none : MACHINE_WORDS.noMatch}</p>}
        <DropdownMenu.Separator className="my-1 h-px bg-border" />
        {refusal === null ? (
          <DropdownMenu.Item textValue={MACHINE_WORDS.add} onSelect={() => openDialog({ kind: 'enrollMachine' })} className={ITEM}>
            <Plus />
            {MACHINE_WORDS.add}
          </DropdownMenu.Item>
        ) : (
          <RefusedMenuItem kit={DropdownMenu} label={MACHINE_WORDS.add} reason={refusal} lead={<Plus />} className={`${ITEM} aria-disabled:text-fg-faint`} />
        )}
      </div>
    </>
  );
}

const Plus = () => (
  <span aria-hidden className="w-3 shrink-0 text-center">
    +
  </span>
);

// A machine that can't be chosen, its reason in the item itself (P5 O7 M9's greyed rows): in the menu's keyboard, so its
// reason is reached, named by the machine and described by the reason; choosing it does nothing and keeps the menu open.
function ClosedItem({ label, line }: { label: string; line: string }) {
  const lineId = useId();
  return (
    <DropdownMenu.Item aria-disabled aria-label={label} aria-describedby={lineId} textValue={label} onSelect={(event) => event.preventDefault()} className={`${ITEM} flex-col items-start gap-0`}>
      <span className="min-w-0 truncate text-fg-muted">{label}</span>
      <span id={lineId} className="text-ui-sm whitespace-normal text-fg-muted">
        {line}
      </span>
    </DropdownMenu.Item>
  );
}
