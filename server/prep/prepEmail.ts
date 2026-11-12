import { createHmac, timingSafeEqual } from "node:crypto";
import { clubDisplayName } from "@shared/teamIdentity";
import type { PrepNote, PrepPlayer, PrepReport } from "./prepRules";

/**
 * Swish+ Pro for players: the Wednesday email. The opponent's top five for the
 * player's next game, each with their numbers, strengths and weaknesses, and a
 * link to the full report on /prep.
 *
 * Pure (content and the unsubscribe token), so it can be tested on its own.
 * The layout is tables with inline styles, like the claim email: the only HTML
 * that renders the same in Gmail, Outlook and Apple Mail. Every value put into
 * it is escaped.
 */

/** The send goes out on Wednesday for the team's next game in the coming week. */
export const SEND_WINDOW_DAYS = 7;

export interface PrepEmailInput {
  playerName: string;
  teamName: string | null;
  fixture: { opponent: string; home: boolean; matchtime: string; competition: string | null };
  report: PrepReport;
  prepUrl: string;
  unsubscribeUrl: string;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** matchtime is UK wall-clock stored as +00, so it is read in UTC. */
export function weekdayOf(matchtime: string): string {
  return new Date(matchtime).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}

/** "Sat 14 Nov, 7:30pm". */
export function whenOf(matchtime: string): string {
  const d = new Date(matchtime);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" }).replace(" ", "").toLowerCase();
  return `${day}, ${time}`;
}

const statLine = (p: PrepPlayer) =>
  `${p.ppg.toFixed(1)} pts · ${p.rebPg.toFixed(1)} reb · ${p.astPg.toFixed(1)} ast${p.mpg != null ? ` · ${p.mpg.toFixed(1)} min` : ""} · ${p.starts} of ${p.gp} starts`;

/** "Gloucester City Kings'" / "Bristol Flyers'" / "Manchester Magic's". */
export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

const noteText = (n: PrepNote) => `${n.label}: ${n.value}${n.compare ? ` (${n.compare})` : ""}`;

export function prepEmailContent(input: PrepEmailInput) {
  const { report, fixture } = input;
  const h = escapeHtml;
  const opponent = clubDisplayName(fixture.opponent);
  const day = weekdayOf(fixture.matchtime);
  const first = input.playerName.trim().split(/\s+/)[0] || "there";
  const subject = `Your prep for ${day}: ${opponent}`;
  const preheader = `${possessive(opponent)} top five, with the numbers on what they do well and where they don't.`;
  const gameLine = `${fixture.home ? "Home" : "Away"} · ${whenOf(fixture.matchtime)}${fixture.competition ? ` · ${fixture.competition}` : ""}`;
  const sample = `From ${report.gamesAnalysed} game${report.gamesAnalysed === 1 ? "" : "s"}${report.dataThrough ? ` through ${new Date(report.dataThrough).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : ""}.`;

  const text = [
    `Hi ${first},`,
    `${opponent} on ${day}. ${gameLine}. They're ${report.record}.`,
    `Their top five:`,
    report.players
      .map((p) => [
        `${p.name}${p.shirt ? ` #${p.shirt}` : ""}: ${statLine(p)}`,
        ...p.strengths.map((n) => `  + ${noteText(n)}`),
        ...p.weaknesses.map((n) => `  - ${noteText(n)}`),
      ].join("\n"))
      .join("\n\n"),
    `The full report (how they play, their shot profile, starting five): ${input.prepUrl}`,
    [sample, report.comparedWith].filter(Boolean).join(" "),
    `You're getting this because you have Swish+ Pro. Stop these emails: ${input.unsubscribeUrl}`,
  ].join("\n\n");

