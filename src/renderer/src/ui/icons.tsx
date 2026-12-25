// Shared drawings. Keep the colour on the control, and use ink at low opacity for a second plane.
import { Mark, type MarkSize } from './Mark';

export const SidebarIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path fill="currentColor" opacity=".2" stroke="none" d="M7.25 3.3v13.4H5Q2 16.7 2 13.6V6.4q0-3.1 3-3.1Z" />
    <rect x="2" y="3.25" width="16" height="13.5" rx="3" />
    <path d="M7.25 3.6v12.8" />
  </Mark>
);
export const PanelIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path fill="currentColor" opacity=".2" stroke="none" d="M12.75 3.3v13.4H15q3 0 3-3.1V6.4q0-3.1-3-3.1Z" />
    <rect x="2" y="3.25" width="16" height="13.5" rx="3" />
    <path d="M12.75 3.6v12.8" />
  </Mark>
);
export const MaximizeIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M11.75 3.4h4.85v4.85M8.25 16.6H3.4v-4.85M16.25 3.75 11 9M3.75 16.25 9 11" /></Mark>
);
export const RestoreIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M16.65 8.1H11.9V3.35M3.35 11.9H8.1v4.75M12.25 7.75 17 3M7.75 12.25 3 17" /></Mark>
);
export const FloatIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M6.25 16.25H5A3 3 0 0 1 2 13.25v-7a3 3 0 0 1 3-3h9.5a3 3 0 0 1 3 3v.5" />
    <rect x="9" y="9.5" width="9" height="7.25" rx="1.8" fill="currentColor" fillOpacity=".14" />
  </Mark>
);
export const PenIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="m3 17 .78-3.9L13.9 3a2.2 2.2 0 0 1 3.1 3.1L6.9 16.22Z" />
    <path d="m12.35 4.55 3.1 3.1" />
  </Mark>
);
export const ChevronDownIcon = (props: MarkSize) => (
  <Mark {...props}><path d="m5.1 7.7 4.9 4.8 4.9-4.8" strokeWidth="2" /></Mark>
);
export const ChevronLeftIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M12.3 4.9 7.4 10l4.9 5.1" strokeWidth="1.9" /></Mark>
);
export const FolderIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M2 6a2.5 2.5 0 0 1 2.5-2.5h2.4c.85 0 1.25.21 1.83.86l.84.96c.4.46.76.68 1.51.68h4.42A2.5 2.5 0 0 1 18 8.5V14a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 2 14Z" fill="currentColor" fillOpacity=".09" />
  </Mark>
);
export const FolderOpenIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M2.2 14.7 1.65 6a2.3 2.3 0 0 1 2.3-2.45h2.82c.8 0 1.22.23 1.76.81l.88.94c.48.5.92.7 1.67.7h3.1c1.29 0 2.12.73 2.12 1.95" />
    <path d="m2.3 14.2 1.24-4.08A2.25 2.25 0 0 1 5.75 8.5h11.12c1.08 0 1.78.91 1.43 2.04l-1.34 4.25a2.46 2.46 0 0 1-2.4 1.72H4c-1.3 0-2.1-1.04-1.7-2.31Z" fill="currentColor" fillOpacity=".16" />
  </Mark>
);
export const FileIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M10.4 2H6.6A2.6 2.6 0 0 0 4 4.6v10.8A2.6 2.6 0 0 0 6.6 18h6.8a2.6 2.6 0 0 0 2.6-2.6v-8L10.4 2Z" />
    <path d="M10 2.3V6a1.7 1.7 0 0 0 1.7 1.7h4" />
  </Mark>
);
export const SearchIcon = (props: MarkSize) => (
  <Mark {...props}><circle cx="8.55" cy="8.55" r="6.05" /><path d="m13.15 13.15 4.3 4.3" strokeWidth="1.9" /></Mark>
);
export const PinIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="m10.5 2.1 7.4 7.4-2.3.35-3.25 3.25-.13 2.9L4 7.78l2.9-.13 3.25-3.25Z" fill="currentColor" fillOpacity=".15" />
    <path d="m8 12-5.5 5.5" />
  </Mark>
);
export const ArchiveIcon = (props: MarkSize) => (
  <Mark {...props}>
    <rect x="2" y="3" width="16" height="4" rx="1.5" fill="currentColor" fillOpacity=".12" />
    <path d="M3.5 7.2V15a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7.2M8 10.6h4" />
  </Mark>
);
export const PlusIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M10 3.5v13M3.5 10h13" strokeWidth="1.8" /></Mark>
);
export const CloseIcon = (props: MarkSize) => (
  <Mark {...props}><path d="m5 5 10 10M15 5 5 15" strokeWidth="1.9" /></Mark>
);
export const MoreIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M3.65 10h.01M10 10h.01M16.35 10h.01" strokeWidth="3.1" /></Mark>
);
export const ChecklistIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="m3 5.5 1.5 1.5L7 4M3 14l1.5 1.5L7 12.5M10.5 6H17M10.5 14.5H17" />
  </Mark>
);
export const CheckIcon = (props: MarkSize) => (
  <Mark {...props}><path d="m3.4 10 4.25 4.25L16.6 5.4" strokeWidth="2" /></Mark>
);
export const CopyIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M5 13H4.5A2.5 2.5 0 0 1 2 10.5v-6A2.5 2.5 0 0 1 4.5 2h6A2.5 2.5 0 0 1 13 4.5V5" />
    <rect x="7" y="7" width="11" height="11" rx="2.5" fill="currentColor" fillOpacity=".08" />
  </Mark>
);
export const BranchIcon = (props: MarkSize) => (
  <Mark {...props}>
    <circle cx="5.5" cy="4" r="2" /><circle cx="5.5" cy="16" r="2" /><circle cx="14.5" cy="5" r="2" />
    <path d="M5.5 6v8m9-7c0 6-9 2-9 7" />
  </Mark>
);
export const SortIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M3 5h8M3 10h5M3 15h3m8.5-10.5v11m-3.25-3.25 3.25 3.25 3.25-3.25" /></Mark>
);
export const SpeakerIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M3 7.6v4.8h2.9l3.9 3.3V4.3L5.9 7.6Zm9.9-.2q1.5 2.6 0 5.2m2.4-7.6q3 5 0 10" /></Mark>
);
export const SpeakerOffIcon = (props: MarkSize) => (
  <Mark {...props}><path d="M3 7.6v4.8h2.9l3.9 3.3V4.3L5.9 7.6Zm10 .4 4 4m0-4-4 4" /></Mark>
);
export const GearIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M8.5 2.15q1.5-.3 3 0l.55 1.8 1.6.93 1.85-.45q1.06 1.06 1.5 2.6l-1.28 1.39v1.86l1.28 1.4q-.44 1.53-1.5 2.6l-1.85-.45-1.6.92-.55 1.8q-1.5.3-3 0l-.55-1.8-1.6-.92-1.85.45q-1.06-1.07-1.5-2.6l1.28-1.4V8.42L3 7.03q.44-1.54 1.5-2.6l1.85.45 1.6-.93Z" transform="translate(0 .65)" />
    <circle cx="10" cy="10" r="2.6" />
  </Mark>
);
