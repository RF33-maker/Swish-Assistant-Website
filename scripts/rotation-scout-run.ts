/**
 * Rotation scout for one player against one opponent, against the live database (read only).
 *
 *   DOTENV_CONFIG_PATH=../../../.env node --import dotenv/config node_modules/.bin/tsx scripts/rotation-scout-run.ts \
 *     <player id> <opponent team id> <competition id[,id]> [n] [out.json]
 *
 * Prints the stint cards as text and, with a path, writes the full result as JSON.
 */
import { writeFileSync } from "node:fs";
import { buildRotationScout } from "../server/rotationScoutService";
import { gameClockLabel, ZONES } from "../server/rotationScout";

const [playerId, opponentTeamId, leagues, nArg, out] = process.argv.slice(2);
if (!playerId || !opponentTeamId || !leagues) {
  console.error("usage: rotation-scout-run.ts <player id> <opponent team id> <competition id[,id]> [n] [out.json]");
  process.exit(1);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const t0 = Date.now();
const r = await buildRotationScout({ playerId, opponentTeamId, leagueIds: leagues.split(","), n: Number(nArg) || 15 });

console.log(`\n${r.player.name} (${r.player.teamName}, ${r.player.position ?? "position unknown"}${r.player.positionSource === "likely" ? ", likely" : ""}) v ${r.opponent.name}`);
console.log(`Games: yours ${r.games.mine} (played ${r.games.myPlayed}), theirs ${r.games.theirs}. Built in ${((Date.now() - t0) / 1000).toFixed(1)}s.\n`);

if (r.me) {
  const row = r.me.slotsWhenPlaying.map((v) => (v >= 0.8 ? "█" : v >= 0.5 ? "▓" : v >= 0.2 ? "░" : "·")).join("");
  console.log(`Your minutes (when you play), Q1..Q4, one character a minute:\n  ${row.slice(0, 10)} ${row.slice(10, 20)} ${row.slice(20, 30)} ${row.slice(30)}\n`);
  for (const p of r.opponents.slice(0, 10)) {
    const s = p.slots.map((v) => (v >= 0.8 ? "█" : v >= 0.5 ? "▓" : v >= 0.2 ? "░" : "·")).join("");
    console.log(`  ${s.slice(0, 10)} ${s.slice(10, 20)} ${s.slice(20, 30)} ${s.slice(30)}  ${p.name} (${p.mpg} mpg, ${p.gamesPlayed}/${p.gamesLooked} g)`);
  }
}

for (const c of r.windows) {
  console.log(`\n=== ${c.window.label}  (you're on ${pct(c.window.share)} of this window when you play) ===`);
  console.log(c.headline);
  const all = [...(c.likely ? [c.likely] : []), ...c.units];
  all.forEach((u, i) => {
    console.log(`\n ${i === 0 && c.likely ? "LIKELY" : `alt ${i}`}. ${u.members.map((m) => m.name).join(", ")}`);
    console.log(`    all five together ${u.games}/${c.gamesLooked} games, four or more of them ${u.nearGames}/${c.gamesLooked}`);
    const d = u.notesFrom === "near" && u.nearDefense ? u.nearDefense : u.defense;
    console.log(`    Defence (${u.notesFrom === "near" ? "this five + units sharing four" : "this exact five"}): ${u.sampleNote}`);
    console.log(`    DRtg ${d.drtg} | opp eFG ${d.oppEfg}% | opp OREB ${d.oppOrebPct}% | TOV forced ${d.tovPct}/100 | FT rate ${d.oppFtRate}`);
    console.log(`    Shots: ${ZONES.map((z) => `${z} ${d.zones[z].fgm}/${d.zones[z].fga}`).join(", ")}`);
    for (const n of u.notes) console.log(`    - [${n.kind}] ${n.text}`);
  });
  if (c.core.length) console.log(`\n Constants: ${c.core.map((p) => `${p.name} ${pct(p.share)}`).join(", ")}`);
  console.log(` Likely matchup: ${c.matchups.map((m) => `${m.name} (${m.position ?? "?"}${m.positionSource === "likely" ? ", likely" : ""})`).join(" or ")}`);
}

console.log(`\nWorcester team defence over these games: DRtg ${r.teamDefense.drtg}, eFG ${r.teamDefense.oppEfg}%, OREB ${r.teamDefense.oppOrebPct}%, TOV ${r.teamDefense.tovPct}`);
console.log(`League: DRtg ${r.leagueDefense.drtg}, eFG ${r.leagueDefense.oppEfg}%, OREB ${r.leagueDefense.oppOrebPct}%, TOV ${r.leagueDefense.tovPct}`);
console.log(`\nCaveats:\n${r.caveats.map((c) => ` - ${c}`).join("\n")}`);
void gameClockLabel;
if (out) {
  writeFileSync(out, JSON.stringify(r, null, 2));
  console.log(`\nWrote ${out}`);
}
process.exit(0);
