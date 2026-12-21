import { Mark } from '../../ui/Mark';

// The paperclip adds content to a message. A folder changes the session's scope.
export const AttachIcon = () => (
  <Mark className="size-4.5">
    <path d="m16.9 9.2-7.2 7.2a4.35 4.35 0 0 1-6.15-6.15l7.35-7.36a3 3 0 0 1 4.25 4.25L8 14.3a1.6 1.6 0 0 1-2.26-2.26l6.4-6.4" />
  </Mark>
);

export const PhotoIcon = () => (
  <Mark className="size-4.5">
    <rect x="2" y="3" width="16" height="14" rx="3" />
    <circle cx="6.8" cy="7.5" r="1.55" fill="currentColor" stroke="none" />
    <path d="m3 16 5-5 2.1 2.1 4.5-4.5 3.4 3.4v2a3 3 0 0 1-3 3H5a3 3 0 0 1-2-1Z" fill="currentColor" fillOpacity=".14" />
  </Mark>
);

export const SlashIcon = () => (
  <Mark className="size-4.5">
    <rect x="2.5" y="2.5" width="15" height="15" rx="4" fill="currentColor" fillOpacity=".08" />
    <path d="m12 6-4 8" strokeWidth="1.9" />
  </Mark>
);

export const ConnectorIcon = () => (
  <Mark className="size-4.5">
    <path d="M6.75 6V2m6.5 4V2M10 15v3M3.5 6h13" />
    <path d="M4.75 6v3.5a5.25 5.25 0 0 0 10.5 0V6Z" fill="currentColor" fillOpacity=".12" />
  </Mark>
);

export const PluginIcon = () => (
  <Mark className="size-4.5">
    <path d="M4.5 5H7V3.75a2.25 2.25 0 0 1 4.5 0V5H14a1 1 0 0 1 1 1v2.5h1.25a2.25 2.25 0 0 1 0 4.5H15v2.5a2 2 0 0 1-2 2h-2v-1.25a2.25 2.25 0 0 0-4.5 0v1.25h-2a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" fill="currentColor" fillOpacity=".09" />
  </Mark>
);

export const ToolsIcon = () => (
  <Mark className="size-4.5">
    <path d="M17.7 5.85A5.5 5.5 0 0 1 11 12.6l-4.8 4.8a2.55 2.55 0 0 1-3.6-3.6L7.4 9A5.5 5.5 0 0 1 14.15 2.3l-3.3 3.3.6 2.95 2.95.6Z" fill="currentColor" fillOpacity=".12" />
  </Mark>
);
