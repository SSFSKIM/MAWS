import { Mark, type MarkSize } from '../../ui/Mark';

export function AddToChatIcon(props: MarkSize) {
  return (
    <Mark {...props}>
      <path d="M11 2.6H6A4 4 0 0 0 2 6.6v4a4 4 0 0 0 2.6 3.75v3.35l4.8-2.9H14a4 4 0 0 0 4-4v-.9" fill="currentColor" fillOpacity=".08" />
      <path d="M12 5h6m-3-3v6M6.1 8.2h2.2m-2.2 3h6.5" />
    </Mark>
  );
}
