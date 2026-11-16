import * as React from "react";
import { Input } from "@/components/ui/input";
import { EyeToggleIcon } from "@/components/ui/animated-state-icons";
import { cn } from "@/lib/utils";

/**
 * A password box with an eye to show what's typed. The eye gets a slash
 * while the password shows. Pressing it keeps focus in the box, so a phone's
 * keyboard stays up.
 */
export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<React.ComponentProps<"input">, "type">>(
  ({ className, ...props }, ref) => {
    const [shown, setShown] = React.useState(false);
    return (
      <div className="relative">
        <Input
          ref={ref}
          type={shown ? "text" : "password"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={cn(className, "pr-11")}
          {...props}
        />
        <button
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-[color:var(--ch-muted)] transition-colors hover:text-[color:var(--ch-text)]"
        >
          <EyeToggleIcon active={shown} size={18} weight={3} />
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";
