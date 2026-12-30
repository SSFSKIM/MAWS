// "+ Session"'s machine menu (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The machine menu",
// A5 and P5 Decision Log 108): beside the project chip of a New chat tab, where its session will run. This Mac by
// default; the menu, asked when it opens, offers each of the person's machines, and says which holds a checkout of the same org project
// (sessions/remote-spawn.ts), by name. Another machine chosen, the chip names it and Send starts the session there
// (`session.spawn`); the word cut (C67) took the line under the row that said so again. The word cut (C71): while the
// other machines are asked, a quiet spinner under the list.
// P5 O7 M9 ("Remote setup"): a machine with no checkout of the project is offered too, to set it up there (the sheet,
// RemoteSetupSheet.tsx, chooses the machine once the folder is registered); RW11 H1: one where no chat can be started now says why and leads to its page.
// 2026-11-06 (the owner's ruling: the machine first, the place following it): the menu opens with or without a project
// and lists every machine of the person's. A machine chosen with a
// local project takes that project's checkout there when it holds one; otherwise its place is the project chip's to
// choose (ProjectRow.tsx), there: its projects, a new project ("New project", RemoteSetupSheet.tsx) or its home.
// 2026-12-01 (the owner's ruling): two levels. The first reads This Mac and Remote machine ›, which names the remote once
// one is chosen, so it always says what is chosen; the submenu searches the machines by name and ends with Add machine…,
// the one way to add a machine from here: the Org page's enrollment sheet (settings-tab/org/EnrollSheet.tsx), greyed
// with the page's reason for someone who may not enroll. The chip shows while the person has another machine, or while
// this Mac may enroll one, so the first can be added from here.
// Board 934 (Add machine over SSH, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A1, A2): Add machine…
// opens the picker (machines-add/Picker.tsx), carrying this chat, in place of the enrollment sheet; its last row,
// Enroll with a code…, is the way to that sheet. Greyed, it opens nothing, as before.
import { DropdownMenu } from 'radix-ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { available } from '../../keymap/shell-navigation';
import { openDialog } from '../../sessions/dialogs';
import { chooseSpawnTarget, useSpawnTarget, type SpawnTarget } from '../../sessions/remote-spawn';
import { closedNow } from '@shared/machine/condition';
import { closedFor, conditionNow, useCondition } from '../../machine/condition';
import { MACHINE } from '../../machine/copy';
import { ClosedMachine, SeeWhy, useMenuWords } from '../../machine/in-menu';
import { checkMachine } from '../../machine/presses';
import { readMachines, tabProject } from '../../sessions/remote-setup';
import { useSessions } from '../../stores/sessions';
import { isListed, useMachines } from '../../stores/machines';
import { enrollRefusal, useOrgEnroll } from '../../stores/org-enroll';
import { QuietSpinner } from '../../ui/spinner';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../../ui/tip';
import { ChevronDownIcon } from '../../app/IconButton';
import { MachineIcon } from './ScopeIcons';
import { useOpenWhileShown } from './draft-shown';
import { CHIP, NOTE } from './chip-style';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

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
  unread: 'Couldn’t read your machines',
  noMatch: 'No machine matches',
  add: 'Add machine…',
  looking: 'Looking for this project on other machines…', // the quiet spinner's name (C71)
} as const;

const LOCAL = 'local'; // This Mac's radio value (no machine ref is it)
const OPEN_KEYS = ['ArrowRight', 'Enter', ' ']; // a submenu row's (Radix's SUB_OPEN_KEYS, left to right)

// The person's other machines, whatever their state, as one text: which they are, and whether a chat can be begun there,
// since one that comes back is read for the project's checkout then
const useOthers = (): string => useMachines((s) => [...s.machines.values()].filter(isListed).map(({ ref, state }) => `${ref}${state === 'up' && closedFor(ref, 'chat') === null ? '+' : ''}`).join());

