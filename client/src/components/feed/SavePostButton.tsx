import { useState, type RefObject } from "react";
import { DownloadDoneIcon, useFlash } from "@/components/ui/animated-state-icons";
import { toast } from "@/hooks/use-toast";
import { saveImage } from "@/lib/nativeApp";

/**
 * Saves a Feed post as a picture, with the Swish mark and site name on it,
 * ready to share: into Photos in the app, a download or share sheet on the web.
 */
export function SavePostButton({ target, headline }: { target: RefObject<HTMLElement>; headline: string }) {
  const [busy, setBusy] = useState(false);
  const [saved, flashSaved] = useFlash();

  const save = async () => {
    if (busy || !target.current) return;
    setBusy(true);
    try {
      // The capture code is heavy and most people never tap this, so it loads on the first tap.
      const { postImage, postImageName } = await import("@/lib/feedShare");
      const blob = await postImage(target.current);
      const result = await saveImage(blob, postImageName(headline));
      if (result !== "cancelled") flashSaved();
    } catch (err) {
      console.error("[feed] saving a post as a picture failed", err);
      toast({ title: "That post didn't save", description: "Try again in a moment." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={save}
      disabled={busy}
      aria-label="Save as a picture"
      title="Save as a picture"
      className={`ml-auto inline-flex items-center py-1 pl-2 text-[color:var(--ch-muted)] ${busy ? "animate-pulse" : ""}`}
    >
      <DownloadDoneIcon active={saved} size={18} weight={3.4} />
    </button>
  );
}
