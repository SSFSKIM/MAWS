import { Mark, type MarkSize } from './Mark';

export const OverviewIcon = (props: MarkSize) => (
  <Mark {...props}>
    <rect x="2" y="2.8" width="6.25" height="14.4" rx="1.8" fill="currentColor" fillOpacity=".15" />
    <rect x="11.75" y="2.8" width="6.25" height="5.6" rx="1.7" />
    <rect x="11.75" y="11.6" width="6.25" height="5.6" rx="1.7" />
  </Mark>
);
export const NewChatIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M9 3H6.8C3.9 3 2.5 4.4 2.5 7.3v5.9c0 2.9 1.4 4.3 4.3 4.3h5.9c2.9 0 4.3-1.4 4.3-4.3V11" />
    <path d="m8.1 9.7 7.05-7.05a1.55 1.55 0 1 1 2.2 2.2l-7.05 7.05-3.05.85Z" fill="currentColor" fillOpacity=".16" />
  </Mark>
);
export const TasksIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M17.7 9.3a7.7 7.7 0 1 1-4.9-6.47" />
    <path d="m6.7 9.3 2.95 3 7.55-7.85" strokeWidth="1.85" />
  </Mark>
);
// Projects' blocks, in columns
export const FleetIcon = (props: MarkSize) => (
  <Mark {...props}>
    <rect x="2.4" y="2.8" width="6.6" height="9" rx="1.7" fill="currentColor" fillOpacity=".15" />
    <rect x="2.4" y="14" width="6.6" height="3.4" rx="1.4" />
    <rect x="11.6" y="2.8" width="6" height="4.6" rx="1.7" />
    <rect x="11.6" y="9.6" width="6" height="7.8" rx="1.7" />
  </Mark>
);
// A case, and no folder: Files and a project's row in the sidebar are folders
export const ProjectsIcon = (props: MarkSize) => (
  <Mark {...props}>
    <rect x="2" y="6.1" width="16" height="11" rx="2.75" />
    <path d="M6.9 6.1V5a2 2 0 0 1 2-2h2.2a2 2 0 0 1 2 2v1.1" />
    <path d="M2 10.4c2.4 1.35 5.1 2.05 8 2.05s5.6-.7 8-2.05v3.95a2.75 2.75 0 0 1-2.75 2.75H4.75A2.75 2.75 0 0 1 2 14.35Z" fill="currentColor" fillOpacity=".12" />
  </Mark>
);
export const ArtifactsIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="m10 1.9 7.45 4.05v8.1L10 18.1l-7.45-4.05v-8.1Z" />
    <path d="m2.8 6.1 7.2 4 7.2-4M10 10v7.7" />
    <path d="m10 10.1 7.45-4.15v8.1L10 18.1Z" fill="currentColor" stroke="none" opacity=".17" />
  </Mark>
);
export const CustomizeIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M2 6h2.7M10 6h8M2 14h8m5.3 0H18" />
    <circle cx="7.25" cy="6" r="2.5" fill="currentColor" fillOpacity=".1" />
    <circle cx="12.75" cy="14" r="2.5" fill="currentColor" fillOpacity=".1" />
  </Mark>
);
export const FilterIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M2.6 3.4h14.8L12 10.2v4.65l-4 2v-6.65Z" fill="currentColor" fillOpacity=".1" />
  </Mark>
);
export const CardsIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M6.5 2.5h7M4 5.5h12" />
    <rect x="2.25" y="8.5" width="15.5" height="9" rx="2.6" fill="currentColor" fillOpacity=".11" />
  </Mark>
);
export const TerminalIcon = (props: MarkSize) => (
  <Mark {...props}>
    <rect x="1.8" y="3.15" width="16.4" height="13.7" rx="3" fill="currentColor" fillOpacity=".09" />
    <path d="m5.45 7.25 3 2.75-3 2.75m5.3 0h3.7" strokeWidth="1.75" />
  </Mark>
);
export const ReviewIcon = (props: MarkSize) => (
  <Mark {...props}>
    <path d="M5 6.5V12a3 3 0 0 0 3 3h1.6M15 13.5V8a3 3 0 0 0-3-3h-1.6" />
    <path d="m8 12.7 2.3 2.3L8 17.3M12 2.7 9.7 5l2.3 2.3" />
    <circle cx="5" cy="4.5" r="2.1" />
    <circle cx="15" cy="15.5" r="2.1" />
  </Mark>
);
export const BrowserIcon = (props: MarkSize) => (
  <Mark {...props}>
    <circle cx="10" cy="10" r="7.85" />
    <ellipse cx="10" cy="10" rx="3.45" ry="7.75" strokeWidth="1.4" />
    <path d="M2.5 10h15" strokeWidth="1.4" />
  </Mark>
);
