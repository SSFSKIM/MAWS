// The menu a right-click in the transcript opens (mod client repair, U4): MAWS's own acts on what the pointer was on, then
// the rows the session's mods add for it. It opens at once with MAWS's own, and the mods' join when they arrive, beside
// the menu's own box, under it or, where the window ends, over it: nothing already shown moves, whatever is under the
// pointer. Where MAWS has nothing of its own to offer it waits for theirs 300 ms at most, and opens for them alone or
// not at all. Rows once shown stand until the menu closes; a pick is a press on the drawing as it is by then.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { DropdownMenu } from 'radix-ui';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { press } from '../../../engine-surface/actions';
import { useSurfaceAnswers, siteKey } from '../../../engine-surface/registry';
import { useSurfaceAttached, useSurfaceSite } from '../../../engine-surface/site';
import { ipc } from '../../../ipc/client';
import { liveBuffer, useTranscriptStore } from '../../../stores/transcript';
import { answerMarkdownOf } from '../../model/answer-actions';
import { TRANSCRIPT_MENU as COPY } from '../../model/copy';
import type { TranscriptState } from '../../model/reduce'; // RW5
import type { Cell, Row } from '../../model/rows';
import { copiedUserText } from '../../model/user-text';
import { useOwnerChannelSurface } from '../../surface/context';
import { RefusedMenuItem } from '../../../ui/refused-menu-item';
import { useRowSession, useTranscriptContext, type TranscriptActions } from '../context';
import { useForkRefusal } from '../rows/AnswerActions';
import { copyText } from '../rows/parts';
import { copyWhole } from '../whole'; // RW5
import { menuInstance, modMenuRows, type ModMenuRow } from './mod-rows';
import { menuTarget, selectedNow, type MenuTarget, type Selected } from './target';

const WAIT_MS = 300;
const BOX = 'rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const ITEM = 'flex min-h-7 cursor-default flex-col justify-center rounded-sm px-2 py-1 leading-tight outline-none select-none aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';

interface Opened {
  id: number;
  target: MenuTarget;
  focused: HTMLElement | null; // what held the keyboard, which gets it back
}

export function TranscriptMenu({ root, rows }: { root: RefObject<HTMLElement | null>; rows: RefObject<readonly Row[]> }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    let count = 0;
    let down: { selected: Selected | null } | null = null; // the press that is to open a menu, and the words selected before it
    const pressed = (event: PointerEvent) => {
      down = event.button === 2 || event.ctrlKey ? { selected: selectedNow(element) } : null;
    };
    const asked = (event: MouseEvent) => {
      const by = down;
      down = null;
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const target = menuTarget(element, event.target, { x: event.clientX, y: event.clientY }, by === null ? selectedNow(element) : by.selected, by !== null, rows.current);
      if (target === null) return;
      event.preventDefault();
      const { activeElement } = element.ownerDocument;
      setOpened({ id: (count += 1), target, focused: activeElement instanceof HTMLElement ? activeElement : null });
    };
    element.addEventListener('pointerdown', pressed, true);
    element.addEventListener('contextmenu', asked);
    return () => {
      element.removeEventListener('pointerdown', pressed, true);
      element.removeEventListener('contextmenu', asked);
    };
  }, [root, rows]);
  return opened === null ? null : <MenuAt key={opened.id} opened={opened} onClose={() => setOpened((now) => (now?.id === opened.id ? null : now))} />;
}

interface OwnItem {
  id: string;
  label: string;
  run: () => void;
}

const cellOf = (row: Row, id: string | null): Cell | undefined => (id === null ? undefined : row.kind === 'group' ? row.cells.find((cell) => cell.id === id) : row.kind === 'cell' && row.id === id ? row : undefined);

