// On another machine, show where the command runs before Run. The Memory chip lists the memory
// dialog's files (read when the menu opens), under no heading (C10), and remembers the choice per session.
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useRemoteStanding } from '../../lane-b/remote-standing';
import { ipc } from '../../ipc/client';
import { memoryTargetOf, setMemoryTarget, useComposerStore } from '../../stores/composer';
import { memoryTargetLabel, memoryTargetOptions, sameTarget, type MemoryFile } from './memory';

const CHIP = 'inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-ui-sm';

function MemoryChip({ appSessionId }: { appSessionId: AppSessionId }) {
  const target = useComposerStore((s) => memoryTargetOf(s, appSessionId));
  const standing = useRemoteStanding(appSessionId);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<MemoryFile[]>([]);
  const load = async () => {
    setError(null);
    setFiles([]);
    const result = await ipc.invoke('session.getMemoryDialog', { appSessionId });
    if (!result.ok) setError(result.error.message);
    else if (result.value.files.length === 0) setError('This session lists no memory files.');
    else setFiles(result.value.files);
  };
  return (
    <DropdownMenu.Root modal={false} onOpenChange={(open) => open && void load()}>
      <DropdownMenu.Trigger className={`${CHIP} bg-accent-soft text-fg outline-accent focus-visible:outline-2`}>
        Memory · {memoryTargetLabel(target, files)}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="z-50 min-w-56 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg">
          {files.length === 0 ? <div className="px-2 py-1 text-ui-sm text-fg-faint">{error ?? 'Reading the memory files…'}</div> : null}
          {memoryTargetOptions(files).map((option) => (
            <DropdownMenu.Item
              disabled={option.target.kind === 'user' && standing?.admin === false}
              key={`${option.target.kind}:${option.target.path ?? ''}`}
              onSelect={() => setMemoryTarget(appSessionId, option.target)}
              className="flex cursor-default flex-col rounded-sm px-2 py-1 outline-none select-none data-highlighted:bg-bg-hover"
            >
              <span>
                {sameTarget(option.target, target) ? '● ' : ''}
                {option.label}
              </span>
              <span className="text-ui-sm text-fg-faint">{option.target.kind === 'user' && standing?.admin === false ? `You need to administer ${standing.machine} to change user memory.` : option.detail}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ModeChrome({ appSessionId, mode, cwd }: { appSessionId: AppSessionId; cwd: string; mode: 'send' | 'bash' | 'memory' }) {
  const standing = useRemoteStanding(appSessionId);
  if (mode === 'send') return null;
  return (
    <div className="flex min-w-0 items-center gap-2 px-1 pb-1">
      {mode === 'bash' ? (
        <>
          <span className={`${CHIP} shrink-0 bg-bg-active font-mono text-fg`}>{standing ? `Bash · ${standing.machine}` : 'Bash'}</span>
          {standing && <span className="min-w-0 font-mono text-ui-sm text-fg-muted [overflow-wrap:anywhere]">{cwd}</span>}
        </>
      ) : (
        <MemoryChip appSessionId={appSessionId} />
      )}
    </div>
  );
}
