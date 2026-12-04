// A stub (the Task Board's B7, M7's red run): the person's attaching draws its field alone.
import type { ReactNode } from 'react';

export interface AttachingFile {
  ref: string;
  name: string;
  state: 'attaching' | 'attached' | 'refused';
  note?: string;
}

export interface AttachingWords {
  attach: string;
  attaching: string;
  remove: string;
  removeName(name: string): string;
}

export interface AttachingProps {
  files: readonly AttachingFile[];
  onAdd(file: Blob, name: string | null): void;
  onRemove(ref: string): void;
  words: AttachingWords;
  offer: boolean;
  disabled?: boolean;
  children: ReactNode;
}

export function Attaching({ children }: AttachingProps) {
  return <div data-attaching="">{children}</div>;
}
