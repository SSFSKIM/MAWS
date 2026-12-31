// The page (§P; T15, T19, T20, T28): which screen it shows is decided from two facts alone, whether the browser holds a
// credential and what the live connection's opening said of it. No credential: the pairing screen, with no request
// made and no socket opened. A credential: the connection opens, the frame shows at `paired`, and the pairing screen at
// a refusal, which deletes nothing, so the tab comes back by itself once the real `mawsd` answers again. Until the first
// `paired` the ground is blank, and after a second without a connection the frame stands with its band. Nothing else is
// asked of the server to find out, since any such request would carry the credential before the server had proven
// itself. The pairing screen keeps the address the browser asked for, and that place shows once paired. The page reads
// its path alone (T20).
//
// Once paired, the connection's snapshots and changes feed the store (store.ts), which reads the model of the session
// on screen; what the frame holds is the workspace (views/Workspace.tsx). The band under the bar says
// when the page is not connected, once a second has passed (availability.ts). A tab hidden for five minutes lets its
// connection go and opens it again when it is shown (T15), so a forgotten tab costs nothing. The store is one pairing's:
// a pairing that ends or changes resets it, so pairing again without a reload shows nothing of the one before. The
// Task Board's store (board/store.ts) is made and fed beside it, under the same rules (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md §12): it reads the board only at the board's place, `/tasks`. So is Messages'
// (messages/store.ts; docs/doperpowers/specs/2026-12-24-messages-page-design.md), which reads only at `/messages`.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createApi } from './api';
import { createAsksStore } from './asks';
import { BAND_AFTER_MS, bandOf } from './availability';
import { pageBoardHost } from './board/host';
import { createBoardStore, wakesMawsOf } from './board/store';
import { createChunkGate, installChunkGate } from './chunk-gate';
import { PAGE } from './copy';
import { readPairing, STORAGE_PREFIX, writePairing, type StoredPairing } from './credential';
import { Frame } from './frame/Frame';
import { connect, type Connection, type Live } from './live';
import { pageLive } from './page-live';
import { PairingScreen } from './pairing/PairingScreen';
import { pathOf, placeOf, type Place } from './route';
import { onMemory, readBaseline } from './memory';
import { createMessagesStore } from './messages/store';
import { createStore } from './store';
import { pairingStored, unpairScreen, type Unpaired } from './unpair';

// The workspace is in the page's own load, not a chunk asked for later: a module load that failed stays failed in a
// browser's module map (Chromium's, as the browser suite runs it), so a workspace asked for at `paired` while mawsd went
// away could never be had again without a reload. Loading it with the page also means an open tab loads no code of its
// own after the page's load but the Markdown stack's own lazy parts (a highlighter's language, a diagram's renderer).
import Workspace from './views/Workspace';
import { useOutline } from '../../../src/renderer/src/sheet';

const OUTLINE_KEY = `${STORAGE_PREFIX}outline`; // whether the outline stands open on a wide window

type Screen = 'waiting' | 'pairing' | 'frame';

export const HIDDEN_MS = 5 * 60_000; // a tab hidden this long lets its connection go (T15)

const liveUrl = () => `ws://${location.host}/live`;
const pairingKey = (pairing: StoredPairing | null) => (pairing === null ? null : `${pairing.id} ${pairing.credential}`);

// The page's one live connection, which every request that carries the credential asks first (api.ts)
const current: { live: Live | null; leaving: boolean } = { live: null, leaving: false };
addEventListener('pagehide', () => void (current.leaving = true));
addEventListener('pageshow', () => void (current.leaving = false));
const api = createApi({ proven: () => current.live?.proven() ?? null, leaving: () => current.leaving });
// The Markdown stack's lazy chunks ask the same connection (chunk-gate.ts; T28)
const chunks = createChunkGate({ proven: () => (current.live?.proven() ?? null) !== null, importer: (url) => import(/* @vite-ignore */ url) });
installChunkGate(chunks);
const store = createStore({ read: api.read, onMemory, baseline: (session) => readBaseline(session) });
const asks = createAsksStore({ send: api.ask });
const board = createBoardStore({ api });
const messages = createMessagesStore({ api: api.inbox });
// the board's host, one for the page's life, so a line it sent goes again as it was whatever the frame did meanwhile
// (P11), and a new line only for a task read on the present connection (P21)
const boardHost = pageBoardHost({ api, current: board.current, pairing: board.pairing, link: () => board.state().live, wakesMaws: () => wakesMawsOf(board.state()), takesReopen: board.takesReopen, takesFiles: board.takesFiles });
const boarded = { store: board, host: boardHost };

// Whether the tab may hold its connection: not once it has been hidden for five minutes
function useAwake(): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const seen = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (document.visibilityState === 'hidden') timer = setTimeout(() => setAwake(false), HIDDEN_MS);
      else setAwake(true);
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => {
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);
  return awake;
}

// The band's sentence, which speaks only once a second has passed in a state that is not connected
function useBand(connection: { state: Connection; since: number }): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (connection.state === 'connected' || connection.state === 'unpaired') return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, connection.since + BAND_AFTER_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [connection]);
  return bandOf(connection.state, connection.since, now);
}

