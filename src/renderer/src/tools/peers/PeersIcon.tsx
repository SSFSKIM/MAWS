// The Peers tool's icon, and a peer row's glyph: two sessions joined, the one that spawned and the one it spawned. In a
// module of its own, so a row draws it without a cycle through its tool.
import { Mark } from '../../ui/Mark';

export function PeersIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <rect x="1.8" y="2.5" width="9.2" height="7" rx="2" fill="currentColor" fillOpacity=".12" />
      <rect x="9" y="10.5" width="9.2" height="7" rx="2" />
      <path d="M5 9.6V12a2 2 0 0 0 2 2h2" />
    </Mark>
  );
}
