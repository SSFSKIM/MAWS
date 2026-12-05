// The Peers tool's icon, and a peer row's glyph: two sessions joined, the one that spawned and the one it spawned. In a
// module of its own, so a row draws it without a cycle through its tool.
import { Icon } from '../../app/IconButton';

export function PeersIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <rect x="1.5" y="2.5" width="6" height="5" rx="1.25" />
      <rect x="8.5" y="8.5" width="6" height="5" rx="1.25" />
      <path d="M4.5 7.5v3.5h4" />
    </Icon>
  );
}
