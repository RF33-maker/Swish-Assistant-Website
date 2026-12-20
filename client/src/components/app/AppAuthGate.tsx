import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { CHECKBOX, INPUT, LABEL, LINK, SUBMIT } from "@/components/layout/AuthShell";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { queryClient } from "@/lib/queryClient";
import { SITE_ORIGIN } from "@/lib/nativeApp";
import { queueAppOnboarding } from "@/lib/appOnboarding";
import { PASSWORD_REQUIREMENTS, validatePassword } from "@shared/passwordPolicy";
import SwishMark from "@/assets/swish-mark-512.png";

/**
 * The app needs an account: anyone signed out gets this screen after the
 * opening, in place of the app. The opening's hoop flies into the logo at its
 * top (data-intro-target), so it reads as one move.
 *
 * Sign in, create an account (the website's own registration, with the same
 * consent boxes), or reset a password. A new account confirms its email
 * before it can sign in, as on the website. Signing in here queues the
 * first-run setup (lib/appOnboarding.ts), then the Home walkthrough.
 *
 * The pages its consent text links to, and the email links' landing pages,
 * stay reachable while signed out; the screen keeps what's typed while one
 * of them is open.
 */

const OPEN_PATHS = ["/privacy", "/terms", "/cookies", "/reset-password", "/auth/confirm"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Mode = "signin" | "register" | "forgot" | "sent" | "reset-sent";

export default function AppAuthGate() {
  const { user, isLoading } = useAuth();
  const [location] = useLocation();
  // A local look for a saved session (no network), so a signed-out phone
  // shows this screen straight away and a signed-in one never flashes it.
  const [stored, setStored] = useState<boolean | null>(null);
  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => setStored(!!data.session))
      .catch(() => setStored(false));
  }, []);

  const signedOut = !user && (isLoading ? stored === false : true);
  if (!signedOut) return null;
  return <GateScreen hidden={OPEN_PATHS.some((p) => location.startsWith(p))} />;
}

