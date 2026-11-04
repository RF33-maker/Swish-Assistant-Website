import { Link } from "wouter";
import { Check, Plus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useIsFollowing, useToggleFollow, type NewFollow } from "@/lib/follows";

const buttonClass = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors ${
    on
      ? "border border-[color:var(--ch-border)] text-[color:var(--ch-text)]"
      : "bg-orange-500 text-white hover:bg-orange-600"
  }`;

/** Follow / Following for a player or team page. Signed out, it leads to registration. */
export default function FollowButton({ follow }: { follow: NewFollow }) {
  const { user } = useAuth();
  const following = useIsFollowing(follow.kind, follow.key);
  const toggle = useToggleFollow();

  if (!user) {
    return (
      <Link href="/auth?tab=register" className={buttonClass(false)}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Follow
      </Link>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={following}
      className={buttonClass(following)}
      onClick={() =>
        toggle.mutate(
          { follow, following },
          { onError: () => toast({ title: "Couldn't update who you follow", description: "Check your connection and try again." }) },
        )
      }
    >
      {following ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
      {following ? "Following" : "Follow"}
    </button>
  );
}
