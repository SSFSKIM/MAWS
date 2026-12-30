// The "+" menu (C7 execution document, "Mentions, palette and the "+" menu"): files and folders or photos through main's
// picker (everything by bytes for a remote session, images and PDFs here), Add directory… (W10, C9: the session's
// additional directories, where the toolbar's `+ dir` chip was; given the frame's binding, so the editor harness, which
// has none, shows no such item), the slash palette at `/`, and the Connectors and Plugins widgets (`/mcp`, `/plugins`),
// disabled with the palette's Not available here where a host registers no widgets. The toolbar that holds it is the
// Composer's (M4); the menu drives the editor through its handle. The word cut: a plugin row is its name alone (C17), a
// submenu's last rows "In this chat…" and "Manage…" (C18), an empty submenu says so in two words (C19, P578, P579), and
// Add directory…'s wait is a spinner beside the "+" whose words are the "+"'s tooltip (C20). Board ticket 421
// (docs/doperpowers/plans/2026-11-23-tool-choice.md, D11 and §H): after them, a chat not yet started offers Tools, the set
// of MAWS's tools it will start with: the four groups as checkbox items (a choice keeps the menu open; Documents and
// Dashboards refused, saying they need Artifacts, while it is off), each item's fact its row note; given the frame's
// binding, which is null wherever the choice would not be honoured. The question tool is no choice here since the
// question sheet's C7 (docs/doperpowers/specs/2026-11-23-question-sheet-design.md §9): a new session is served the
// engine's, and a choice writes the whole set, its stored question tool as it was.
import { DropdownMenu } from 'radix-ui';
import { useRef, useState, type RefObject } from 'react';
import { withArtifacts, type MawsToolSet } from '@shared/maws/tool-set';
import { isAddress, machineOf } from '@shared/machine/address';
import { DirectorySheet, localReach } from '../frame/DirectorySheet';
import { ipc } from '../../ipc/client';
import { placeOf, usePlace } from '../../ipc/place';
import { isRemoteLaneB } from '../../lane-b/remote-session';
import type { EditorHandle } from '../editor/controller';
import { ADD_DIRECTORY, useAddDirectory } from '../frame/add-directory';
import { HiddenBandItems } from '../frame/BandMenu'; // the mod client repair's U4
import type { ChipBinding, FrameBindings } from '../frame/bindings';
import { useOpenWhileShown } from '../frame/draft-shown';
import { UNAVAILABLE_HINT } from '../mentions/items';
import { useRegisteredWidgets, type WidgetCommandName } from '../mentions/widgets';
import { toast } from '../../stores/notices';
import type { AppSessionId } from '@shared/graph/ids';
import { useSessions } from '../../stores/sessions';
import { openCustomize } from '../../customize/open';
import { useConnectorMenu } from '../../widgets/connector-menu'; // UX wave U11a: the Connectors submenu's rows and line
import { usePluginMenu } from '../../widgets/plugin-menu';
import { QuietSpinner } from '../../ui/spinner';
import { PLUS_MENU, TOOLS_MENU } from '../copy';
import { Tip } from '../../ui/tip';
import { RefusedMenuItem } from '../../ui/refused-menu-item';
import { RowNote, useRowNote } from '../../ui/row-note';
import { CheckIcon, ChevronLeftIcon, FolderIcon, PlusIcon } from '../../ui/icons';
import { AttachIcon, ConnectorIcon, PhotoIcon, PluginIcon, SlashIcon, ToolsIcon } from './MenuIcons';
import { MAWS_TOOLS } from '../../settings-tab/copy'; // the group words and facts Settings › Sessions shows
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

const ROW = 'flex min-h-(--row-h) cursor-default rounded-sm px-2 py-1.25 outline-none select-none data-highlighted:bg-bg-hover data-disabled:text-fg-faint';
const ITEM = `${ROW} flex-col justify-center`;
const ACTION = `${ROW} items-center gap-2.5`;
const SubmenuArrow = () => <ChevronLeftIcon className="ml-auto size-4 rotate-180 text-fg-muted" />;
const NO_DIRECTORIES: ChipBinding<string[]> = { value: [], options: [], disabled: 'No session to add a directory to', set: async () => ({ ok: false, error: 'No session to add a directory to' }) };

