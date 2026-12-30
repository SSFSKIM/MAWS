// Message tools stay inside the writing surface; the destination has its own line below it. The plugin's mode slot
// follows permission mode, and dictation status stays next to the mic even when the trailing controls wrap.
import type { ReactNode, RefObject } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { EditorHandle } from '../editor/controller';
import { PlusMenu } from '../plus-menu/PlusMenu';
import type { FrameBindings } from './bindings';
import { ModeChip } from './ModeChip';
import { ModelChip } from './ModelChip';
import { PluginModeSlot } from './PluginSites'; // R2
import { MicControl } from '../dictation/MicControl'; // E9

export interface ToolbarProps {
  appSessionId: AppSessionId; // W3: the model chip's menu is the session's
  bindings: FrameBindings;
  cwd: string;
  editor: RefObject<EditorHandle | null>;
  // a chip showing an engine read opened: the location reads the permission rules (its directories), the mode and the
  // model the engine's models
  onOpen?(what: 'models' | 'rules'): void;
  ring?: ReactNode; // the session's context ring, after the model at the right edge (W10)
}

export function Toolbar({ appSessionId, bindings, cwd, editor, onOpen, ring = null }: ToolbarProps) {
  return (
    <div role="toolbar" aria-label="Composer tools" className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1">
      <PlusMenu appSessionId={appSessionId} cwd={cwd} editor={editor} directories={bindings.directories} tools={bindings.tools} terminalMedia={bindings.terminalMedia} />
      <ModeChip appSessionId={appSessionId} binding={bindings.mode} onOpen={() => onOpen?.('models')} />
      {/* R2: a plugin's mode slot after the permission mode, only while a plugin draws one */}
      <PluginModeSlot appSessionId={appSessionId} />
      {/* E9: the microphone, its capture state and notice */}
      <MicControl appSessionId={appSessionId} />
      <span className="ml-auto flex min-w-0 max-w-full shrink-0 items-center gap-0.5">
        <ModelChip appSessionId={appSessionId} binding={bindings.model} onOpen={() => onOpen?.('models')} onClosed={() => editor.current?.focus()} />
        {ring}
      </span>
    </div>
  );
}
