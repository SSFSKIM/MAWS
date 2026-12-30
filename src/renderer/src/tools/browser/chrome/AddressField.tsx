// E4a (Task 3.3): the address field (Design §4 "Address field", §14; Decision Log 34 and 49). Unfocused it shows the
// page's address as `displayUrl` builds it, the host in the text colour and the rest muted, behind a lock for https and
// a struck lock for http, centered as Codex's is; an empty tab shows the placeholder. Focused (a click, or main's
// `focusAddress` for ⌘L pressed in the page) it holds the whole URL selected; typing opens the suggestions: the typed
// address, then the partition's history (`browser.history.suggest`, 60 ms after the last keystroke, the newest query's
// answer only; cua #90: an imported profile's bookmarks first, with the bookmark star). cua #90: an internal tab (an
// extension's options page) shows "<extension name> · Options", read-only, with no suggestions; its URL is never drawn. ↑ and ↓ move, Enter runs the
// highlighted row (the typed address by default), Esc puts the URL back and leaves. What goes to main is always a parsed
// URL, never the typed text; a refused scheme raises the chrome's line and keeps the text. A tab-less surface opens a tab for the address.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref, type RefObject } from 'react';
import { DEFAULT_PARTITION, type BrowserTab } from '@shared/browser/tab';
import { displayUrl, resolveAddress } from '@shared/browser/url';
import type { AppSessionId } from '@shared/graph/ids';
import { ipc } from '../../../ipc/client';
import { placeOf, usePlace } from '../../../ipc/place';
import { followChat, navigate, openMainTab, openTab } from '../actions';
import { BROWSER_COPY } from '../copy';
import { holdCover } from '../covering';
import { InsecureIcon, LockIcon, PuzzleIcon } from '../icons';
import { chatMachine } from '../forward';
import { useSearchUrl } from '../settings';
import { raiseNotice } from '../store';
import { optionId, Suggestions } from './Suggestions';
import { addressRows, defaultRow, moveRow, type AddressRow, type HistorySuggestion } from './address-rows';

export const SUGGEST_DEBOUNCE_MS = 60;

export interface AddressFieldProps {
  appSessionId: AppSessionId;
  surface: 'panel' | 'main';
  tab: BrowserTab | null;
  inputRef: RefObject<HTMLInputElement | null>;
  boxRef?: Ref<HTMLDivElement>; // cua #90: the field's slot, which the action bar measures
}

export function AddressField(props: AddressFieldProps) {
  const internal = props.tab?.internal ?? null; // cua #90
  return internal ? <InternalAddress title={internal.title} inputRef={props.inputRef} boxRef={props.boxRef} /> : <WebAddress {...props} />;
}

// cua #90: an internal tab's field: its title beside a puzzle piece, centred as an address is, read-only (⌘L still
// focuses it; Esc leaves it); no URL, no suggestions.
function InternalAddress({ title, inputRef, boxRef }: { title: string; inputRef: AddressFieldProps['inputRef']; boxRef: AddressFieldProps['boxRef'] }) {
  return (
    <div ref={boxRef} data-address-box="" className="relative min-w-0 flex-1 px-1">
      <div data-address-internal="" className="relative flex h-7 items-center rounded-md border border-transparent px-2" title={title}>
        <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 overflow-hidden px-2 text-ui whitespace-nowrap">
          <PuzzleIcon className="size-3.5 shrink-0 text-fg-muted" />
          <span className="min-w-0 truncate text-fg">{title}</span>
        </span>
        <input
          ref={inputRef}
          readOnly
          aria-label={BROWSER_COPY.address}
          value={title}
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.blur();
          }}
          className="h-full w-full min-w-0 bg-transparent text-ui text-transparent caret-transparent outline-none"
        />
      </div>
    </div>
  );
}