function GateScreen({ hidden }: { hidden: boolean }) {
  const [, setLocation] = useLocation();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [terms, setTerms] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [resend, setResend] = useState<"idle" | "busy" | "sent">("idle");

  const go = (next: Mode) => {
    setMode(next);
    setError(null);
    setUnconfirmed(false);
  };
  const address = email.trim();

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setUnconfirmed(false);
    if (!EMAIL.test(address)) return setError("Enter your email address.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    const { data, error: failed } = await supabase.auth.signInWithPassword({ email: address, password });
    setBusy(false);
    if (failed) {
      if (/not confirmed/i.test(failed.message)) return setUnconfirmed(true);
      return setError(/invalid login/i.test(failed.message) ? "That email and password don't match an account." : failed.message);
    }
    queueAppOnboarding(data.user);
    setLocation("/");
    queryClient.setQueryData(["user"], data.user);
    // Anything fetched while signed out (follows, the Feed) loads again as this account.
    void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "user" });
  };

  const register = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!EMAIL.test(address)) return setError("Enter a valid email address.");
    const weak = validatePassword(password);
    if (weak) return setError(weak);
    if (password !== confirm) return setError("The two passwords don't match.");
    if (!terms) return setError("Tick the box to accept the Terms of Service and Privacy Policy.");
    setBusy(true);
    try {
      // The website's registration: the server creates the account and
      // records the consents, then sends the confirmation email.
      const res = await fetch("/api/account/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, password, marketingConsent: marketing, termsAccepted: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? `Couldn't create the account (${res.status}).`);
      setPassword("");
      setConfirm("");
      setResend("idle");
      go("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the account. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const resendLink = async () => {
    if (resend !== "idle" || !EMAIL.test(address)) return;
    setResend("busy");
    try {
      const res = await fetch("/api/account/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      if (!res.ok) throw new Error();
      setResend("sent");
      window.setTimeout(() => setResend("idle"), 60_000);
    } catch {
      setResend("idle");
      setError("Couldn't send the link again. Try again in a moment.");
    }
  };

  const forgot = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!EMAIL.test(address)) return setError("Enter the email address you signed up with.");
    setBusy(true);
    // The link opens the website's reset page; the app's own origin isn't a web address.
    const { error: failed } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: `${SITE_ORIGIN}/reset-password` });
    setBusy(false);
    if (failed) return setError(failed.message);
    go("reset-sent");
  };

  const emailField = (
    <Field label="Email">
      <Input
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className={INPUT}
        data-testid="gate-email"
      />
    </Field>
  );

  const resendButton = (
    <button type="button" onClick={resendLink} disabled={resend !== "idle"} className={`${LINK} text-[14px] disabled:opacity-60`}>
      {resend === "sent" ? "Sent. Check your inbox" : resend === "busy" ? "Sending…" : "Send the link again"}
    </button>
  );

  return (
    <main
      aria-label="Sign in to Swish Assistant"
      className={`sa-pro fixed inset-0 z-[90] overflow-y-auto overscroll-contain bg-[color:var(--ch-bg)] ${hidden ? "hidden" : ""}`}
    >
      <div
        className="mx-auto flex min-h-full w-full max-w-[440px] flex-col px-6"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 36px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 28px)" }}
      >
        <div className="flex flex-col items-center text-center">
          <img data-intro-target src={SwishMark} alt="" width={72} height={72} draggable={false} className="h-[72px] w-[72px] select-none" />
          <div className="mt-2 text-[22px] font-semibold tracking-[0.01em] text-[color:var(--ch-text)]">Swish Assistant</div>
        </div>

        {(mode === "signin" || mode === "register") && (
          <div className="ch-seg mt-8 flex w-full" role="tablist" aria-label="Sign in or create an account">
            {(["signin", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-active={mode === m}
                onClick={() => go(m)}
                className="h-10 flex-1 text-[14px]"
              >
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
        )}

        <div className="mt-7 flex-1">
          {mode === "signin" && (
            <form onSubmit={signIn} noValidate className="space-y-4">
              {emailField}
              <Field label="Password">
                <PasswordInput
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  className={INPUT}
                  data-testid="gate-password"
                />
              </Field>
              <div className="flex justify-end">
                <button type="button" onClick={() => go("forgot")} className={`${LINK} text-[14px]`}>
                  Forgot password?
                </button>
              </div>
              {unconfirmed && (
                <div className="text-[14px] leading-relaxed text-[color:var(--ch-text-2)]">
                  Confirm your email first: open the link we sent to <span className="font-semibold text-[color:var(--ch-text)]">{address}</span>, then sign in.{" "}
                  {resendButton}
                </div>
              )}
              <Problem text={error} />
              <button type="submit" disabled={busy} className={SUBMIT} data-testid="gate-sign-in">
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          )}

          {mode === "register" && (
            <form onSubmit={register} noValidate className="space-y-4">
              {emailField}
              <Field label="Password">
                <PasswordInput
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={INPUT}
                  data-testid="gate-new-password"
                />
                <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                  {PASSWORD_REQUIREMENTS.map((req) => {
                    const met = req.test(password);
                    return (
                      <li key={req.label} className={`flex items-center gap-1.5 ${met ? "text-emerald-600 dark:text-emerald-400" : "text-[color:var(--ch-muted)]"}`}>
                        <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${met ? "bg-current" : "bg-[color:var(--ch-border-strong)]"}`} />
                        {req.label}
                      </li>
                    );
                  })}
                </ul>
              </Field>
              <Field label="Confirm password">
                <PasswordInput
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="The same password again"
                  className={INPUT}
                  data-testid="gate-confirm-password"
                />
              </Field>
              <label className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[color:var(--ch-text-2)]">
                <Checkbox checked={terms} onCheckedChange={(v) => setTerms(v === true)} className={`mt-0.5 ${CHECKBOX}`} data-testid="gate-terms" />
                <span>
                  I have read and agree to the{" "}
                  <Link href="/terms" className={LINK}>Terms of Service</Link> and{" "}
                  <Link href="/privacy" className={LINK}>Privacy Policy</Link>.
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[color:var(--ch-muted)]">
                <Checkbox checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} className={`mt-0.5 ${CHECKBOX}`} />
                <span>
                  I'd like to receive occasional product news and tips by email. You can change this at any time under More, then Account.
                  (Optional)
                </span>
              </label>
              <Problem text={error} />
              <button type="submit" disabled={busy} className={SUBMIT} data-testid="gate-register">
                {busy ? "Creating account…" : "Create account"}
              </button>
              <p className="text-center text-[13px] text-[color:var(--ch-muted)]">
                We'll email you a link to confirm your address before you sign in.
              </p>
            </form>
          )}

          {mode === "forgot" && (
            <form onSubmit={forgot} noValidate className="space-y-4">
              <Heading title="Reset your password" text="Enter the email you signed up with and we'll send you a link to set a new password." />
              {emailField}
              <Problem text={error} />
              <button type="submit" disabled={busy} className={SUBMIT}>
                {busy ? "Sending…" : "Send reset link"}
              </button>
              <BackButton onClick={() => go("signin")} />
            </form>
          )}

          {mode === "sent" && (
            <div className="space-y-5">
              <Heading
                title="Check your inbox"
                text={
                  <>
                    We've sent a link to <span className="font-semibold text-[color:var(--ch-text)]">{address}</span>. Open it to confirm your
                    account, then come back here and sign in.
                  </>
                }
              />
              <button type="button" onClick={() => go("signin")} className={SUBMIT}>
                Sign in
              </button>
              <div className="flex flex-col items-center gap-3 text-center">
                <span className="text-[13px] text-[color:var(--ch-muted)]">Nothing there? Check your spam folder.</span>
                {resendButton}
                <Problem text={error} />
              </div>
            </div>
          )}

          {mode === "reset-sent" && (
            <div className="space-y-5">
              <Heading
                title="Check your inbox"
                text="If that address has an account, we've sent a link to set a new password. Once it's set, sign in here with it."
              />
              <button type="button" onClick={() => go("signin")} className={SUBMIT}>
                Back to sign in
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={`mb-1.5 block text-[color:var(--ch-text)] ${LABEL}`}>{label}</span>
      {children}
    </label>
  );
}

function Heading({ title, text }: { title: string; text: ReactNode }) {
  return (
    <div>
      <h1 className="text-[22px] font-bold tracking-tight text-[color:var(--ch-text)]">{title}</h1>
      <p className="mt-1.5 text-[15px] leading-relaxed text-[color:var(--ch-text-2)]">{text}</p>
    </div>
  );
}

function Problem({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-[14px] leading-snug text-red-600 dark:text-red-400">
      {text}
    </p>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="text-center">
      <button type="button" onClick={onClick} className={`${LINK} text-[14px]`}>
        Back to sign in
      </button>
    </div>
  );
}
