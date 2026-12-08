/**
 * Shows the alerts the sender would find in some games, without sending or
 * writing anything. Reads the database with the service key.
 *
 *   npx tsx --env-file=.env scripts/push-alerts-preview.ts <game_key> [<game_key> ...]
 *   npx tsx --env-file=.env scripts/push-alerts-preview.ts --now      (games the sender would look at right now)
 */
import { gameMoments } from "../server/pushAlerts";
import { alertPath } from "../shared/notificationAlerts";

async function main() {
  const args = process.argv.slice(2);
  const now = args.includes("--now");
  const keys = args.filter((a) => !a.startsWith("--"));
  const games = await gameMoments(now ? {} : { gameKeys: keys, ignoreFreshness: true });
  if (!games.length) console.log("No games.");
  for (const g of games) {
    console.log(`\n${g.game.home.name} v ${g.game.away.name}  [${g.game.gameKey}, ${g.game.status}, ${g.competitionSlug ?? "?"}, ${g.leagueKey ?? "?"}]`);
    for (const a of g.alerts) {
      console.log(`  ${a.alertKey.padEnd(16)} ${a.title} | ${a.body}`);
      console.log(`  ${"".padEnd(16)} ${alertPath(a.alertKey, g.game.gameKey, { competitionSlug: g.competitionSlug, playerId: a.playerId })}${a.happenedAt ? `  @ ${a.happenedAt}` : ""}`);
    }
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
