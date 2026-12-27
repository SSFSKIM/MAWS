// Fleet View's package (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G1; the composite's
// V5): the Channels views, drawn by a host inside `FleetProvider`. No surface mounts them now: Fleet Web took them down
// with docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 6.
export { FleetProvider, useFleet } from './context';
export { ChannelList, ChannelPage, UnchanneledPage, BehindLines } from './channels';
export { Picker } from './Picker';
export { FLEET } from './copy';
export { useReadings } from './parts';
export type { CameFrom, FleetData, FleetHost, FleetPart, FleetPress, Lead, Waiting } from './host';