/** One whose Claude Code was missing or signed out at the last look is looked at again as the menu opens: a person may have mended it since. */
function lookAgain(): void {
  for (const machine of useMachines.getState().machines.values()) if (isListed(machine) && conditionNow(machine.ref)?.faults.some(({ name }) => name === 'claude-missing' || name === 'claude-signed-out')) void checkMachine(machine.ref);
}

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
  const others = useOthers();
  const refusal = useOrgEnroll(enrollRefusal); // null: this Mac may enroll a machine
  const chosen = useSpawnTarget(appSessionId, projectKey);
  const registry = useWhileShown(sessionsStore, (s) => s.unstarted.get(appSessionId)?.registry ?? null); // the project registry's M11
  const of = tabProject(projectId, registry);
  const [open, setOpen] = useOpenWhileShown();
  const [sub, setSub] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const subTrigger = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const leaving = useRef<boolean | null>(null); // Tab's way out of the search, as from the chip: back (Shift+Tab) or not
  const localLine = useId();
  const remoteLine = useId();
  const [choices, setChoices] = useState<SpawnTarget[] | null>(null); // null while asked
  useEffect(() => {
    if (!open) return;
    let live = true;
    void readMachines(tabProject(projectId, registry)).then((found) => live && setChoices(found)); // the project registry: by the tab's project, not its label
    return () => {
      live = false;
    };
  }, [open, projectId, registry, others]);
  // RW9 F2: a chat set to a machine names it while the machine is away too, and can be set to this Mac
  if (others === '' && refusal !== null && chosen === null) {
    // hidden, it forgets its menu: shown again, it opens only when pressed, and asks again
    if (open || sub || choices !== null) {
      setOpen(false);
      setSub(false);
      setChoices(null);
    }
    return null;
  }
  const choose = (target: SpawnTarget | null) => chooseSpawnTarget(appSessionId, projectKey, target);
  const label = chosen?.name ?? MACHINE_WORDS.local;
  // Tab or Shift+Tab in the search closes both levels and moves on from the chip, as Tab from the chip would
  const tabOut = (back: boolean) => {
    leaving.current = back;
    setSub(false);
    setOpen(false);
  };
  // Add machine…: the chip holds the keyboard as the picker opens, so the picker hands it back there when it closes
  const add = () => {
    chip.current?.focus({ preventScroll: true });
    openDialog({ kind: 'addMachine', chat: { appSessionId, projectId, projectKey } });
  };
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
        if (next) {
          setChoices(null); // asked again at each opening
          lookAgain();
        }
        else setSub(false);
        setOpen(next);
      }}
    >
      {/* board ticket 815: greyed, it keeps Tab and says why; else what it chooses, a tooltip focus opens */}
      <Tip content={disabled ?? MACHINE_WORDS.title} description={disabled ?? MACHINE_WORDS.title} {...unavailableClickProps(disabled)}>
        <DropdownMenu.Trigger ref={chip} aria-label={`Machine ${label}`} className={`${CHIP} ${UNAVAILABLE_LOOK} ${chosen ? 'text-fg' : ''}`}>
          <MachineIcon />
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 text-fg-muted" />
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          aria-label={MACHINE_WORDS.menu}
          aria-labelledby={undefined}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            const back = leaving.current;
            leaving.current = null;
            if (back === null || chip.current === null) return; // Radix's own: the chip takes the keyboard back
            event.preventDefault();
            (tabFrom(chip.current, back) ?? chip.current).focus();
          }}
          className={`${MENU} w-56 overflow-auto p-1`}
        >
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
              // a remote chosen: the row names it, "Remote machine" under it as "Runs on this machine" is under This Mac
              aria-label={chosen?.name}
              aria-describedby={chosen ? remoteLine : undefined}
              className={`${ITEM} data-[state=open]:bg-bg-hover`}
            >
              {chosen === null ? (
                <span className="min-w-0 truncate">{MACHINE_WORDS.remote}</span>
              ) : (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{chosen.name}</span>
                  <span id={remoteLine} className="text-ui-sm text-fg-muted">
                    {MACHINE_WORDS.remote}
                  </span>
                </span>
              )}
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
                <Machines field={search} choices={choices} asking={of !== null} chosen={chosen?.machine ?? null} refusal={refusal} onChoose={choose} onAdd={add} onTab={tabOut} />
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// Where Tab from `from` goes, forward or `back`: the next tabbable element in the document's order (the app sets no
// positive tabindex), or null at the end.
const TABBABLE = 'button, a[href], input:not([type="hidden"]), textarea, select, [tabindex], [contenteditable="true"]';
function tabFrom(from: HTMLElement, back: boolean): HTMLElement | null {
  const stops = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter((element) => element.tabIndex >= 0 && !element.matches(':disabled, [data-radix-focus-guard]') && available(element));
  const at = stops.indexOf(from);
  return (at < 0 ? null : stops[back ? at - 1 : at + 1]) ?? null;
}

// The first item under the search field: where ↓ from the field lands, and where ↑ goes back to it.
const firstItem = (list: HTMLElement | null): HTMLElement | null => list?.querySelector<HTMLElement>('[role^="menuitem"]') ?? null;