function WebAddress({ appSessionId, surface, tab, inputRef, boxRef }: AddressFieldProps) {
  const searchUrl = useSearchUrl();
  const listId = useId();
  const [draft, setDraft] = useState<string | null>(null); // the field's text while focused; null unfocused
  const [listOpen, setListOpen] = useState(false); // typing opened the list
  const [history, setHistory] = useState<HistorySuggestion[]>([]);
  const [highlight, setHighlight] = useState<number | null>(null); // null: the default row
  const asked = useRef(0); // the newest history query
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const url = tab?.url ?? '';
  const partition = tab?.partition ?? DEFAULT_PARTITION;
  const focused = draft !== null;

  const rows = focused && listOpen ? addressRows(draft, history, searchUrl) : [];
  const shown = rows.length > 0;
  const index = highlight ?? defaultRow(rows);

  useEffect(() => (shown ? holdCover() : undefined), [shown]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // RW9 F5: before anything is opened in it, by whatever way
  const place = usePlace(appSessionId);
  useEffect(() => {
    if (tab !== null) followChat(tab, chatMachine(appSessionId));
  }, [tab, appSessionId, place]);
  useLayoutEffect(() => {
    if (focused) inputRef.current?.select();
  }, [focused, inputRef]);

  const machine = tab ? (tab.machine ?? ipc.localMachine) : placeOf(appSessionId).machine; // whose `localhost` is suggested
  const suggest = (query: string) => {
    clearTimeout(timer.current);
    const mine = ++asked.current;
    timer.current = setTimeout(() => {
      void ipc.invoke('browser.history.suggest', { partition, query: query.trim(), ...(machine !== ipc.localMachine && { machine }) }).then((result) => {
        if (mine !== asked.current) return; // a newer query is out
        if (result.ok) setHistory(result.value.suggestions);
        else console.warn(`[browser] history suggestions failed: ${result.error.message}`);
      });
    }, SUGGEST_DEBOUNCE_MS);
  };

  const close = () => {
    clearTimeout(timer.current);
    asked.current++;
    setListOpen(false);
    setHistory([]);
    setHighlight(null);
  };

  const run = (row: AddressRow | null, text: string) => {
    let target: string;
    if (row !== null) {
      target = row.url;
    } else {
      if (text.trim() === '') return;
      const resolved = resolveAddress(text, searchUrl);
      if (resolved.kind === 'refused') {
        raiseNotice({ appSessionId, tabId: tab?.tabId ?? null, kind: 'refusedScheme', name: resolved.scheme });
        close();
        return;
      }
      target = resolved.url;
    }
    if (tab) navigate(tab.tabId, { url: target, typed: true });
    else void openTyped(target);
    inputRef.current?.blur();
  };

  // A surface with no tab: an empty tab of the session, navigated as typed (so the history counts it), shown where the
  // address was typed: the panel shows the session's selected tab, a main tab moves to the new tab's own.
  const openTyped = async (target: string) => {
    const opened = await openTab(appSessionId, null);
    if (!opened) return;
    navigate(opened.tabId, { url: target, typed: true });
    if (surface === 'main') openMainTab(appSessionId, opened.tabId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || draft === null) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!shown) return;
      event.preventDefault();
      setHighlight(moveRow(index, event.key === 'ArrowDown' ? 1 : -1, rows.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(rows[index] ?? null, draft);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      inputRef.current?.blur();
    }
  };

  const display = displayUrl(url);
  return (
    <div ref={boxRef} data-address-box="" className="relative min-w-0 flex-1 px-1">
      <div
        className={`relative flex h-7 items-center rounded-md border px-2 ${focused ? 'border-border-strong bg-bg' : 'border-transparent hover:bg-bg-hover'}`}
        title={focused ? undefined : url || undefined}
      >
        {!focused && display.host !== '' && (
          <span data-address-display="" aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 overflow-hidden px-2 text-ui whitespace-nowrap">
            <span data-lock={display.scheme === 'https:' ? 'secure' : 'insecure'} className="contents">
              {display.scheme === 'https:' ? <LockIcon className="size-3.5 text-fg-muted" /> : <InsecureIcon className="size-3.5 text-fg-muted" />}
            </span>
            <span className="min-w-0 truncate">
              <span className="text-fg">{display.host}</span>
              <span className="text-fg-muted">{display.rest}</span>
            </span>
          </span>
        )}
        <input
          ref={inputRef}
          role="combobox"
          aria-label={BROWSER_COPY.address}
          aria-description={display.scheme === 'http:' ? BROWSER_COPY.notSecure : undefined}
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          aria-activedescendant={shown && index >= 0 ? optionId(listId, index) : undefined}
          value={draft ?? ''}
          placeholder={display.host === '' ? BROWSER_COPY.addressPlaceholder : undefined}
          spellCheck={false}
          autoComplete="off"
          onFocus={() => {
            close();
            setDraft(url);
          }}
          onBlur={() => {
            close();
            setDraft(null);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setListOpen(true);
            setHighlight(null);
            suggest(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className={`h-full w-full min-w-0 bg-transparent text-ui text-fg outline-none placeholder:text-fg-faint ${focused ? '' : 'text-center'}`}
        />
      </div>
      {shown && <Suggestions id={listId} rows={rows} highlighted={index} onRun={(row) => run(row, draft ?? '')} />}
    </div>
  );
}
