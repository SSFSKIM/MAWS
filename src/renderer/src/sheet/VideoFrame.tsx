// A recording's place on a card (the question sheet's C9, Track V; the owner's ruling on the placed video's look,
// "Compact, own size"): B7's file part draws a placed recording as wide as its box, its tile and its player 16:9, as a
// task's body wants it. On a card the box is this frame instead. Before the press the frame is 320 px wide at most and
// never wider than the card, so the tile is compact, and inline, so the sentence it stands in keeps its flow. Once the
// player stands in it, the frame takes the player's width and the player its own size: the recording's natural width,
// shrunk to the card's where it is wider, never scaled up, its aspect kept. The part itself is unchanged.
import type { ReactNode } from 'react';

const FRAME = 'inline-block w-[320px] max-w-full align-middle has-[video]:w-auto [&_video]:aspect-auto [&_video]:h-auto [&_video]:w-auto [&_video]:max-w-full';

export function VideoFrame({ children }: { children: ReactNode }) {
  return (
    <span data-sheet-video="" className={FRAME}>
      {children}
    </span>
  );
}