// The submenu: the search field, the machines it matches, the wait, and Add machine…. It mounts as the submenu opens, so
// each opening starts with an empty search, the field holding the keyboard.
function Machines({ field, choices, asking, chosen, refusal, onChoose, onAdd, onTab }: { field: RefObject<HTMLInputElement | null>; choices: SpawnTarget[] | null; asking: boolean; chosen: string | null; refusal: string | null; onChoose(target: SpawnTarget): void; onAdd(): void; onTab(back: boolean): void }) {
  const roster = useMachines((s) => (s.roster === 'answered' && !s.whole ? 'unread' : s.roster)); // not read yet, or not readable, is never "none"
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const shown = (choices ?? []).filter((choice) => choice.name.toLowerCase().includes(q));
  // The field's keys are its own, its letters not the menu's typeahead; ↓ goes into the list, Tab leaves the menu as a
  // field's Tab leaves it, and Esc and ← at the field's start are the menu's (← closes the submenu, as on its rows).
  const fieldKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Tab') onTab(event.shiftKey);
      else firstItem(list.current)?.focus();
      return;
    }
    const atStart = event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0;
    if (event.key === 'Escape' || (event.key === 'ArrowLeft' && atStart)) return;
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
          {shown.map((target) => <OtherMachine key={target.machine} target={target} chosen={chosen === target.machine} onChoose={onChoose} />)}
        </DropdownMenu.RadioGroup>
        {choices === null && asking && (
          <div className={`${NOTE} flex`}>
            <QuietSpinner label={MACHINE_WORDS.looking} />
          </div>
        )}
        {choices !== null && shown.length === 0 && <p className={`${NOTE} m-0`}>{choices.length > 0 ? MACHINE_WORDS.noMatch : roster === 'answered' ? MACHINE_WORDS.none : roster === 'unread' ? MACHINE.notYet : MACHINE_WORDS.unread}</p>}
        <DropdownMenu.Separator className="my-1 h-px bg-border" />
        {refusal === null ? (
          <DropdownMenu.Item textValue={MACHINE_WORDS.add} onSelect={onAdd} className={ITEM}>
            <Plus />
            {MACHINE_WORDS.add}
          </DropdownMenu.Item>
        ) : (
          <ClosedItem label={MACHINE_WORDS.add} line={refusal} lead={<Plus />} />
        )}
      </div>
    </>
  );
}

/**
 * One of the person's machines, as it is now: to choose; with what a look found missing there, which closes nothing, under
 * its name; or closed to chats, with why, its row the way to its page.
 */
function OtherMachine({ target, chosen, onChoose }: { target: SpawnTarget; chosen: boolean; onChoose(target: SpawnTarget): void }) {
  const { machine, name } = target;
  const lineId = useId();
  const [opened] = useState(Date.now);
  const found = useCondition(machine, opened);
  const closed = found === null ? null : closedNow(found.condition, 'chat');
  const told = found === null || found.condition.does.chat.is === 'yes' ? null : found.condition.does.chat.why;
  const words = useMenuWords(found?.entry, closed ?? told);
  const line = words ?? found?.condition.linking ?? null;
  if (closed !== null) return <ClosedMachine machine={machine} name={name} line={words!} mark={chosen ? <Check on /> : null} className={ITEM} />;
  return (
    <div role="none" className="flex items-stretch">
      <DropdownMenu.RadioItem value={machine} textValue={name} aria-label={name} aria-describedby={line === null ? undefined : lineId} onSelect={() => onChoose(target)} className={`${ITEM} min-w-0`}>
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{name}</span>
          {line !== null && <span id={lineId} className="text-ui-sm whitespace-normal text-fg-muted">{line}</span>}
        </span>
        <Check on={chosen} />
      </DropdownMenu.RadioItem>
      {words !== null && <SeeWhy machine={machine} name={name} className={ITEM} />}
    </div>
  );
}

const Plus = () => (
  <span aria-hidden className="w-3 shrink-0 text-center">
    +
  </span>
);

// A row that can't be chosen, its reason in the item itself (Add machine… for someone who may not enroll): in the menu's keyboard, so its reason is reached, named by its label and described by the reason;
// choosing it does nothing and keeps the menu open. `lead` before the label; the reason then starts under the label.
function ClosedItem({ label, line, lead = null }: { label: string; line: string; lead?: ReactNode }) {
  const lineId = useId();
  return (
    <DropdownMenu.Item aria-disabled aria-label={label} aria-describedby={lineId} textValue={label} onSelect={(event) => event.preventDefault()} className={`${ITEM} flex-col items-start gap-0`}>
      <span className="flex min-w-0 items-center gap-2 text-fg-muted">
        {lead}
        <span className="min-w-0 truncate">{label}</span>
      </span>
      <span id={lineId} className={`text-ui-sm whitespace-normal text-fg-muted ${lead === null ? '' : 'pl-5'}`}>
        {line}
      </span>
    </DropdownMenu.Item>
  );
}