export function App() {
  const [place, setPlace] = useState<Place>(() => placeOf(location.pathname));
  const [pairing, setPairing] = useState<StoredPairing | null>(() => readPairing());
  const [screen, setScreen] = useState<Screen>(() => (pairing === null ? 'pairing' : 'waiting'));
  const [unpaired, setUnpaired] = useState<Unpaired | null>(null);
  const [connection, setConnection] = useState<{ state: Connection; since: number }>(() => ({ state: 'connecting', since: Date.now() }));
  const [bar, setBar] = useState<{ title: string | null; stopped: boolean; tasks: boolean }>({ title: null, stopped: false, tasks: false });
  const awake = useAwake();
  const outline = useOutline(OUTLINE_KEY);
  const band = useBand(connection);

  useEffect(() => {
    const moved = () => setPlace(placeOf(location.pathname));
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, []);
  useEffect(() => {
    store.show(place.at === 'sheet' ? place.session : null);
    board.show(place.at === 'board' ? { task: place.task } : null);
    messages.show(place.at === 'messages' ? { project: place.project } : null);
  }, [place]);
  useEffect(() => {
    if (screen !== 'frame') document.title = PAGE.name;
  }, [screen]);

  // Another tab of this browser paired anew or unpaired: this one follows what is stored (the connection it holds proves
  // only the pairing it opened with, live.ts), and a pairing no longer stored shows the pairing screen
  useEffect(() => {
    const stored = (event: StorageEvent) => {
      const now = pairingStored(event);
      if (now === undefined) return;
      setPairing(now);
      if (now !== null) return;
      setUnpaired('refused'); // the plain line: what became of it is the other tab's to say
      setScreen('pairing');
    };
    addEventListener('storage', stored);
    return () => removeEventListener('storage', stored);
  }, []);

  // The store holds one pairing's data: reset when the pairing ends or changes, kept across its reconnects (B5)
  const storeFor = useRef(pairingKey(pairing));
  useEffect(() => {
    const key = pairingKey(pairing);
    if (key === storeFor.current) return;
    storeFor.current = key;
    store.reset();
    asks.reset();
    board.reset();
    messages.reset();
  }, [pairing]);

  useEffect(() => {
    if (pairing === null || !awake) return;
    const live = connect({
      url: liveUrl(),
      origin: location.origin, // what the server's proof must cover (T28)
      pairing: readPairing, // read as each socket opens: what is stored now
      ...pageLive({
        store,
        asks,
        board,
        messages,
        chunks,
        paired: () => {
          setUnpaired(null);
          setScreen('frame');
        },
        state: (state) => {
          setConnection({ state, since: Date.now() });
          if (state !== 'unpaired') return;
          setUnpaired('refused');
          setScreen('pairing');
        },
      }),
    });
    current.live = live;
    return () => {
      live.close();
      store.stale(); // a connection let go (the tab slept, or the pairing changed): not fresh until the next one's read
      messages.ended();
      board.ended(); // and no task current until the next one's read of it (P21)
      if (current.live === live) current.live = null;
      setConnection({ state: 'connecting', since: Date.now() }); // the next connection, or none while the tab sleeps
    };
  }, [pairing, awake]);

  const navigate = useCallback((next: Place) => {
    history.pushState(null, '', pathOf(next));
    setPlace(next);
  }, []);

  // The person's own Unpair (unpair.ts): asked of mawsd only over a proven connection, and the pairing forgotten here at
  // once, whatever and whenever mawsd answers; the pairing screen says "not paired" at once and, once mawsd answers,
  // which of the three it was, unless the browser was paired again meanwhile
  const unpairs = useRef(0);
  const unpair = () => {
    const outcome = unpairScreen({ shown: pairing, api, close: () => current.live?.close() }); // the pairing this screen belongs to
    const now = readPairing();
    setPairing(now);
    if (now !== null) return; // another tab paired this browser anew: this one follows it
    const which = (unpairs.current += 1);
    setUnpaired('refused'); // the plain line until mawsd answers
    setScreen('pairing');
    void outcome.then((said) => which === unpairs.current && readPairing() === null && setUnpaired(said));
  };

  if (screen === 'pairing')
    return (
      <PairingScreen
        unpaired={unpaired}
        pair={api.pair}
        onPaired={(paired) => {
          unpairs.current += 1; // an earlier Unpair's answer no longer speaks here
          writePairing(paired);
          setPairing(paired); // a new connection opens with it; the frame shows at its `paired`
        }}
      />
    );
  if (screen === 'waiting' && band === null) return null;
  const onSheet = place.at === 'sheet';
  return (
    <Frame
      place={place}
      title={place.at === 'overview' ? null : bar.title}
      stopped={onSheet && bar.stopped}
      tasks={bar.tasks}
      outline={{ open: outline.open, toggle: outline.toggle }}
      band={band}
      navigate={navigate}
      unpair={unpair}
    >
      {screen === 'frame' && <Workspace place={place} store={store} asks={asks} board={boarded} messages={messages} api={api} connection={connection.state} outline={outline} navigate={navigate} setBar={setBar} />}
    </Frame>
  );
}
