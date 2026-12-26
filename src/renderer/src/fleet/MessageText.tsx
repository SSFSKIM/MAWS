// A message as Fleet View draws it (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G7;
// the composite's V6; R35, "As written, asks marked"): `PlainMessage`, with diagrams where the host says so (H7's S19).
import { PlainMessage } from '../transcript/view/markdown/PlainMessage';
import { useFleet } from './context';

export function MessageText({ text }: { text: string }) {
  const { host } = useFleet();
  return <PlainMessage text={text} diagrams={host.markdown?.diagrams ?? true} />;
}
