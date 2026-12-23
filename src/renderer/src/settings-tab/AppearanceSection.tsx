// The Appearance section (C11 execution document, Interfaces "Settings tab" Appearance; ruled 2026-09-29): C1's theme,
// and the monospace font the terminal and code blocks draw in (`appearance.monoFont`, the root `--font-mono` override).
// W2: the transcript's width (`appearance.transcriptWidth`, the root `--measure`; Claude Desktop's three). The rest of
// typography stays the tokens. Mod client repair, U6: the mods whose look the person turned off, and a look's sound.
import { useEffect } from 'react';
import { LOOK_VOLUMES } from '@shared/ipc/schema/layout';
import { TRANSCRIPT_WIDTHS, type Settings, type ThemeSetting, type TranscriptWidth } from '@shared/ipc/schema';
import { useLookChoices } from '../look/choices';
import { APPEARANCE } from './copy';
import { monoFontStack } from './mono-font';
import { Chip, INPUT, Segment, Setting, Switch, TEXT_ACTION, useCommittedDraft, writeSettings } from './parts';

const THEMES = (['light', 'dark', 'system'] as const satisfies readonly ThemeSetting[]).map((value) => ({ value, label: APPEARANCE.themes[value] }));
const WIDTHS = TRANSCRIPT_WIDTHS.map((width) => ({ value: String(width) as `${TranscriptWidth}`, label: APPEARANCE.transcriptWidths[width] }));

export function AppearanceSection({ settings }: { settings: Settings }) {
  const [draft, field] = useCommittedDraft(settings.appearance.monoFont, (next) => writeSettings({ appearance: { monoFont: next } }));
  return (
    <>
      <Setting row="appearance.theme">
        <Segment label={APPEARANCE.theme} value={settings.theme} options={THEMES} onChange={(theme) => writeSettings({ theme })} />
      </Setting>
      <LookSettings audible={settings.notifications.sound} />
      <Setting row="appearance.transcriptWidth">
        <Segment
          label={APPEARANCE.transcriptWidth}
          value={String(settings.appearance.transcriptWidth) as `${TranscriptWidth}`}
          options={WIDTHS}
          onChange={(width) => writeSettings({ appearance: { transcriptWidth: Number(width) as TranscriptWidth } })}
        />
      </Setting>
      <Setting row="appearance.monoFont">
        <input aria-label={APPEARANCE.monoFont} placeholder={APPEARANCE.monoFontPlaceholder} maxLength={200} spellCheck={false} {...field} className={`${INPUT} max-w-[260px]`} />
        {/* The preview draws in the family being typed, falling back through the token stack as the terminal does. */}
        <span data-testid="mono-preview" aria-hidden className="text-code whitespace-pre text-fg" style={{ fontFamily: monoFontStack(draft) ?? 'var(--font-mono)' }}>
          {APPEARANCE.preview}
        </span>
      </Setting>
    </>
  );
}

const VOLUMES = LOOK_VOLUMES.map((volume) => ({ value: volume, label: APPEARANCE.lookVolumes[volume] }));

function LookSettings({ audible }: { audible: boolean }) {
  const { off, sound, load, setOff, setSound } = useLookChoices();
  useEffect(() => load(), [load]);
  return (
    <>
      <Setting row="appearance.looks" state={off.size > 0 ? 'off' : 'default'}>
        {off.size === 0 && <span className="text-ui-sm text-fg-muted">{APPEARANCE.looksAllOn}</span>}
        {[...off].sort().map((mod) => (
          <span key={mod} className="inline-flex max-w-full items-center gap-0.5">
            <Chip>{APPEARANCE.looksOff(mod)}</Chip>
            <button type="button" aria-label={APPEARANCE.looksTurnOnName(mod)} onClick={() => setOff(mod, false)} className={TEXT_ACTION}>
              {APPEARANCE.looksTurnOn}
            </button>
          </span>
        ))}
      </Setting>
      <Setting row="appearance.lookSound" state={audible ? 'default' : 'muted'}>
        <Switch label={APPEARANCE.lookSoundOn} checked={sound.on} onChange={(on) => setSound({ on })} />
        {sound.on && (
          <>
            <label className="flex items-center gap-1.5 text-ui-sm text-fg-muted">
              <input type="checkbox" checked={sound.ambience} onChange={(event) => setSound({ ambience: event.target.checked })} className="accent-accent" />
              {APPEARANCE.lookAmbience}
            </label>
            <Segment label={APPEARANCE.lookVolume} value={sound.volume} options={VOLUMES} onChange={(volume) => setSound({ volume })} />
          </>
        )}
      </Setting>
    </>
  );
}