// MAWS's own acts on the thing: those its rows offer elsewhere, under the same conditions
function useOwnItems({ row, cell: cellId, path, props }: MenuTarget): OwnItem[] {
  const { storeKey, actions, editAbove, answerActions, acts } = useTranscriptContext();
  const session = useRowSession();
  const items: OwnItem[] = [];
  const add = (id: string, label: string, run: () => void) => items.push({ id, label, run });
  const { selection, link, code } = props;
  if (selection) add('copy', COPY.copy, () => copyText(selection.text));
  if (link) {
    add('open-link', COPY.openLink, () => actions.openExternal(link.href, session));
    add('copy-link', COPY.copyLink, () => copyText(link.href));
  }
  if (code) add('copy-code', COPY.copyCode, () => copyText(code.text));
  const cell = cellOf(row, cellId);
  if (cell?.detail.kind === 'shell') {
    const { command } = cell.detail;
    // RW5: of a command too large to have come whole, the whole one
    const copied = (state: TranscriptState) => state.turns.get(row.turnId!)?.events.flatMap((event) => (event.kind === 'tool.use' && event.toolUseId === cell.toolUseId ? [String((event.input as { command?: unknown } | null)?.command ?? '')] : []))[0] ?? command;
    if (command) add('copy-command', COPY.copyCommand, () => (cell.large === undefined ? copyText(command) : copyWhole(storeKey, cell.large.events, copied)));
  }
  const file = path ?? (cell?.paths.length === 1 ? cell.paths[0] : undefined);
  if (file !== undefined) add('copy-path', COPY.copyPath, () => copyText(file));
  if (row.kind === 'user') {
    add('copy-message', COPY.copyMessage, () => copyText(copiedUserText(row)));
    if (row.editable && !row.pending && editAbove?.get(row.id) !== false && acts === undefined) add('edit', COPY.edit, () => actions.editAndResubmit(row));
  } else if (row.kind === 'to_human' || row.kind === 'relayed') add('copy-message', COPY.copyMessage, () => copyText(row.text));
  else if (row.kind === 'assistant_text') {
    const answer = answerActions?.get(row.id);
    // an answer's own Copy takes its turn's whole answer; so does the menu's on it
    const own = () => copyText(liveBuffer(useTranscriptStore.getState().entries[storeKey], row) ?? row.markdown); // a streaming text's words arrive apart from its row
    add('copy-message', COPY.copyMessage, () => (answer === undefined ? own() : copyWhole(storeKey, answer.turnId, (state) => answerMarkdownOf(state, answer.turnId))));
  }
  return items;
}

const NO_PROPS: Record<string, unknown> = {};
// The mods' rows for the thing: as first drawn, and the act of one, sent to the drawing as it is at the pick
function useModRows(target: MenuTarget): { rows: readonly ModMenuRow[]; settled: boolean; pick(row: ModMenuRow): void } {
  const { actions, acts } = useTranscriptContext();
  const session = useRowSession();
  const surface = useOwnerChannelSurface();
  const named = Object.keys(target.props).length > 0 && acts === undefined; // a mount that only reads the session acts on none of its mods
  const appSessionId = named ? surface : null;
  const attached = useSurfaceAttached(appSessionId);
  const props = named ? (target.props as Record<string, unknown>) : NO_PROPS;
  const instanceId = useMemo(() => menuInstance(props), [props]);
  const answer = useSurfaceSite({ appSessionId, component: 'ContextMenu', instanceId, props });
  const now = useMemo(() => modMenuRows(answer?.hooked ? answer.tree : null), [answer]);
  const [shown, setShown] = useState<readonly ModMenuRow[] | null>(null);
  if (shown === null && now.length > 0) setShown(now);
  const pick = (row: ModMenuRow) => {
    if (row.kind === 'link') return actions.openExternal(row.href, session);
    const address = { appSessionId: appSessionId as AppSessionId, component: 'ContextMenu' as const, instanceId };
    const s = useSurfaceAnswers.getState();
    const latest = modMenuRows((s.answers.get(siteKey(address)) ?? s.resting.get(siteKey(address)))?.tree ?? null).find((other) => other.id === row.id);
    void press({ ...address, client: ipc }, latest?.kind === 'press' ? latest.press : row.press, row.key);
  };
  return { rows: shown ?? now, settled: !attached || answer !== null, pick };
}

