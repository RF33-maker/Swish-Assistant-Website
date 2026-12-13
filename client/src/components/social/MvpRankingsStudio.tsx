import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, BringToFront, Download, FlipHorizontal2, ImagePlus, Loader2, RotateCcw } from "lucide-react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BTN_GHOST,
  BTN_PRIMARY,
  ColourHexInput,
  CompetitionField,
  ERROR,
  FIELD,
  Field,
  HINT,
  Panel,
  RangeField,
  readStoredCompetition,
  rememberCompetition,
  SELECT_MENU,
  TALL,
} from "@/components/social/studioUi";
import { useCompetitionCardBrand } from "@/hooks/useCompetitionCardBrand";
import { useStoredState } from "@/hooks/useStoredState";
import { supabase } from "@/lib/supabase";
import { cardPictureUrl, keepCardPicture } from "@/lib/cardPictures";
import { canvasToBlob } from "@/lib/generateWeeklyCards";
import {
  drawMvpRankings,
  MVP_H,
  MVP_HEIGHTS,
  MVP_REST,
  MVP_SPOTS,
  MVP_W,
  mvpSlide,
  mvpSpotAt,
  mvpVisibleBox,
  prepareMvpRankings,
  type MvpCard,
  type MvpFraming,
  type MvpPicture,
  type MvpReady,
} from "@/lib/generateMvpRankingsCard";
import { loadMvpSeason, stepName, type MvpPlayer, type MvpSeason } from "@/lib/mvpRankings";
import { starterPhoto } from "@/lib/mvpStarterPhotos";
import { listPlayerPhotos, photoChangeReaches, playerPhotoUrl, usePlayerPhotoChange, type PhotoChoice } from "@/lib/playerPhotos";
import { supportsFileSharing } from "@/lib/shareImage";
import { getTeamLogoCached } from "@/utils/teamLogoCache";

const DEFAULT_SLUG = "british-championship-basketball-2026-2027";
const SLUG_KEY = "mvp-rankings-slug";
const TITLE = "MVP Power Rankings";

type Edits = Partial<Record<"firstName" | "surname" | "pts" | "reb" | "ast" | "record", string>>;

/** One place on the card. What is left out follows the player: their stats, their name, their picture on file. */
type Spot = {
  playerId: string;
  framing: MvpFraming;
  edits?: Edits;
  /** A picture chosen by hand: one on file, or one added to this card only. */
  picture?: { url: string } | { kept: string };
};

type Saved = {
  /** Number 1 first. Null until something is changed, so the order follows the stats. */
  spots: Spot[] | null;
  title: string;
  note: string | null;
  minGames: number;
  colours: Record<string, string>;
};
const FRESH: Saved = { spots: null, title: TITLE, note: null, minGames: 8, colours: {} };

type Competition = { league_id: string; slug: string; name: string };
type View = "both" | 0 | 1;

const avg = (v: number) => v.toFixed(1);
const pct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const ZOOM = [0.4, 3] as const;

/** "British Championship Basketball 2026-2027" -> its name and "2026-27". */
function nameAndSeason(full: string): [string, string] {
  const m = full.match(/\s*\(?((?:19|20)\d{2})(?:\s*[-/–]\s*(\d{2,4}))?\)?\s*$/);
  if (!m) return [full, ""];
  return [full.slice(0, m.index).trim(), m[2] ? `${m[1]}-${m[2].slice(-2)}` : m[1]];
}

function longDate(iso: string | null): string {
  const d = iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
}

/** The picture a player starts with: the one made for this card, their cut-out, or their photo. */
function defaultPicture(p: MvpPlayer): MvpPicture | null {
  const s = starterPhoto(p.name, p.team);
  if (s) return s;
  const path = p.cutoutPath || p.photoPath;
  return path ? { url: playerPhotoUrl(path) } : null;
}

function pictureFor(p: MvpPlayer, spot: Spot, kept: Record<string, string | null>): MvpPicture | null {
  if (spot.picture && "kept" in spot.picture) {
    const url = kept[spot.picture.kept];
    return url ? { url } : defaultPicture(p);
  }
  if (spot.picture) {
    const s = starterPhoto(p.name, p.team);
    return s && s.url === spot.picture.url ? s : { url: spot.picture.url };
  }
  return defaultPicture(p);
}

