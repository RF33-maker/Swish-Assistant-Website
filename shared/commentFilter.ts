/**
 * The first, instant check on a Feed comment, before the AI check: banned
 * words (from the database, so admins can add to them), links, and personal
 * contact details. Pure, so it can be tested without a server.
 *
 * Words are matched after undoing the usual disguises: capitals, accents,
 * l33t (sh1t), spacing or dots between letters (s h i t, s.h.i.t) and
 * stretched letters (shiiiit). Terms match whole words (with an -s, -ed,
 * -ing or -er ending), never inside other words, so "closer" and place names
 * that happen to contain a term aren't caught; compounds go in as terms of
 * their own, and the AI check sees what the list doesn't.
 */

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s", "!": "i", "|": "i", "€": "e", "£": "l" };

/** Lower-case, accents off, l33t undone, spaced-out letters joined, stretched letters cut to one. */
export function normaliseForFilter(text: string): string {
  let s = text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  // Look-alikes count only beside a letter (sh1t, a$$), and ! or | only before
  // one (sh!t), so "shit!" stays "shit" and a score stays a score.
  s = s.replace(/[!|](?=[a-z])|[0134578@$€£](?=[a-z0134578@$€£]*[a-z])|(?<=[a-z][0134578@$€£]*)[0134578@$€£]/g, (c) => LEET[c] ?? c);
  // "s h i t", "s.h.i.t", "s-h-i-t": single letters split by one separator become one word.
  s = s.replace(/\b(?:[a-z][\s.\-_*]){2,}[a-z]\b/g, (m) => m.replace(/[\s.\-_*]/g, ""));
  s = s.replace(/[^a-z\s]/g, " ");
  s = s.replace(/([a-z])\1+/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

const singleLetters = (s: string) => s.replace(/([a-z])\1+/g, "$1");

export type FilterResult = { ok: true } | { ok: false; reason: string; category: "banned_words" | "link" | "contact_details" };

const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|co\.uk|uk|net|org|io|me|ly|gg|tv|xyz|app|link|info|biz|shop)\b)/i;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
// Eleven or more digits with at most spaces, dots or brackets between: a phone
// number. Dashes don't join, so a run of scores (102-94 86-83) isn't one.
const PHONE = /(?:\+?\d[\s.()]?){10,}\d/;

export function filterComment(text: string, bannedTerms: string[]): FilterResult {
  if (LINK.test(text)) return { ok: false, reason: "Links aren't allowed in comments.", category: "link" };
  if (EMAIL.test(text) || PHONE.test(text)) return { ok: false, reason: "Please don't share email addresses or phone numbers.", category: "contact_details" };

  const norm = normaliseForFilter(text);
  const padded = ` ${norm} `;
  for (const raw of bannedTerms) {
    const term = singleLetters(normaliseForFilter(raw));
    if (term.length < 2) continue;
    const hit = ["", "s", "es", "ed", "ing", "er", "ers", "y"].some((end) => padded.includes(` ${term}${end} `));
    if (hit) return { ok: false, reason: "That comment uses language that isn't allowed here.", category: "banned_words" };
  }
  return { ok: true };
}

/** Post kinds about one player, which get the stricter check (some players in senior leagues are under 18). */
export function isPlayerPost(postKey: string): boolean {
  return /^(perf|hot|onoff):/.test(postKey);
}
