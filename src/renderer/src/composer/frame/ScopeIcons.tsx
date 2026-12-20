import { Icon } from '../../app/IconButton';

export function MachineIcon() {
  return (
    <Icon className="size-4">
      <rect x="2.5" y="3" width="11" height="8" rx="1.25" />
      <path d="M1 13h14" />
    </Icon>
  );
}

export function BranchIcon() {
  return (
    <Icon className="size-4">
      <circle cx="4" cy="12" r="1.75" />
      <circle cx="12" cy="4" r="1.75" />
      <path d="M4 2v8m8-4c0 4-8 1-8 4" />
    </Icon>
  );
}