export default function MvpRankingsStudio() {
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [slug, setSlug] = useState(() => new URLSearchParams(window.location.search).get("slug") || readStoredCompetition(SLUG_KEY) || DEFAULT_SLUG);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("competitions")
      .select("league_id, slug, name")
      .eq("is_public", true)
      .not("slug", "is", null)
      .order("created_at", { ascending: false })
      .limit(1000)
      .then(({ data }) => {
        if (!cancelled && data) setCompetitions((data as Competition[]).filter((c) => c.slug && c.name && c.league_id));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = (v: string) => {
    setSlug(v);
    rememberCompetition(SLUG_KEY, v);
  };
  // Each competition keeps its own card.
  return <Editor key={slug} slug={slug} onSlug={choose} competitions={competitions} />;
}

function Editor({ slug, onSlug, competitions }: { slug: string; onSlug: (slug: string) => void; competitions: Competition[] }) {
  const competition = competitions.find((c) => c.slug === slug);
  const leagueId = competition?.league_id;
  const { leagueLogoUrl } = useCompetitionCardBrand(slug);

  const [saved, setSaved] = useStoredState<Saved>(`mvp-rankings:v1:${slug}`, FRESH);
  const [season, setSeason] = useState<MvpSeason | null>(null);
  const [logos, setLogos] = useState<Record<string, string | null>>({});
  const [kept, setKept] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>(() => (window.matchMedia("(max-width: 767px)").matches ? 1 : "both"));
  const [ready, setReady] = useState<MvpReady | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!leagueId) return;
    let cancelled = false;
    setLoading(true);
    loadMvpSeason(leagueId)
      .then((s) => !cancelled && setSeason(s))
      .catch((e) => !cancelled && setError(e?.message || "Could not load the stats"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [leagueId]);

  const byId = useMemo(() => new Map((season?.players ?? []).map((p) => [p.id, p])), [season]);

  // The order the numbers give: ten who have played enough, or the best of the rest to make it up.
  const ranked = useMemo<Spot[]>(() => {
    const all = season?.players ?? [];
    const enough = all.filter((p) => p.games >= saved.minGames);
    const rest = all.filter((p) => p.games < saved.minGames).sort((a, b) => b.games - a.games || b.score - a.score);
    return [...enough, ...rest].slice(0, MVP_SPOTS).map((p) => ({ playerId: p.id, framing: MVP_REST }));
  }, [season, saved.minGames]);

  const spots = useMemo(() => {
    if (!saved.spots) return ranked;
    // Someone no longer in the stats (their records were merged, say) gives way to the next in line.
    const used = new Set(saved.spots.map((s) => s.playerId));
    const spare = ranked.filter((s) => !used.has(s.playerId));
    return saved.spots.map((s) => (byId.has(s.playerId) ? s : spare.shift())).filter((s): s is Spot => !!s);
  }, [saved.spots, ranked, byId]);

  const latest = useRef(spots);
  latest.current = spots;
  const setSpots = useCallback((next: (spots: Spot[]) => Spot[]) => setSaved((prev) => ({ ...prev, spots: next(latest.current) })), [setSaved]);
  const patchSpot = useCallback((i: number, change: Partial<Spot>) => setSpots((all) => all.map((s, n) => (n === i ? { ...s, ...change } : s))), [setSpots]);
  const setFraming = useCallback((i: number, f: MvpFraming) => patchSpot(i, { framing: f }), [patchSpot]);

  // Club logos, once each.
  const teams = Array.from(new Set(spots.map((s) => byId.get(s.playerId)?.team || ""))).filter(Boolean).sort().join("|");
  useEffect(() => {
    if (!leagueId || !teams) return;
    let cancelled = false;
    void Promise.all(teams.split("|").map(async (t) => [t, await getTeamLogoCached({ leagueId, teamName: t }).catch(() => null)] as const)).then(
      (found) => !cancelled && setLogos((prev) => ({ ...prev, ...Object.fromEntries(found) })),
    );
    return () => {
      cancelled = true;
    };
  }, [leagueId, teams]);

  // Pictures added to this card, read back from the browser.
  const keptKeys = spots.map((s) => (s.picture && "kept" in s.picture ? s.picture.kept : "")).filter(Boolean).join("|");
  useEffect(() => {
    if (!keptKeys) return;
    let cancelled = false;
    void Promise.all(keptKeys.split("|").map(async (k) => [k, await cardPictureUrl(k)] as const)).then(
      (found) => !cancelled && setKept((prev) => ({ ...prev, ...Object.fromEntries(found) })),
    );
    return () => {
      cancelled = true;
    };
  }, [keptKeys]);

  // A photo changed elsewhere in Swish Social shows here too.
  usePlayerPhotoChange((change) =>
    setSeason((prev) => prev && { ...prev, players: prev.players.map((p) => (photoChangeReaches(change, p.id) ? { ...p, photoPath: change.path } : p)) }),
  );

  const [competitionName, seasonLabel] = nameAndSeason(competition?.name || "");
  const fewest = Math.min(...spots.map((s) => byId.get(s.playerId)?.games ?? Infinity));
  const autoNote = season?.lastGame
    ? `${Number.isFinite(fewest) && fewest < saved.minGames ? "" : `Minimum ${saved.minGames} games played.\n`}Stats to ${longDate(season.lastGame)}.`
    : "";
  const note = saved.note ?? autoNote;

  // Everything but the framing: what has to be loaded before the card can be drawn.
  const logosReady = !teams || teams.split("|").every((t) => t in logos);
  const picturesReady = !keptKeys || keptKeys.split("|").every((k) => k in kept);
  const card: MvpCard | null =
    season && spots.length && logosReady && picturesReady
      ? {
          title: saved.title,
          competition: competitionName,
          season: seasonLabel,
          note,
          competitionLogoUrl: leagueLogoUrl,
          spots: spots.map((s) => {
            const p = byId.get(s.playerId)!;
            const [first, last] = stepName(p.name);
            const e = s.edits ?? {};
            return {
              firstName: e.firstName ?? first,
              surname: e.surname ?? last,
              team: p.team,
              pts: e.pts ?? avg(p.pts),
              reb: e.reb ?? avg(p.reb),
              ast: e.ast ?? avg(p.ast),
              record: e.record ?? `${p.wins}–${p.losses}`,
              logoUrl: logos[p.team],
              colour: saved.colours[p.team],
              picture: pictureFor(p, s, kept),
            };
          }),
        }
      : null;
  const cardKey = card ? JSON.stringify(card) : "";
  useEffect(() => {
    if (!cardKey) return;
    let cancelled = false;
    prepareMvpRankings(JSON.parse(cardKey) as MvpCard)
      .then((r) => !cancelled && setReady(r))
      .catch((e) => !cancelled && setError(e?.message || "Could not draw the card"));
    return () => {
      cancelled = true;
    };
  }, [cardKey]);

  const framings = useMemo(() => spots.map((s) => s.framing), [spots]);

  const select = useCallback((i: number) => {
    setSelected(i);
    setView((v) => (v === "both" ? v : i >= 5 ? 0 : 1));
  }, []);

  /** Puts a player in a spot. Someone already on the card changes places with whoever is there. */
  const putPlayer = (i: number, playerId: string) =>
    setSpots((all) => {
      const at = all.findIndex((s) => s.playerId === playerId);
      if (at === i) return all;
      if (at < 0) return all.map((s, n) => (n === i ? { playerId, framing: MVP_REST } : s));
      return all.map((s, n) => (n === i ? all[at] : n === at ? all[i] : s));
    });

  const move = (i: number, by: number) => {
    const to = i + by;
    if (to < 0 || to >= spots.length) return;
    putPlayer(to, spots[i].playerId);
    select(to);
  };

  const spot = spots[selected];
  const player = spot ? byId.get(spot.playerId) : undefined;

  const roster = useMemo(() => {
    const groups = new Map<string, MvpPlayer[]>();
    (season?.players ?? []).forEach((p) => groups.set(p.team, [...(groups.get(p.team) ?? []), p]));
    return Array.from(groups, ([team, list]) => ({ team, list: list.sort((a, b) => b.score - a.score) })).sort((a, b) => a.team.localeCompare(b.team));
  }, [season]);

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[380px_minmax(0,1fr)]">
      <Panel
        title="MVP Power Rankings"
        description="Ten players on a staircase over two slides, from 10 up to 1. It starts in the order the numbers give; the final say is yours."
        className="order-2 lg:order-1"
        bodyClassName="space-y-4"
      >
        <CompetitionField value={slug} onChange={onSlug} competitions={competitions} />

        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-[13px] font-semibold text-[color:var(--ch-text)]">The ten</p>
            <button
              type="button"
              className={BTN_GHOST}
              disabled={!saved.spots}
              onClick={() => {
                if (window.confirm("Go back to the order the numbers give? Your players, pictures and typed changes on this card are cleared.")) setSaved((p) => ({ ...p, spots: null }));
              }}
              data-testid="mvp-reset-order"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Start again
            </button>
          </div>
          <ol className="divide-y divide-[color:var(--ch-border)]">
            {spots.map((s, i) => {
              const p = byId.get(s.playerId)!;
              const on = i === selected;
              return (
                <li key={s.playerId} className={on ? "bg-[color:var(--ch-surface-2)]" : ""}>
                  <div className="flex items-center gap-1 pr-1">
                    <button type="button" onClick={() => select(i)} aria-expanded={on} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left" data-testid={`mvp-spot-${i + 1}`}>
                      <span className={`ch-num w-6 flex-none text-center text-[15px] font-bold ${on ? "text-[color:var(--ch-accent)]" : "text-[color:var(--ch-muted)]"}`}>{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-[color:var(--ch-text)]">{p.name}</span>
                        <span className="block truncate text-[11px] text-[color:var(--ch-muted)]">
                          {p.team} · {avg(p.pts)} pts · {p.games} games
                        </span>
                      </span>
                    </button>
                    <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${p.name} up to ${i}`} className={`${BTN_GHOST} !px-2 disabled:opacity-25`}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => move(i, 1)} disabled={i === spots.length - 1} aria-label={`Move ${p.name} down to ${i + 2}`} className={`${BTN_GHOST} !px-2 disabled:opacity-25`}>
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {on && (
                    <SpotEditor
                      spot={s}
                      player={p}
                      roster={roster}
                      colour={saved.colours[p.team] ?? ready?.spots[i]?.colour ?? "#2b3040"}
                      customColour={!!saved.colours[p.team]}
                      onColour={(hex) =>
                        setSaved((prev) => {
                          const colours = { ...prev.colours };
                          if (hex) colours[p.team] = hex;
                          else delete colours[p.team];
                          return { ...prev, colours };
                        })
                      }
                      onPlayer={(id) => putPlayer(i, id)}
                      onEdits={(edits) => patchSpot(i, { edits })}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <RangeField
          label="Fewest games to be ranked"
          display={saved.minGames}
          hint={saved.spots ? "You have set the order by hand, so this only changes the small print." : undefined}
          min={1}
          max={30}
          step={1}
          value={saved.minGames}
          onChange={(minGames) => setSaved((p) => ({ ...p, minGames }))}
          testId="mvp-min-games"
        />
        <Field label="Title">
          <input value={saved.title} onChange={(e) => setSaved((p) => ({ ...p, title: e.target.value }))} className={FIELD} data-testid="mvp-title" />
        </Field>
        <Field label="Small print" hint="On the second slide. Clear it to go back to the automatic line.">
          <textarea
            value={note}
            rows={2}
            onChange={(e) => setSaved((p) => ({ ...p, note: e.target.value.trim() ? e.target.value : null }))}
            className={`${FIELD} !h-auto py-2`}
            data-testid="mvp-note"
          />
        </Field>
        {error && <p className={ERROR}>{error}</p>}
      </Panel>

      <Panel className="order-1 lg:order-2" bodyClassName="!p-3 sm:!p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2" role="radiogroup" aria-label="Slides shown">
            {([["both", "Both slides"], [0, "10 to 6"], [1, "5 to 1"]] as [View, string][]).map(([v, label]) => (
              <button key={String(v)} type="button" role="radio" aria-checked={view === v} data-active={view === v} onClick={() => setView(v)} className="ch-chip h-8 px-3 text-[12px]" data-testid={`mvp-view-${v}`}>
                {label}
              </button>
            ))}
          </div>
          <p className={HINT}>Drag a player to move them. Pinch to resize.</p>
        </div>

        {ready && spots.length > 0 ? (
          <CardCanvas ready={ready} framings={framings} view={view} selected={selected} onSelect={select} onFraming={setFraming} />
        ) : (
          <div className="flex h-64 items-center justify-center">
            {loading || !season || spots.length > 0 ? <Loader2 className="h-6 w-6 animate-spin text-[color:var(--ch-accent)]" /> : <p className="text-sm text-[color:var(--ch-text-2)]">No finished games in this competition yet.</p>}
          </div>
        )}

        {spot && player && (
          <PictureEditor
            key={player.id}
            rank={selected + 1}
            player={player}
            spot={spot}
            current={pictureFor(player, spot, kept)}
            isCutout={ready?.spots[selected]?.figure?.cut ?? true}
            onFraming={(f) => setFraming(selected, f)}
            onPicture={(picture) => {
              // Their usual picture is left unsaved, so it keeps following what is on file.
              const usual = picture && "url" in picture && picture.url === defaultPicture(player)?.url;
              patchSpot(selected, { picture: usual ? undefined : picture, framing: { ...MVP_REST, front: spot.framing.front } });
            }}
          />
        )}
        {ready && <SaveSlides ready={ready} framings={framings} slug={slug} />}
      </Panel>
    </div>
  );
}

/** Who is in the spot, and anything about them that should read differently on the card. */
function SpotEditor({
  spot,
  player,
  roster,
  colour,
  customColour,
  onColour,
  onPlayer,
  onEdits,
}: {
  spot: Spot;
  player: MvpPlayer;
  roster: { team: string; list: MvpPlayer[] }[];
  colour: string;
  customColour: boolean;
  onColour: (hex: string | null) => void;
  onPlayer: (id: string) => void;
  onEdits: (edits: Edits | undefined) => void;
}) {
  const [first, last] = stepName(player.name);
  const auto: Required<Edits> = { firstName: first, surname: last, pts: avg(player.pts), reb: avg(player.reb), ast: avg(player.ast), record: `${player.wins}–${player.losses}` };
  const input = (key: keyof Edits, label: string) => (
    <Field label={label}>
      <input
        value={spot.edits?.[key] ?? auto[key]}
        onChange={(e) => {
          const edits = { ...spot.edits, [key]: e.target.value };
          if (e.target.value === auto[key]) delete edits[key];
          onEdits(Object.keys(edits).length ? edits : undefined);
        }}
        className={FIELD}
        data-testid={`mvp-edit-${key}`}
      />
    </Field>
  );
  return (
    <div className="space-y-3 px-2 pb-4 pt-1">
      <Field label="Player" hint="Someone already on the card swaps places with this player.">
        <Select value={player.id} onValueChange={onPlayer}>
          <SelectTrigger className={FIELD} data-testid="mvp-select-player">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={SELECT_MENU}>
            {roster.map(({ team, list }) => (
              <SelectGroup key={team}>
                <SelectLabel className="text-xs text-[color:var(--ch-muted)]">{team}</SelectLabel>
                {list.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} · {avg(p.pts)} pts
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        {input("firstName", "First name")}
        {input("surname", "Surname")}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {input("pts", "PTS")}
        {input("reb", "REB")}
        {input("ast", "AST")}
        {input("record", "W–L")}
      </div>
      {spot.edits && (
        <button type="button" className="text-xs font-medium text-[color:var(--ch-accent)] hover:underline" onClick={() => onEdits(undefined)}>
          Back to the real name and stats
        </button>
      )}
      <Field label={`${player.team} colour`} hint="Used on every step this club has.">
        <div className="flex items-center gap-3">
          <ColourHexInput value={colour} onChange={onColour} label={`${player.team} colour`} testId="mvp-colour" />
          {customColour && (
            <button type="button" className="text-xs font-medium text-[color:var(--ch-accent)] hover:underline" onClick={() => onColour(null)}>
              Reset
            </button>
          )}
        </div>
      </Field>
    </div>
  );
}

/** The card itself. Touch a player to pick them, drag to move them, pinch to resize. */
function CardCanvas({
  ready,
  framings,
  view,
  selected,
  onSelect,
  onFraming,
}: {
  ready: MvpReady;
  framings: MvpFraming[];
  view: View;
  selected: number;
  onSelect: (i: number) => void;
  onFraming: (i: number, f: MvpFraming) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ spot: number; start: MvpFraming; from: { x: number; y: number }; spread: number; moved: boolean; downX: number; downY: number } | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => canvasRef.current && drawMvpRankings(canvasRef.current, ready, framings, 1));
    return () => cancelAnimationFrame(frame);
  }, [ready, framings]);

  const at = (e: ReactPointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * MVP_W, y: ((e.clientY - r.top) / r.height) * MVP_H };
  };
  const centre = () => {
    const all = Array.from(pointers.current.values());
    return {
      x: all.reduce((s, p) => s + p.x, 0) / all.length,
      y: all.reduce((s, p) => s + p.y, 0) / all.length,
      spread: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0,
    };
  };
  const begin = (spot: number, e: ReactPointerEvent) => {
    const c = centre();
    const before = gesture.current;
    gesture.current = { spot, start: framings[spot] ?? MVP_REST, from: c, spread: c.spread, moved: before?.moved ?? false, downX: e.clientX, downY: e.clientY };
  };

  // On the card: picks whoever is under the pointer. A mouse can carry straight on into a drag;
  // a finger has to pick first, so the page can still be scrolled over the card.
  const downOnCard = (e: ReactPointerEvent) => {
    const p = at(e);
    const hit = mvpSpotAt(ready, framings, p.x, p.y);
    if (hit == null) return;
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      onSelect(hit);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      pointers.current.set(e.pointerId, p);
      begin(hit, e);
    }
  };
  const tapOnCard = (e: ReactPointerEvent) => {
    if (e.pointerType === "mouse") return;
    const p = at(e);
    const hit = mvpSpotAt(ready, framings, p.x, p.y);
    if (hit != null) onSelect(hit);
  };

  // On the picked player's frame: one finger moves, two resize.
  const downOnFrame = (e: ReactPointerEvent) => {
    e.stopPropagation();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = at(e);
    // Where two players overlap, a mouse takes the one in front, not the one whose frame it is.
    const hit = e.pointerType === "mouse" ? mvpSpotAt(ready, framings, p.x, p.y) ?? selected : selected;
    if (hit !== selected) onSelect(hit);
    const host = (e.currentTarget as Element).parentElement!;
    if (e.pointerType === "mouse") host.setPointerCapture(e.pointerId);
    else (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, p);
    begin(hit, e);
  };
  const moveTo = (e: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, at(e));
    if (!g.moved && pointers.current.size === 1 && Math.hypot(e.clientX - g.downX, e.clientY - g.downY) < 4) return;
    g.moved = true;
    const c = centre();
    const unit = MVP_HEIGHTS[g.spot];
    onFraming(g.spot, {
      ...g.start,
      x: clamp(g.start.x + (c.x - g.from.x) / unit, -1.5, 1.5),
      y: clamp(g.start.y + (c.y - g.from.y) / unit, -1.5, 1.5),
      zoom: g.spread && c.spread ? clamp((g.start.zoom * c.spread) / g.spread, ...ZOOM) : g.start.zoom,
    });
  };
  const up = (e: ReactPointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (g && pointers.current.size > 0) {
      begin(g.spot, e);
      return;
    }
    gesture.current = null;
    // A tap on the frame that never moved may have been meant for the player in front.
    if (g && !g.moved && e.type === "pointerup") {
      const p = at(e);
      const hit = mvpSpotAt(ready, framings, p.x, p.y);
      if (hit != null && hit !== selected) onSelect(hit);
    }
  };

  const box = mvpVisibleBox(ready, selected, framings[selected] ?? MVP_REST);
  const single = view !== "both";
  return (
    <div className={`relative mx-auto w-full overflow-hidden rounded-xl bg-[color:var(--ch-surface-3)] ${single ? "max-w-[640px]" : ""}`} style={{ aspectRatio: single ? "1080 / 1350" : "2160 / 1350" }}>
      <div
        className="absolute inset-y-0 select-none"
        style={{ width: single ? "200%" : "100%", left: view === 1 ? "-100%" : 0 }}
        onPointerDown={downOnCard}
        onPointerMove={moveTo}
        onPointerUp={(e) => {
          if (gesture.current) up(e);
          else tapOnCard(e);
        }}
        onPointerCancel={up}
        data-testid="mvp-card"
      >
        <canvas ref={canvasRef} className="block h-full w-full" aria-label="MVP Power Rankings card, both slides" role="img" />
        {!single && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-black/30" />}
        {box && (
          <div
            onPointerDown={downOnFrame}
            className="absolute cursor-move rounded border-2 border-[color:var(--ch-accent)]"
            style={{ left: `${(box.x / MVP_W) * 100}%`, top: `${(box.y / MVP_H) * 100}%`, width: `${(box.w / MVP_W) * 100}%`, height: `${(box.h / MVP_H) * 100}%`, touchAction: "none" }}
            data-testid="mvp-frame"
          />
        )}
      </div>
    </div>
  );
}

/** Flip, zoom and move one player's picture, or give them another. */
function PictureEditor({
  rank,
  player,
  spot,
  current,
  isCutout,
  onFraming,
  onPicture,
}: {
  rank: number;
  player: MvpPlayer;
  spot: Spot;
  current: MvpPicture | null;
  isCutout: boolean;
  onFraming: (f: MvpFraming) => void;
  onPicture: (p: Spot["picture"]) => void;
}) {
  const f = spot.framing;
  const [onFile, setOnFile] = useState<PhotoChoice[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    listPlayerPhotos({ playerId: player.id, name: player.name })
      .then((r) => !cancelled && setOnFile(r.choices))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [player.id, player.name]);

  // A picture added to this card shows first, while it is the one in use.
  const added = spot.picture && "kept" in spot.picture ? current?.url : undefined;
  const choices = useMemo(() => {
    const starter = starterPhoto(player.name, player.team);
    const urls = [added, starter?.url, player.cutoutPath ? playerPhotoUrl(player.cutoutPath) : null, ...onFile.map((c) => c.url)].filter((u): u is string => !!u);
    const bare = (u: string) => u.split("?")[0];
    return urls.filter((u, i) => urls.findIndex((o) => bare(o) === bare(u)) === i).slice(0, 10);
  }, [player, onFile, added]);

  const add = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    try {
      onPicture({ kept: await keepCardPicture(file) });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const changed = f.zoom !== 1 || f.x !== 0 || f.y !== 0 || f.flip || f.front;
  const chip = "ch-chip inline-flex h-9 items-center gap-1.5 px-3 text-[12px]";
  return (
    <section
      className="mt-4 space-y-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void add(e.dataTransfer.files[0]);
      }}
      data-testid="mvp-picture"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] font-semibold text-[color:var(--ch-text)]">
          {rank}. {player.name}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={chip} aria-pressed={f.flip} data-active={f.flip} disabled={!current} onClick={() => onFraming({ ...f, flip: !f.flip })} data-testid="mvp-flip">
            <FlipHorizontal2 className="h-4 w-4" />
            Flip
          </button>
          <button type="button" className={chip} aria-pressed={f.front} data-active={f.front} disabled={!current} onClick={() => onFraming({ ...f, front: !f.front })} data-testid="mvp-front">
            <BringToFront className="h-4 w-4" />
            In front
          </button>
          <button type="button" className={`${chip} disabled:opacity-40`} disabled={!changed} onClick={() => onFraming(MVP_REST)} data-testid="mvp-picture-reset">
            <RotateCcw className="h-4 w-4" />
            Reset
          </button>
        </div>
      </div>

      {f.flip && <p className={HINT}>Flipping mirrors the numbers and words on the kit too.</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <RangeField label="Zoom" display={`${Math.round(f.zoom * 100)}%`} min={isCutout ? ZOOM[0] : 1} max={ZOOM[1]} step={0.01} value={Math.max(isCutout ? ZOOM[0] : 1, f.zoom)} onChange={(zoom) => onFraming({ ...f, zoom })} disabled={!current} testId="mvp-zoom" />
        <RangeField label="Left ↔ Right" display={pct(f.x)} min={-1} max={1} step={0.01} value={f.x} onChange={(x) => onFraming({ ...f, x })} disabled={!current} testId="mvp-x" />
        <RangeField label="Up ↔ Down" display={pct(f.y)} min={-1} max={1} step={0.01} value={f.y} onChange={(y) => onFraming({ ...f, y })} disabled={!current} testId="mvp-y" />
      </div>

      <div>
        <p className="mb-2 text-xs font-medium text-[color:var(--ch-text-2)]">Picture</p>
        <div className="flex flex-wrap items-center gap-2">
          {choices.map((url, i) => {
            const on = current?.url.split("?")[0] === url.split("?")[0];
            return (
              <button
                key={url}
                type="button"
                onClick={() => !on && onPicture({ url })}
                aria-pressed={on}
                aria-label={`Use picture ${i + 1} of ${player.name}`}
                className={`h-16 w-16 overflow-hidden rounded-lg border-2 bg-[color:var(--ch-surface-3)] ${on ? "border-[color:var(--ch-accent)]" : "border-transparent hover:border-[color:var(--ch-border-strong)]"}`}
                data-testid={`mvp-choice-${i}`}
              >
                <img src={url} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
              </button>
            );
          })}
          <button type="button" className={`${BTN_GHOST} ${TALL}`} onClick={() => fileRef.current?.click()} data-testid="mvp-add-picture">
            <ImagePlus className="h-4 w-4" />
            Add a picture
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label={`Add a picture of ${player.name}`}
            onChange={(e) => {
              void add(e.target.files?.[0]);
              e.target.value = "";
            }}
            data-testid="mvp-picture-file"
          />
        </div>
        <p className={`mt-2 ${HINT}`}>
          {current && !isCutout ? "This photo still has its background, so it sits in a frame on the step. " : ""}
          Cut-outs (PNG, no background) look best. A picture you add is used on this card only and kept in this browser.
        </p>
        {problem && <p className={`mt-2 ${ERROR}`}>{problem}</p>}
      </div>
    </section>
  );
}

/** Both slides as PNGs at 2160×2700: the share sheet on phones, files everywhere else. */
function SaveSlides({ ready, framings, slug }: { ready: MvpReady; framings: MvpFraming[]; slug: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const touch = useMemo(() => window.matchMedia("(pointer: coarse)").matches, []);

  const make = useCallback(
    async (slide: 0 | 1): Promise<File> => {
      const canvas = mvpSlide(ready, framings, slide);
      const blob = await canvasToBlob(canvas);
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error("Could not make the picture");
      return new File([blob], `mvp-rankings-${slide === 0 ? "1-ten-to-six" : "2-five-to-one"}-${slug}.png`, { type: "image/png" });
    },
    [ready, framings, slug],
  );

  // A phone's share sheet only opens straight from a tap, so its files are made once the editing pauses.
  useEffect(() => {
    if (!touch) return;
    setFiles(null);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const made = [await make(0), await make(1)];
        if (!cancelled) setFiles(made);
      } catch {
        // the download buttons still work
      }
    }, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [touch, make]);

  const download = async (slides: (0 | 1)[]) => {
    setBusy(true);
    setError(null);
    try {
      for (const s of slides) {
        const file = await make(s);
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (e) {
      setError((e as Error).message || "Download failed");
    } finally {
      setBusy(false);
    }
  };
  const share = async () => {
    if (!files) return;
    try {
      await navigator.share({ files });
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setError("Couldn't open the share sheet. Download the slides instead.");
    }
  };

  const canShare = touch && (!files || supportsFileSharing(files[0]));
  return (
    <div className="mx-auto mt-5 max-w-[640px] space-y-2">
      {canShare && (
        <button type="button" onClick={share} disabled={!files} className={`${BTN_PRIMARY} ${TALL} w-full`} data-testid="mvp-share">
          {files ? <ImagePlus className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
          Save both to Photos
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        {!canShare && (
          <button type="button" onClick={() => download([0, 1])} disabled={busy} className={`${BTN_PRIMARY} ${TALL} flex-1 whitespace-nowrap`} data-testid="mvp-download-both">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Download both slides
          </button>
        )}
        <button type="button" onClick={() => download([0])} disabled={busy} className={`${BTN_GHOST} ${TALL} ${canShare ? "flex-1" : ""}`}>
          Slide 1 only
        </button>
        <button type="button" onClick={() => download([1])} disabled={busy} className={`${BTN_GHOST} ${TALL} ${canShare ? "flex-1" : ""}`}>
          Slide 2 only
        </button>
      </div>
      <p className={`text-center ${HINT}`}>2160×2700 each. Post slide 1 first.</p>
      {error && <p className={ERROR}>{error}</p>}
    </div>
  );
}