  const font = `-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
  const muted = "#71717a";
  const ink = "#18181b";
  const noteRows = (notes: PrepNote[], heading: string, color: string) =>
    notes.length
      ? `<tr><td style="padding:10px 0 2px;font-family:${font};font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${color}">${h(heading)}</td></tr>` +
        notes
          .map((n) =>
            `<tr><td style="padding:3px 0;font-family:${font};font-size:14px;line-height:20px;color:${ink}">` +
            `<strong>${h(n.label)}</strong> &middot; ${h(n.value)}` +
            (n.compare ? `<br><span style="font-size:12.5px;color:${muted}">${h(n.compare)}</span>` : "") +
            `</td></tr>`)
          .join("")
      : "";
  const playerBlock = (p: PrepPlayer, i: number) =>
    `<tr><td style="padding:18px 0;border-top:1px solid ${i === 0 ? "#d4d4d8" : "#e4e4e7"}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
    `<tr><td style="font-family:${font};font-size:17px;font-weight:700;line-height:22px;color:${ink}">${h(p.name)}${p.shirt ? ` <span style="font-weight:400;color:${muted}">#${h(p.shirt)}</span>` : ""}</td></tr>` +
    `<tr><td style="padding-top:2px;font-family:${font};font-size:14px;line-height:20px;color:${ink}">${h(statLine(p))}</td></tr>` +
    noteRows(p.strengths, "Strengths", "#15803d") +
    noteRows(p.weaknesses, "Weaknesses", "#b91c1c") +
    (!p.strengths.length && !p.weaknesses.length ? `<tr><td style="padding-top:6px;font-family:${font};font-size:13px;color:${muted}">Nothing stands far from the league's regulars yet.</td></tr>` : "") +
    `</table></td></tr>`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${h(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${h(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px" bgcolor="#ffffff">
<tr><td style="padding:28px 24px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="font-family:${font};font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#f97316">Your prep for ${h(day)}</td></tr>
<tr><td style="padding-top:8px;font-family:${font};font-size:28px;font-weight:800;line-height:32px;color:${ink}">${h(opponent)}</td></tr>
<tr><td style="padding-top:6px;font-family:${font};font-size:14px;line-height:20px;color:${muted}">${h(gameLine)} &middot; They're ${h(report.record)}</td></tr>
<tr><td style="padding:20px 0 4px;font-family:${font};font-size:15px;line-height:22px;color:${ink}">Hi ${h(first)}, here are ${h(possessive(opponent))} top five scorers on their current roster, with what the numbers say they do well and where they don't.</td></tr>
${report.players.map(playerBlock).join("\n")}
<tr><td align="center" style="padding:22px 0 8px;border-top:1px solid #e4e4e7">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#f97316" style="border-radius:8px"><a href="${h(input.prepUrl)}" target="_blank" style="display:inline-block;padding:13px 24px;font-family:${font};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px">Open the full report</a></td>
</tr></table>
</td></tr>
<tr><td style="padding:8px 0 4px;font-family:${font};font-size:12.5px;line-height:18px;color:${muted}">${h([sample, report.comparedWith].filter(Boolean).join(" "))}</td></tr>
</table>
</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid #e4e4e7;font-family:${font};font-size:12px;line-height:18px;color:${muted}">
You're getting this because you have Swish+ Pro${input.teamName ? ` and play for ${h(clubDisplayName(input.teamName))}` : ""}. It comes on Wednesdays before your next game. <a href="${h(input.unsubscribeUrl)}" style="color:${muted};text-decoration:underline">Stop these emails</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// One-click unsubscribe: the link carries the user id and an HMAC of it, so it
// works without signing in and can't be forged for someone else.

const tokenKey = () => process.env.PREP_EMAIL_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export function unsubscribeToken(userId: string, key: string = tokenKey()): string {
  return createHmac("sha256", key).update(`prep-email:${userId}`).digest("base64url").slice(0, 32);
}

export function unsubscribeTokenValid(userId: string, token: string, key: string = tokenKey()): boolean {
  if (!key || !userId || !token) return false;
  const want = Buffer.from(unsubscribeToken(userId, key));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}
