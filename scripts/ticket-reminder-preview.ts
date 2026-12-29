/**
 * Who would get a ticket reminder and what it says, without sending or writing
 * anything. Reads the database with the service key.
 *
 *   npx tsx --env-file=.env scripts/ticket-reminder-preview.ts                  (as if it were 6pm today)
 *   npx tsx --env-file=.env scripts/ticket-reminder-preview.ts --at 2027-01-05T18:00:00Z
 *   ... --switch-on   as if everyone with a phone had ticket reminders on
 */
import { runTicketReminders } from "../server/ticketReminders";

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--at");
  const out = await runTicketReminders({
    dryRun: true,
    force: true,
    assumeSwitchOn: args.includes("--switch-on"),
    now: at >= 0 ? new Date(args[at + 1]) : undefined,
  });
  console.log(`${out.today}: ${out.games.length} home games with a ticket page, ${out.finals.length} finals.`);
  for (const g of out.games) console.log(`  ${g.date} ${g.time ?? "time not set"}  ${g.home} (${g.homeSlug}) vs ${g.away}  ${g.ticketUrl}`);
  for (const f of out.finals) console.log(`  ${f.date} ${f.time ?? "time not set"}  ${f.name} (${f.leagueKey})  ${f.ticketUrl}`);
  if (out.skipped) console.log(out.skipped);
  if (!out.planned.length) console.log("Nobody would get a reminder.");
  for (const p of out.planned) {
    console.log(`\n${p.userId}  (${p.phones} phone${p.phones === 1 ? "" : "s"})`);
    for (const line of [p.title, ...p.body.split("\n")]) console.log(`  ${line}`);
    console.log(`  -> ${p.ticketUrl}  (behind it: ${p.path})${p.imageUrl ? `  [${p.imageUrl}]` : ""}`);
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
