// What to do on the machine itself, where nothing here does it, with the line to run there.
import { useEffect, useState } from 'react';
import { NamedGlyph } from '../ui/glyph';
import { CopyIcon } from '../ui/icons';
import { MACHINE } from './copy';

export function ToDoThere({ words, line }: { words: string; line: string | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-3 max-w-[620px] text-fg-muted" data-machine-there="">
      <p className="m-0">{words}</p>
      {line !== null && (
        <div className="mt-1.5 flex items-start gap-1 rounded-sm border border-border bg-bg-raised py-1 pr-1 pl-2.5">
          <code className="my-1 min-w-0 flex-1 font-mono text-[12px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-fg select-text">{line}</code>
          <NamedGlyph label={copied ? MACHINE.copied : MACHINE.copy} onClick={() => void navigator.clipboard.writeText(line).then(() => setCopied(true), () => {})}>
            <CopyIcon className="size-4" />
          </NamedGlyph>
        </div>
      )}
    </div>
  );
}