function MenuAt({ opened, onClose }: { opened: Opened; onClose: () => void }) {
  const { target, focused } = opened;
  const { answerActions, variant, actions } = useTranscriptContext();
  const session = useRowSession();
  const own = useOwnItems(target);
  const mods = useModRows(target);
  const answer = target.row.kind === 'assistant_text' ? answerActions?.get(target.row.id) : undefined;
  const forkFrom = answer?.fork === true && variant === 'session' && session !== null ? actions.forkFrom : undefined;
  const open = own.length > 0 || forkFrom !== undefined || mods.rows.length > 0;
  const nothing = !open && mods.settled;
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  // waiting for the mods' word, with nothing on screen: it ends with the time, with the answer, or when the person goes on
  useEffect(() => {
    if (open) return;
    if (nothing) return close.current();
    const end = () => close.current();
    const timer = setTimeout(end, WAIT_MS);
    const on = ['pointerdown', 'keydown', 'wheel', 'blur'] as const;
    for (const name of on) window.addEventListener(name, end, true);
    return () => {
      clearTimeout(timer);
      for (const name of on) window.removeEventListener(name, end, true);
    };
  }, [open, nothing]);

  const box = useRef<HTMLDivElement>(null);
  if (!open) return null;
  const alone = own.length === 0 && forkFrom === undefined;
  const added = mods.rows.map((row) => (
    <Item key={row.id} label={row.label} detail={row.kind === 'press' ? row.detail : null} onSelect={() => mods.pick(row)} mod />
  ));
  return (
    <DropdownMenu.Root modal={false} open onOpenChange={(next) => !next && onClose()}>
      {/* in the body: a pane that contains its layout would place a fixed box by its own corner */}
      {createPortal(<DropdownMenu.Trigger asChild><span aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: target.at.x, top: target.at.y }} /></DropdownMenu.Trigger>, document.body)}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          ref={box}
          side="right"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          aria-label={COPY.name}
          aria-labelledby={undefined}
          className={`relative z-50 w-64 ${BOX} has-data-[mod-rows=over]:rounded-t-none has-data-[mod-rows=under]:rounded-b-none`}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const here = document.activeElement;
            if (here === null || here === document.body || box.current?.contains(here)) focused?.focus({ preventScroll: true });
          }}
        >
          {own.map((item) => (
            <Item key={item.id} label={item.label} onSelect={item.run} />
          ))}
          {forkFrom && <ForkItem forkFrom={forkFrom} appSessionId={session!} rewindTo={answer!.rewindTo} />}
          {alone ? <div className="max-h-(--radix-popper-available-height) overflow-y-auto">{added}</div> : added.length > 0 && <Added box={box}>{added}</Added>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Item({ label, detail = null, onSelect, mod }: { label: string; detail?: string | null; onSelect: () => void; mod?: boolean }) {
  return (
    <DropdownMenu.Item className={ITEM} onSelect={onSelect} textValue={label} data-mod-row={mod ? '' : undefined}>
      <span className="truncate">{label}</span>
      {detail !== null && <span className="truncate text-ui-sm text-fg-muted">{detail}</span>}
    </DropdownMenu.Item>
  );
}

function ForkItem({ forkFrom, appSessionId, rewindTo }: { forkFrom: NonNullable<TranscriptActions['forkFrom']>; appSessionId: AppSessionId; rewindTo: MessageUuid | null }) {
  const unavailable = useForkRefusal(forkFrom, appSessionId);
  if (unavailable !== null) return <RefusedMenuItem kit={DropdownMenu} label={COPY.fork} reason={unavailable} className={ITEM} />;
  return <Item label={COPY.fork} onSelect={() => void forkFrom.run(appSessionId, rewindTo)} />;
}

const MARGIN = 8; // kept clear of the window's edge
// The mods' rows beside the menu's own box and out of its layout, so the box neither grows nor moves for them: under it
// where they fit, else on the side with more room, scrolled there if need be.
function Added({ box, children }: { box: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ over: boolean; room: number } | null>(null);
  useLayoutEffect(() => {
    // Rows a session at rest had kept mount with the box itself, which Radix places above the window's top until it has
    // measured it
    let frame = 0;
    const measure = () => {
      const here = box.current?.getBoundingClientRect();
      if (here === undefined || list.current === null || here.bottom < 0) {
        frame = requestAnimationFrame(measure);
        return;
      }
      const under = window.innerHeight - here.bottom - MARGIN;
      const above = here.top - MARGIN;
      const over = list.current.scrollHeight > under && above > under;
      setPlace({ over, room: Math.max(0, over ? above : under) });
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [box]);
  return (
    <div
      ref={list}
      role="group"
      data-mod-rows={place?.over ? 'over' : 'under'}
      style={place === null ? { visibility: 'hidden' } : { maxHeight: place.room }}
      // joined to the box along one line: its shadow falls everywhere but on the box
      className={`absolute -inset-x-px overflow-y-auto ${BOX} ${place?.over ? 'bottom-full rounded-b-none [clip-path:inset(-3rem_-3rem_0_-3rem)]' : 'top-full rounded-t-none [clip-path:inset(0_-3rem_-3rem_-3rem)]'}`}
    >
      {children}
    </div>
  );
}
