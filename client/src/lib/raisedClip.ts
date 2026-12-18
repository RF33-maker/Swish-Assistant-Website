/**
 * The window Home's search cards rise through: a box on the body whose bottom
 * edge runs through the middle of the docked search bar, clipping anything
 * below it. A card sits at its foot, so sliding in and out (and dragging it
 * down) it comes out of and goes back into the bar, never the screen's edge.
 * Styles: .home-raised-clip in index.css.
 */
let clip: HTMLDivElement | null = null;

export function raisedClip(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  if (!clip || !clip.isConnected) {
    clip = document.createElement("div");
    clip.className = "home-raised-clip";
    document.body.appendChild(clip);
  }
  return clip;
}