export interface PlusMenuProps {
  appSessionId?: AppSessionId;
  cwd: string;
  terminalMedia?: FrameBindings['terminalMedia'];
  editor: RefObject<EditorHandle | null>;
  directories?: ChipBinding<string[]>; // the frame's binding: a started session's folder, or an unstarted one's intent
  tools?: ChipBinding<MawsToolSet> | null; // board ticket 421: the frame's binding; none, no Tools submenu
}

export function PlusMenu({ appSessionId, cwd, editor, directories, terminalMedia, tools = null }: PlusMenuProps) {
  const widgets = useRegisteredWidgets();
  const [open, setOpen] = useOpenWhileShown(); // closed as a docked card hides the toolbar
  const projectId = useWhileShown(sessionsStore, (s) => (appSessionId ? s.records.get(appSessionId)?.projectId : null) ?? [...s.projects.values()].find((project) => project.directory === cwd)?.id ?? null);
  const addDirectory = useAddDirectory(directories ?? NO_DIRECTORIES, cwd);
  const [choosing, setChoosing] = useState<{ appSessionId: AppSessionId; picked?: { path: string; shared: true | null } } | null>(null);
  const chooseDirectory = () => {
    if (appSessionId && isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine) setChoosing({ appSessionId });
    else if (appSessionId && isAddress(appSessionId)) void addDirectory.add(undefined, async (path) => {
      const shared = await localReach(appSessionId);
      if (shared === false) return true;
      setChoosing({ appSessionId, picked: { path, shared } });
      return false;
    });
    else void addDirectory.add();
  };
  const connectors = useConnectorMenu(appSessionId, { enabled: open });
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const plugins = usePluginMenu(appSessionId, { enabled: open && pluginsOpen });
  const toolEdits = useToolEdits(tools); // board ticket 421: held here, so a menu closed and opened again keeps a write still out
  const place = usePlace(appSessionId ?? null);
  const upload = !terminalMedia && (place.at !== 'session' || (appSessionId !== undefined && isRemoteLaneB(appSessionId)));
  const pick = async (kind: 'files' | 'photos') => {
    const files = ipc.invoke('layout.pickFiles', { kind, directory: terminalMedia || upload || cwd === '' ? null : cwd, multiple: true, ...(upload && { upload: true }) }).then((result) => {
      if (placeOf(appSessionId ?? null).machine !== place.machine) return [];
      if (result.ok) return result.value.files;
      toast({ level: 'warning', text: result.error.message, actions: [], dismissible: true });
      return [];
    });
    if (terminalMedia || upload) return editor.current?.attachPicked(files, addDirectory.disabled === null);
    const picked = await files;
    await editor.current?.attachPicked(picked);
  };
  const picker = (kind: 'files' | 'photos') => {
    const label = kind === 'photos' ? 'Photos…' : terminalMedia ? 'Images and PDFs…' : upload ? 'Files…' : 'Files and folders…';
    const icon = kind === 'photos' ? <PhotoIcon /> : <AttachIcon />;
    return terminalMedia && !terminalMedia.available
      ? <RefusedMenuItem kit={DropdownMenu} label={label} reason={terminalMedia.reason} lead={icon} className={`${ACTION} aria-disabled:text-fg-faint`} />
      : <DropdownMenu.Item onSelect={() => void pick(kind)} className={ACTION}>{icon}{label}</DropdownMenu.Item>;
  };
  const widgetItem = (label: string, name: Extract<WidgetCommandName, 'mcp' | 'plugins'>) => {
    const { rows, empty }: { rows: { name: string; detail?: string }[]; empty: string | null } = name === 'mcp' ? connectors : plugins;
    return <DropdownMenu.Sub onOpenChange={name === 'plugins' ? setPluginsOpen : undefined}>
      <DropdownMenu.SubTrigger className={ACTION}>
        {name === 'mcp' ? <ConnectorIcon /> : <PluginIcon />}
        <span>{label}</span>
        <SubmenuArrow />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal><DropdownMenu.SubContent sideOffset={4} className="z-50 max-h-[60vh] min-w-56 max-w-80 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float">
        {rows.map((row, index) => <DropdownMenu.Item key={`${row.name}:${index}`} onSelect={() => editor.current?.openWidget(name)} disabled={!widgets.has(name)} className={`${ROW} items-center justify-between gap-3`}><span className="min-w-0 truncate">{row.name}</span>{row.detail !== undefined && <span className="shrink-0 text-ui-sm text-fg-muted">{row.detail}</span>}</DropdownMenu.Item>)}
        {rows.length === 0 && empty !== null && <DropdownMenu.Label className="max-w-64 px-2 py-2 text-ui-sm text-fg-muted">{empty}</DropdownMenu.Label>}
        <DropdownMenu.Item disabled={!widgets.has(name)} onSelect={() => editor.current?.openWidget(name)} className={ITEM}>
          <span>{PLUS_MENU.inThisChat}</span>
          {widgets.has(name) ? null : <span className="text-ui-sm">{UNAVAILABLE_HINT}</span>}
        </DropdownMenu.Item>
        <DropdownMenu.Separator className="my-1 h-px bg-border" />
        <DropdownMenu.Item onSelect={() => openCustomize(name, projectId)} className={ITEM}>{PLUS_MENU.manage}</DropdownMenu.Item>
      </DropdownMenu.SubContent></DropdownMenu.Portal>
    </DropdownMenu.Sub>;
  };
  return (
    <>
      <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
        <Tip content={addDirectory.wait ?? 'Add files, photos or commands'} description={addDirectory.wait}>
          <DropdownMenu.Trigger aria-label="Add files, photos or commands" className="inline-flex size-7.5 shrink-0 items-center justify-center rounded-full border border-border text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[state=open]:bg-bg-active">
            <PlusIcon />
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" side="top" sideOffset={8} collisionPadding={8} className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-56 overflow-y-auto rounded-lg border border-border bg-bg-overlay p-1.5 text-ui text-fg shadow-float">
            {picker('files')}
            {picker('photos')}
            {directories && (
              <DropdownMenu.Item disabled={addDirectory.disabled !== null || addDirectory.busy} onSelect={chooseDirectory} className={ACTION}>
                <FolderIcon className="size-4" />
                <span className="flex min-w-0 flex-col">
                  <span>{ADD_DIRECTORY}</span>
                  {addDirectory.disabled !== null && <span className="text-ui-sm">{addDirectory.disabled}</span>}
                </span>
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item onSelect={() => editor.current?.openSlash()} className={ACTION}>
              <SlashIcon />
              Slash commands
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            {widgetItem('Connectors', 'mcp')}
            {widgetItem('Plugins', 'plugins')}
            {tools !== null && <ToolsSubmenu tools={tools} edits={toolEdits} />}
            <HiddenBandItems />
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {/* P2-A (2026-10-09): a directory chosen on a session with no ready process starts it first, shown beside the "+";
          the word cut (C20): the quiet spinner, named by the wait's words, while it starts and while the directory is applied */}
      {choosing !== null && appSessionId === choosing.appSessionId && (
        <DirectorySheet appSessionId={choosing.appSessionId} picked={choosing.picked} close={() => setChoosing(null)} use={(path) => { setChoosing(null); void addDirectory.add(path); }} />
      )}
      {addDirectory.wait !== null && (
        <span data-add-directory-phase="" className="inline-flex size-7 items-center justify-center">
          <QuietSpinner label={addDirectory.wait} />
        </span>
      )}
    </>
  );
}

// ---- board ticket 421: the Tools submenu ---------------------------------------------------------------------------

type Group = keyof typeof MAWS_TOOLS.groups;
const GROUPS = Object.keys(MAWS_TOOLS.groups) as Group[];
const NEEDS_ARTIFACTS: readonly Group[] = ['documents', 'dashboards'];
const SUBMENU = 'z-50 min-w-56 max-w-80 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const CHOICE = `${ROW} relative items-center gap-2 aria-disabled:text-fg-faint`;

// The check's room, its mark drawn while the item is checked (panel/PanelHeader.tsx's indicator); a refused row keeps
// the room with no mark, so every label starts at one edge.
const Check = ({ mark = true }: { mark?: boolean }) => (
  <span aria-hidden data-menu-check className="inline-flex size-3.5 shrink-0 items-center justify-center text-accent">
    {mark && (
      <DropdownMenu.ItemIndicator>
        <CheckIcon className="size-3.5" />
      </DropdownMenu.ItemIndicator>
    )}
  </span>
);

// The set the submenu shows and edits (the review of M5): the menu stays open for one choice after another, and the
// intent takes a write's set only when its answer arrives, so each choice is made over the newest set chosen, not the
// one last drawn from the intent, and every write carries all the choices before it. The newest choice is held until
// its own write settles: by then a successful answer is the intent's (C10's `patchIntent` stores it before it
// resolves), and a refused one leaves the intent's set to show again. Writes go out in the order made and the spine
// takes them in that order (Settings › Sessions' rule, MawsToolsSettings.tsx).
interface ToolEdits {
  shown(tools: ChipBinding<MawsToolSet>): MawsToolSet;
  choose(tools: ChipBinding<MawsToolSet>, edit: (set: MawsToolSet) => MawsToolSet): void;
}
function useToolEdits(tools: ChipBinding<MawsToolSet> | null): ToolEdits {
  const [newest, setNewest] = useState<MawsToolSet | null>(null);
  const latest = useRef(0);
  // a set chosen while the binding offered no choice (a chat since sent elsewhere, or started) is not carried back
  if (tools === null && newest !== null) setNewest(null);
  return {
    shown: (bound) => newest ?? bound.value,
    choose: (bound, edit) => {
      const next = edit(newest ?? bound.value);
      const mine = ++latest.current;
      setNewest(next);
      void bound.set(next).then((result) => {
        if (!result.ok) toast({ level: 'warning', text: result.error, actions: [], dismissible: true });
        if (mine === latest.current) setNewest(null);
      });
    },
  };
}

function ToolsSubmenu({ tools, edits }: { tools: ChipBinding<MawsToolSet>; edits: ToolEdits }) {
  // the frame's one reason while the first send starts or its message is held: the whole submenu greyed with it
  if (tools.disabled !== null) return <RefusedMenuItem kit={DropdownMenu} label={TOOLS_MENU.label} reason={tools.disabled} lead={<ToolsIcon />} className={`${ACTION} aria-disabled:text-fg-faint`} />;
  const set = edits.shown(tools);
  const choose = (edit: (set: MawsToolSet) => MawsToolSet) => edits.choose(tools, edit);
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={ACTION}>
        <ToolsIcon />
        <span>{TOOLS_MENU.label}</span>
        <SubmenuArrow />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} className={SUBMENU}>
          {GROUPS.map((group) => {
            const { word, fact } = MAWS_TOOLS.groups[group];
            if (NEEDS_ARTIFACTS.includes(group) && !set.artifacts) return <RefusedMenuItem key={group} kit={DropdownMenu} label={word} reason={MAWS_TOOLS.needsArtifacts} lead={<Check mark={false} />} className={CHOICE} />;
            return <GroupItem key={group} word={word} fact={fact} checked={set[group]} onChecked={(on) => choose((base) => (group === 'artifacts' ? withArtifacts(base, on) : { ...base, [group]: on }))} />;
          })}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

// A group's checkbox item: its word the name, its fact the row note; a choice keeps the menu open.
function GroupItem({ word, fact, checked, onChecked }: { word: string; fact: string; checked: boolean; onChecked(on: boolean): void }) {
  const note = useRowNote();
  return (
    <DropdownMenu.CheckboxItem checked={checked} onCheckedChange={onChecked} onSelect={(event) => event.preventDefault()} aria-label={word} textValue={word} {...note.rowProps} className={CHOICE}>
      <Check />
      {word}
      <RowNote note={note}>{fact}</RowNote>
    </DropdownMenu.CheckboxItem>
  );
}
