// When a look is heard (mod client repair, U6): only once the person turned a look's sound on, only while MAWS's own
// sounds are on, and only from the session in front of them, in the window they are using. The ambience stops while a
// request waits for them and while they dictate. A cue answers what just happened in that session; what happens while
// they are elsewhere has MAWS's own notification sound. A clip a mod plays itself (`$.audio.play`) never comes here:
// on macOS Claude Code plays it (Settings › Appearance says so).
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SessionEvent } from '@shared/graph/events';
import { isWindowActive, onWindowActivity } from '../app/window-active';
import { useDictationStore } from '../composer/dictation/store';
import { ipc } from '../ipc/client';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { selectWaitingRequests, useAttention } from '../stores/attention';
import { useSettings } from '../stores/settings';
import { useLookChoices } from './choices';
import { createLookPlayer, type LookPlayer } from './sound';
import type { Worn } from './worn';

const CUES: Partial<Record<SessionEvent['kind'], string>> = {
  'user.message': 'send',
  'tool.use': 'tool',
  'boundary.compaction': 'compact',
  'permission.requested': 'ask',
  'question.requested': 'ask',
  'plan.requested': 'ask',
};
const APART_MS = 120; // a burst of calls is one sound

// Another session's look is another player: a cue still sounding goes with the session it was for
export function LookSound({ worn }: { worn: Worn | null }) {
  const allowed = useSettings((s) => s.state?.settings.notifications.sound === true);
  const on = useLookChoices((s) => s.sound.on);
  return worn && !worn.refused && worn.look.sound !== undefined && allowed && on ? <Heard key={`${worn.session} ${worn.look.mod}`} worn={worn} /> : null;
}

const FRESH_MS = 10_000; // an event read back from the session's record is not one that just happened
const cueOf = (event: SessionEvent): string | null => {
  if (event.agentId !== null || Date.now() - Date.parse(event.at) > FRESH_MS) return null;
  if (event.kind === 'turn.ended') return event.isEchoReceipt ? null : event.isError ? 'error' : 'done';
  if (event.kind === 'user.message' && event.isSynthetic) return null;
  return CUES[event.kind] ?? null;
};

function Heard({ worn: { session, look } }: { worn: Worn }) {
  const { ambience: wanted, volume } = useLookChoices((s) => s.sound);
  const active = useSyncExternalStore(onWindowActivity, isWindowActive);
  const waiting = useAttention((s) => selectWaitingRequests(s, session).length > 0);
  const dictating = useDictationStore((s) => s.capture !== null);
  const [player, setPlayer] = useState<LookPlayer | null>(null);
  const sound = look.sound as { ambience?: unknown; cues?: Record<string, unknown> } | null;
  const ambience = wanted && active && !waiting && !dictating ? (sound?.ambience ?? null) : null;

  useEffect(() => {
    const audio = new AudioContext();
    const made = createLookPlayer(audio);
    setPlayer(made); // eslint-disable-line react-hooks/set-state-in-effect -- the audio device is opened by the effect that closes it
    // a page the person has not touched yet may not sound: the first press or key lets it
    const wake = () => void audio.resume();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    return () => {
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('keydown', wake, true);
      made.close();
    };
  }, []);
  useEffect(() => player?.volume(volume), [player, volume]);
  useEffect(() => {
    if (!player || ambience === null) return;
    player.ambience(ambience);
    return () => player.ambience(null);
  }, [player, ambience]);
  useEffect(() => {
    const cues = sound?.cues;
    if (!player || !cues) return;
    const last = new Map<string, number>();
    return listenToLaunch(ipc, { appSessionId: session, kinds: ['turn.ended', ...(Object.keys(CUES) as (keyof typeof CUES)[])] }, { playsNew({ events }) {
      if (!isWindowActive()) return;
      for (const event of events) {
        const cue = cueOf(event);
        if (cue === null || cues[cue] === undefined || performance.now() - (last.get(cue) ?? -Infinity) < APART_MS) continue;
        last.set(cue, performance.now());
        player.cue(cues[cue]);
      }
    } });
  }, [player, session, sound]);
  return null;
}
