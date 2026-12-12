import { useEffect, useRef, useState } from "react";
import SwishMark from "@/assets/swish-mark-512.png";
import type { HoopLive, HoopLook } from "./hoopScene";

/**
 * The hoops, drawn in 3D. three.js is only fetched when this first shows, so
 * no other page carries it. Where 3D can't run, the flat logo stands in.
 */
export default function HoopStage({
  looks,
  active,
  celebrate,
  onPick,
  flatFilter,
}: {
  looks: HoopLook[];
  active: number;
  celebrate: number;
  onPick: (index: number) => void;
  /** CSS filter for the flat stand-in, e.g. greyscale on Free. */
  flatFilter?: string;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const live = useRef<HoopLive>({ active, celebrate, pick: onPick, step: () => {} });
  live.current.active = active;
  live.current.celebrate = celebrate;
  live.current.pick = onPick;
  live.current.step = (dir) => onPick((active + dir + looks.length) % looks.length);

  const key = JSON.stringify(looks);
  useEffect(() => {
    let dead = false;
    let cleanup: (() => void) | undefined;
    import("./hoopScene")
      .then(({ createHoopScene }) => {
        if (dead || !mount.current) return;
        cleanup = createHoopScene(mount.current, JSON.parse(key) as HoopLook[], live.current);
        setState("ready");
      })
      .catch((err) => {
        console.error("[HoopStage] 3D unavailable", err);
        if (!dead) setState("failed");
      });
    return () => {
      dead = true;
      cleanup?.();
    };
  }, [key]);

  return (
    <>
      <div
        ref={mount}
        aria-hidden="true"
        className={`absolute inset-0 transition-opacity duration-500 ${state === "ready" ? "opacity-100" : "opacity-0"}`}
      />
      {state === "failed" && (
        <img
          src={SwishMark}
          alt=""
          className="absolute left-1/2 top-1/2 h-[74%] -translate-x-1/2 -translate-y-1/2 transition-[filter] duration-500"
          style={{ filter: flatFilter }}
        />
      )}
    </>
  );
}
