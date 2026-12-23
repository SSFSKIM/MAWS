// Two of the file tab's bar controls the word cut (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M3 task 5) drew
// as marks in place of words:
// - `ViewMenu` (T305): the view's once-set setting, Wrap, a check item in a menu behind a sliders glyph named "View",
//   that word its accessible name and its tooltip, a tip the keyboard reaches (the shared `NamedGlyph`).
// - `ArrivalRing` (T324): a long file still arriving, a ring that fills as its pieces land, named by the wait's words
//   ("Loading 1.0 MB of 5.2 MB"); it takes Tab, and its two sizes are its tooltip and its description.
import type { AppSessionId } from '@shared/graph/ids';
import { DropdownMenu } from 'radix-ui';
import { Icon } from '../../../app/IconButton';
import { NamedGlyph } from '../../../ui/glyph';
import { useWorkingFolder } from '../../../sessions/working-folder';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../../../ui/tip';
import { REVIEW_COPY, VIEWER_COPY } from '../copy';
import { returnToReview, useReviewOrigin } from '../review/working-file';
import { existingViewState, useViewer, type ViewerEntry } from './viewer-store';
import { toast } from '../../../stores/notices';
import { CopyIcon } from '../../../ui/icons';

// The glyph's look at the bar's height; open while its menu is (`aria-expanded`: the tooltip and the menu each set their
// own `data-state` on the one button, so that attribute says neither reliably)
const TRIGGER =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 aria-expanded:bg-bg-active aria-expanded:text-fg';
const WORDS = 'shrink-0 whitespace-nowrap rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
const MENU = 'z-50 min-w-36 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover';

// Copy the underlying text, not rendered markup. A modified buffer may differ from the
// store's baseline; don't save it or read the file again to obtain its contents.
// `words`: drawn as a button that says so, where copying is a way to keep the text.
export function CopyFileContents({ entry, words }: { entry: ViewerEntry; words?: string }) {
  const copy = async () => {
    const failed = () => toast({ level: 'warning', text: 'Couldn’t copy file contents', actions: [], dismissible: true });
    if (useViewer.getState().entries.get(entry.tabId) !== entry) return failed();
    const text = entry.dirty ? existingViewState(entry.tabId)?.docOf?.() : entry.text;
    if (text === undefined) return failed();
    try {
      await navigator.clipboard.writeText(text);
      toast({ level: 'info', text: 'File contents copied', actions: [], dismissible: true });
    } catch {
      failed();
    }
  };
  if (words !== undefined) {
    return (
      <button type="button" onClick={() => void copy()} className={WORDS}>
        {words}
      </button>
    );
  }
  return (
    <NamedGlyph label="Copy file contents" detail={entry.dirty ? 'Includes unsaved edits' : null} onClick={() => void copy()} className={TRIGGER}>
      <CopyIcon className="size-4" />
    </NamedGlyph>
  );
}

export function BackToReview({ appSessionId, path, line, entry }: { appSessionId: AppSessionId; path: string; line: number | null; entry: ViewerEntry | null }) {
  const origin = useReviewOrigin(appSessionId, path, entry, line);
  const directory = useWorkingFolder(appSessionId)?.path;
  if (!origin) return null;
  const { scope, commit } = origin.params;
  const comparison = commit ? REVIEW_COPY.commitChip(commit) : scope === 'turn' ? REVIEW_COPY.selectedTurn : REVIEW_COPY.scopes[scope];
  const reason = directory === origin.directory ? null : REVIEW_COPY.changedFolder;
  const tip = reason ?? `${REVIEW_COPY.backToReview} · ${comparison}`;
  return (
    <Tip content={tip} description={tip} {...unavailableClickProps(reason)}>
      <button
        type="button"
        data-back-to-review=""
        aria-label={REVIEW_COPY.backToReview}
        className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-1 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 ${UNAVAILABLE_LOOK}`}
        onClick={() => returnToReview(origin)}
      >
        <Icon className="size-3.5">
          <path d="M7 3.5 2.5 8 7 12.5M3 8h10.5" />
        </Icon>
        {REVIEW_COPY.title}
      </button>
    </Tip>
  );
}

const SlidersIcon = () => (
  <Icon className="size-3.5">
    <path d="M2.5 5h6.5M12.5 5h1M2.5 11h1M7 11h6.5" />
    <circle cx="10.75" cy="5" r="1.75" />
    <circle cx="5.25" cy="11" r="1.75" />
  </Icon>
);

export function ViewMenu({ wrap, onWrap }: { wrap: boolean; onWrap(on: boolean): void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <NamedGlyph label={VIEWER_COPY.view} data-file-view="" className={TRIGGER}>
          <SlidersIcon />
        </NamedGlyph>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
          <DropdownMenu.CheckboxItem checked={wrap} onCheckedChange={(on) => onWrap(on === true)} data-file-view-item="wrap" className={ITEM}>
            <span aria-hidden className="inline-flex size-3.5 shrink-0 items-center justify-center text-accent">
              <DropdownMenu.ItemIndicator>
                <Icon className="size-3.5">
                  <path d="M3.5 8.5l3 3 6-7" />
                </Icon>
              </DropdownMenu.ItemIndicator>
            </span>
            {VIEWER_COPY.wrap}
          </DropdownMenu.CheckboxItem>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const RADIUS = 5.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function ArrivalRing({ loaded, bytes, notice }: { loaded: number; bytes: number; notice: string }) {
  const fraction = bytes > 0 ? Math.min(1, loaded / bytes) : 0;
  const sizes = VIEWER_COPY.sizes(loaded, bytes);
  return (
    <Tip content={sizes} description={sizes}>
      <span
        role="progressbar"
        tabIndex={0}
        data-notice={notice}
        aria-label={notice}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        className="inline-flex shrink-0 items-center rounded-sm outline-accent focus-visible:outline-2"
      >
        <svg viewBox="0 0 14 14" aria-hidden="true" className="size-3.5 -rotate-90" fill="none" strokeWidth={1.5}>
          <circle cx="7" cy="7" r={RADIUS} className="stroke-border-strong" />
          <circle cx="7" cy="7" r={RADIUS} className="stroke-accent" strokeLinecap="round" strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - fraction)} />
        </svg>
      </span>
    </Tip>
  );
}
