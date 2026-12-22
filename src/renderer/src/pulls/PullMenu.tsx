// Everything else that can be done to a pull request, from its More button.
import { DropdownMenu } from 'radix-ui';
import { useCallback, useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey } from '@shared/graph/pull-request';
import { machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { createSession } from '../keymap/actions-runtime';
import { NamedGlyph } from '../ui/glyph';
import { CheckIcon, MoreIcon } from '../ui/icons';
import { act, copyLink, openPull, say, titleOfSession } from './acts';
import { MENU, SHEET, STOPPED, TOLD, VIEW } from './copy';
import { MENU_BOX, MENU_ITEM, MENU_RULE } from './menu-looks';
import { usePullUi } from './parts';
import { ChoiceSheet, ChooseSession, EditSheet, ReviewSheet, TrustSheet } from './sheets';
import { setTell, useTell } from './tells';

type Open = 'edit' | 'labels' | 'reviewers' | 'bases' | 'review' | 'tell' | { trust: string; head: string };

const onThisMac = (id: AppSessionId): boolean => machineOf(id) === ipc.localMachine;

export function PullMenu() {
  const { view, fresh, author } = usePullUi();
  const [open, setOpen] = useState<Open | null>(null);
  const [making, setMaking] = useState(false);
  const pull = { repository: view.repository, number: view.number };
  const tell = useTell(pull);
  const telling = tell !== null && tell.stopped === null;
  const going = view.state === 'open' || view.state === 'draft';
  const close = useCallback(() => setOpen(null), []);

  // `head`: the commit that was on screen when it was asked for, which an answer about trust is an answer for
  const worktree = async (head: string, trusted: boolean) => {
    setMaking(true);
    const result = await ipc.invoke('pulls.worktree', { ...pull, head, trusted });
    setMaking(false);
    if (!result.ok) return say(result.error.message, 'warning');
    const answer = result.value;
    if (answer.status === 'opened') void createSession(answer.projectId, { location: { kind: 'existingWorktree', repoRoot: answer.repoRoot, path: answer.path } });
    else if (answer.status === 'ask') setOpen({ trust: answer.from, head });
    else say(answer.reason === 'no_folder' ? TOLD.noFolder : answer.reason === 'head_moved' ? VIEW.gate.fresh : TOLD.worktreeFailed(answer.detail), 'warning');
  };
  const toTell = () => {
    if (telling) return void setTell(pull, null);
    if (author.made !== null && onThisMac(author.made)) return void setTell(pull, author.made);
    setOpen('tell');
  };

  const item = (words: string, run: () => void, enabled = true, mark?: ReactNode) => (
    <DropdownMenu.Item key={words} disabled={!enabled} onSelect={run} className={MENU_ITEM}>{words}{mark}</DropdownMenu.Item>
  );
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <NamedGlyph label={VIEW.more}><MoreIcon className="size-4" /></NamedGlyph>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} aria-label={VIEW.more} className={MENU_BOX}>
            {view.can.edit && (
              <>
                {item(MENU.edit, () => setOpen('edit'))}
                {item(MENU.labels, () => setOpen('labels'))}
                {going && item(MENU.reviewers, () => setOpen('reviewers'))}
                {going && item(MENU.base, () => setOpen('bases'))}
              </>
            )}
            {going && !view.mine && item(MENU.review, () => setOpen('review'), !fresh)}
            {view.can.edit && going && item(view.state === 'draft' ? MENU.ready : MENU.draft, () => void act({ act: 'draft', pull, draft: view.state !== 'draft' }, null))}
            <DropdownMenu.Separator className={MENU_RULE} />
            {going && item(MENU.worktree, () => void worktree(view.head.oid, false), !making)}
            {going && (
              <DropdownMenu.CheckboxItem checked={telling} onSelect={toTell} className={MENU_ITEM}>
                <span className="min-w-0">
                  {MENU.tell}
                  {tell !== null && <small className="block truncate text-ui-sm text-fg-muted">{tell.stopped === null ? titleOfSession(tell.appSessionId) : STOPPED[tell.stopped]}</small>}
                </span>
                <DropdownMenu.ItemIndicator className="ml-auto"><CheckIcon className="size-4" /></DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
            )}
            {going && <DropdownMenu.Separator className={MENU_RULE} />}
            {view.can.edit && going && item(MENU.close, () => void act({ act: 'close', pull }, TOLD.closed))}
            {view.can.edit && view.state === 'closed' && item(MENU.reopen, () => void act({ act: 'reopen', pull }, TOLD.reopened))}
            {item(MENU.copyLink, () => void copyLink(pull))}
            {item(MENU.github, () => void openPull(pull))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {open === 'edit' && <EditSheet view={view} onClose={close} />}
      {(open === 'labels' || open === 'reviewers' || open === 'bases') && <ChoiceSheet key={open} view={view} of={open} onClose={close} />}
      {open === 'review' && <ReviewSheet view={view} onClose={close} />}
      {open === 'tell' && <ChooseSession key={pullKey(pull)} title={SHEET.tellTitle} first={author.guess === null ? [] : [author.guess]} note={VIEW.guess} only={onThisMac} onClose={close} onPick={(id) => { close(); void setTell(pull, id); }} />}
      {open !== null && typeof open === 'object' && <TrustSheet from={open.trust} head={open.head} onClose={close} onTrust={() => { close(); void worktree(open.head, true); }} />}
    </>
  );
}
