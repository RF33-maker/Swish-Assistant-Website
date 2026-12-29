/**
 * Passes the usage answer, and who is signed in, to the iPhone app's own side,
 * which reports crashes and counts Live Activities, the widget and saved
 * photos (UsageReporting in ios/App/App/AppDelegate.swift). A yes waits until
 * it's known who is signed in; a no goes straight away.
 */
export function createNativeUsage(send: (answer: { allowed: boolean; person?: string }) => void) {
  let allowed: boolean | undefined;
  let person: string | null | undefined;
  let last = "";

  const sync = () => {
    if (allowed === undefined || (allowed && person === undefined)) return;
    const answer = allowed ? { allowed, ...(person ? { person } : {}) } : { allowed };
    const key = JSON.stringify(answer);
    if (key === last) return;
    last = key;
    send(answer);
  };

  return {
    setAllowed(next: boolean) {
      allowed = next;
      sync();
    },
    setPerson(id: string | null) {
      person = id;
      sync();
    },
  };
}
