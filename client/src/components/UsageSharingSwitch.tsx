import { useConsentChoice } from "@/hooks/use-analytics-consent";
import { isNativeApp } from "@/lib/nativeApp";
import { storeChoice, usageConfigured } from "@/lib/usageConsent";
import { Switch } from "@/components/ui/switch";

/**
 * Turns analytics on or off on this device after the first answer. On the
 * Cookie Policy (reachable signed out) and the account page. In the app there
 * is nothing to switch until usage analytics is in the build.
 */
export function UsageSharingSwitch() {
  const choice = useConsentChoice();
  if (isNativeApp && !usageConfigured) return null;
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 border-y border-[color:var(--ch-border)] py-4">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold text-[color:var(--ch-text)]">Share how I use Swish</span>
        <span className="mt-0.5 block text-sm leading-snug text-[color:var(--ch-text-2)]">
          Lets us count the pages and features you use on this device, and get crash reports from the iPhone app, to improve Swish.
        </span>
      </span>
      <Switch
        checked={choice === "all"}
        onCheckedChange={(on) => storeChoice(on ? "all" : "essential")}
        className="[&>span]:bg-white data-[state=checked]:bg-[color:var(--ch-accent)] data-[state=unchecked]:bg-[color:var(--ch-border-strong)]"
        data-testid="usage-sharing-switch"
      />
    </label>
  );
}
