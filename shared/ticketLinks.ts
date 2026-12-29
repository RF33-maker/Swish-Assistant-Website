/**
 * A pasted ticket page as the https link we store, or null when it isn't one.
 * "clubname.com/tickets" is taken as https; http is upgraded, since the app
 * won't open plain http and the database only takes https.
 */
export function cleanTicketUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password || !/^[^.]+(\.[^.]+)+$/.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
