/**
 * Action-shot cut-outs prepared by hand for the MVP Power Rankings (Christmas 2026), so those
 * ten players start the card in the pictures it was designed with. Everyone else starts from
 * whatever is on file for them. `base` is the part of the file that stands on the step: the
 * picture carries on below it, so it can be moved up without showing a cut edge.
 */
import { playerNameKey } from "@/lib/playerPhotos";
import nap from "@/assets/mvp/nap.webp";
import house from "@/assets/mvp/house.webp";
import hernandez from "@/assets/mvp/hernandez.webp";
import powell from "@/assets/mvp/powell.webp";
import donaldson from "@/assets/mvp/donaldson.webp";
import ostrowsky from "@/assets/mvp/ostrowsky.webp";
import walker from "@/assets/mvp/walker.webp";
import blain from "@/assets/mvp/blain.webp";
import baumgardner from "@/assets/mvp/baumgardner.webp";
import hopkins from "@/assets/mvp/hopkins.webp";

export type StarterPhoto = {
  team: string;
  url: string;
  base: { x: number; y: number; w: number; h: number };
  /** Resting nudge sideways, as a fraction of the player's height. */
  nudge?: number;
};

const STARTERS: Record<string, StarterPhoto> = {
  "jaxon nap": { team: "Reading Rockets", url: nap, base: { x: 0, y: 0, w: 728, h: 897 }, nudge: -0.067 },
  "luke house": { team: "Newcastle Knights", url: house, base: { x: 0, y: 0, w: 1107, h: 898 }, nudge: -0.059 },
  "manuel hernandez": { team: "Worthing Thunder", url: hernandez, base: { x: 21, y: 0, w: 1187, h: 898 } },
  "zack powell": { team: "Birmingham Rockets", url: powell, base: { x: 0, y: 0, w: 645, h: 899 } },
  "eric donaldson": { team: "Birmingham Rockets", url: donaldson, base: { x: 0, y: 0, w: 841, h: 1115 } },
  "joe ostrowsky": { team: "Worthing Thunder", url: ostrowsky, base: { x: 0, y: 0, w: 568, h: 714 } },
  "mo walker": { team: "Reading Rockets", url: walker, base: { x: 0, y: 0, w: 642, h: 828 } },
  "ronald blain": { team: "Birmingham Rockets", url: blain, base: { x: 0, y: 0, w: 618, h: 882 } },
  "tre baumgardner iii": { team: "Essex Rebels", url: baumgardner, base: { x: 0, y: 0, w: 854, h: 898 } },
  "justin hopkins": { team: "Worthing Thunder", url: hopkins, base: { x: 0, y: 0, w: 610, h: 771 } },
};

export function starterPhoto(name: string, team: string): StarterPhoto | null {
  const s = STARTERS[playerNameKey(name)];
  return s && s.team === team ? s : null;
}
