/**
 * Who would get this week's Pick'em reminder and what it says, without sending
 * or writing anything. Reads the database with the service key.
 *
 *   npx tsx --env-file=.env scripts/pickem-reminder-preview.ts                 (everyone who qualifies)
 *   npx tsx --env-file=.env scripts/pickem-reminder-preview.ts --admins        (as PICKEM_REMINDER=admins)
 *   npx tsx --env-file=.env scripts/pickem-reminder-preview.ts --at 2026-12-14T09:00:00Z
 *   ... --switch-on   as if migration 20261214_pickem_reminder_switch were applied
 *                     (settings saved before the switch existed count it as on)
 */
import { runPickemReminder } from "../server/pushAlerts";

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--at");
  const now = at >= 0 ? new Date(args[at + 1]) : new Date();
  const out = await runPickemReminder({ dryRun: true, force: true, audience: args.includes("--admins") ? "admins" : "everyone", assumeSwitchOn: args.includes("--switch-on"), now });
  console.log(`Week of ${out.week} (${out.audience}): ${out.games} games, ${out.openGames} still open, ${out.people} people follow a league with one.`);
  if (out.skipped) console.log(out.skipped);
  if (!out.planned.length) console.log("Nobody would get a reminder.");
  for (const p of out.planned) {
    console.log(`\n${p.userId}  (${p.phones} phone${p.phones === 1 ? "" : "s"})`);
    console.log(`  ${p.title}`);
    for (const line of p.body.split("\n")) console.log(`  ${line}`);
    console.log(`  -> ${p.url}${p.imageUrl ? `  [${p.imageUrl}]` : ""}`);
    console.log(`  ${p.leagues.join("; ")}`);
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
