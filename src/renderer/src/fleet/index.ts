// Fleet View's package (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G1; the composite's
// V5): what Fleet View draws itself, mounted by a host inside `FleetProvider`. Fleet Web mounts it from the hub's copy
// (apps/fleet-web/src/places/fleet/), the MAWS app (FV6) from its own reads.
export { FleetProvider, useFleet } from './context';
export { ChannelList, ChannelPage, UnchanneledPage, BehindLines } from './channels';
export { Picker } from './Picker';
export { Inbox, ConversationView } from './Inbox';
export { FLEET } from './copy';
export { useReadings } from './parts';
export type { CameFrom, Draft, FleetData, FleetHost, FleetPart, FleetPress, Lead, Waiting } from './host';
