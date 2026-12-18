import { useEffect, useMemo, useRef, useState } from "react";
import { Circle, Download, Loader2, Pause, Play, Video } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BTN_GHOST,
  BTN_PRIMARY,
  ColourField,
  CompetitionField,
  ERROR,
  FIELD,
  Field,
  HINT,
  Panel,
  readStoredCompetition,
  rememberCompetition,
  SELECT_MENU,
  TALL,
  Toggle,
  type CompetitionOption,
} from "@/components/social/studioUi";
import CardStylePicker, { useCardStyle } from "@/components/social/CardStylePicker";
import { supabase } from "@/lib/supabase";
import { useCompetitionCardBrand } from "@/hooks/useCompetitionCardBrand";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { cleanTeamLabel, usesLeagueColour } from "@/lib/cardStyle";
import { canvasToBlob, ensureDisplayFont } from "@/lib/generateWeeklyCards";
import { drawReelFrame, FORMAT_SIZE, prepareReel, type ReelFormat, type ReelScenePlan } from "@/lib/generateReel";
import type { ReelDive, ReelLeague, ReelTopic } from "@shared/reelGames";

type ReelsResponse = ReelLeague & { league: { name: string }; groups: { id: string; name: string }[] };

const DEFAULT_SLUG = "nbl-division-1-2026-2027";
const SLUG_KEY = "weekly-awards-slug";
const NONE = "none";
const ALL = "all";
const DEFICITS = [10, 15, 20];
const TOPICS: { id: ReelTopic; label: string; about: string; deficit?: boolean }[] = [
  { id: "comebacks", label: "Comebacks", about: "Games each team was well behind in, against how many of those it still won.", deficit: true },
  { id: "blown", label: "Blown leads", about: "Games each team was well ahead in, against how many of those it still lost.", deficit: true },
  { id: "closing", label: "Closing games", about: "Games within five in the last five minutes (or to overtime), against how many each team won.", },
  { id: "quarters", label: "Quarter by quarter", about: "Each team's average first-half margin against its second-half margin: fast starters, strong finishers." },
  { id: "style", label: "Shot diet", about: "Share of points from three against points per 100 possessions: how each team scores and how well it works." },
];

const PACES = [
  { id: "0.8", label: "Quick" },
  { id: "1", label: "Normal" },
  { id: "1.4", label: "Slow (room to talk)" },
];

function stripSeason(name: string): string {
  return name.replace(/\s*\(?\d{4}\s*[-/–]\s*\d{2,4}\)?\s*$/, "").trim();
}

/** "2026-11-29T19:30:00" → "29 Nov"; matchtime is UK wall-clock, so it's read as written. */
function shortDate(iso: string | null): string {
  const m = iso && /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}`;
}

/** The best video type this browser can record: MP4 where it can (Instagram takes it as is), else WebM. */
function recordingType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const options = [
    { mime: "video/mp4;codecs=avc1.640028", ext: "mp4" },
    { mime: "video/mp4", ext: "mp4" },
    { mime: "video/webm;codecs=vp9", ext: "webm" },
    { mime: "video/webm", ext: "webm" },
  ];
  return options.find((o) => MediaRecorder.isTypeSupported(o.mime)) ?? null;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Reels: a chart of every team on one topic (comebacks, blown leads, close games, halves,
 * shot diet), then scenes on one team, as a still card or an animated reel that opens on the
 * maker's own hook line. The facts are plain statements; the hook and voiceover are theirs.
 */
export default function ReelStudio() {
  const initialSlug = new URLSearchParams(window.location.search).get("slug") || readStoredCompetition(SLUG_KEY) || DEFAULT_SLUG;
  const [competitions, setCompetitions] = useState<CompetitionOption[]>([]);
  const [slug, setSlug] = useState(initialSlug);
  const [style, setStyle] = useCardStyle();
  const [topic, setTopic] = useState<ReelTopic>("comebacks");
  const [deficit, setDeficit] = useState(10);
  const [format, setFormat] = useState<ReelFormat>("reel");
  const [data, setData] = useState<ReelsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState(ALL);
  const [titleText, setTitleText] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState("");
  const [bannerText, setBannerText] = useState<string | null>(null);
  const [hook, setHook] = useState("");
  const [spotlightId, setSpotlightId] = useState<string>(NONE);
  const [mystery, setMystery] = useState(true);
  const [showBand, setShowBand] = useState(true);
  const [pace, setPace] = useState("1");
  const [logoUrls, setLogoUrls] = useState<Record<string, string | null>>({});
  const [dive, setDive] = useState<ReelDive | null>(null);
  const [diveLoading, setDiveLoading] = useState(false);
  /** Scenes switched off and headings renamed, keyed by topic and scene id. */
  const [sceneOff, setSceneOff] = useState<Record<string, boolean>>({});
  const [sceneBanners, setSceneBanners] = useState<Record<string, string>>({});
  const usesDeficit = TOPICS.find((x) => x.id === topic)?.deficit ?? false;
  const query = `topic=${topic}${usesDeficit ? `&deficit=${deficit}` : ""}`;

  const { leagueLogoUrl, primaryHex, colorOverride, updateColour, resetColour } = useCompetitionCardBrand(slug);

  useEffect(() => {
    let cancelled = false;
    void ensureDisplayFont();
    void supabase
      .from("competitions")
      .select("slug, name")
      .eq("is_public", true)
      .not("slug", "is", null)
      .order("created_at", { ascending: false })
      .limit(1000)
      .then(({ data: rows }) => {
        if (!cancelled && rows) setCompetitions((rows as CompetitionOption[]).filter((c) => c.slug && c.name));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/league/${encodeURIComponent(slug)}/reels?${query}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(res.status === 404 ? "Competition not found or not public" : `Request failed (${res.status})`);
        return (await res.json()) as ReelsResponse;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        setSubtitle((prev) => prev || stripSeason(json.league.name));
      })
      .catch((err) => !cancelled && (setData(null), setError(err.message)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [slug, query]);

  useEffect(() => {
    let cancelled = false;
    if (!data) return;
    void Promise.all(
      data.teams.map(async (t) => [t.id, await getTeamLogoCached({ leagueId: t.league_id, teamName: t.name }).catch(() => null)] as const),
    ).then((pairs) => !cancelled && setLogoUrls(Object.fromEntries(pairs)));
    return () => {
      cancelled = true;
    };
  }, [data]);

  const groups = data?.groups ?? [];
  const activeGroup = groups.some((g) => g.id === group) ? group : ALL;
  const teams = useMemo(() => (data?.teams ?? []).filter((t) => activeGroup === ALL || t.league_id === activeGroup), [data, activeGroup]);
  const teamLogoUrls = useMemo(() => teams.map((t) => logoUrls[t.id] ?? null), [teams, logoUrls]);
  // League facts about a team that isn't on the chart (another group) are left out.
  const points = useMemo(() => (data?.facts ?? []).filter((p) => !p.teamId || teams.some((t) => t.id === p.teamId)), [data, teams]);
  const title = titleText ?? data?.chart.title ?? "";
  const activeSpotlight = teams.some((t) => t.id === spotlightId) ? spotlightId : null;
  const through = shortDate(data?.latestGameAt ?? null);
  const banner = bannerText ?? (data ? (through ? `Through ${through}` : `${data.gamesCounted} games`) : "");

  // Start on the leader the first time a competition loads, so the reveal has a subject.
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (!data || data.topic !== topic || seeded.current === `${slug}|${query}`) return;
    seeded.current = `${slug}|${query}`;
    const leader = [...data.teams].sort((a, b) => b.interest - a.interest)[0];
    setSpotlightId(leader && leader.interest > 0 ? leader.id : NONE);
  }, [data, slug, query, topic]);

  // The spotlight team in detail, for the reel's team scenes.
  useEffect(() => {
    let cancelled = false;
    setDive(null);
    if (!activeSpotlight) return;
    setDiveLoading(true);
    fetch(`/api/league/${encodeURIComponent(slug)}/reels/${encodeURIComponent(activeSpotlight)}?${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => !cancelled && setDive(json))
      .catch(() => !cancelled && setDive(null))
      .finally(() => !cancelled && setDiveLoading(false));
    return () => {
      cancelled = true;
    };
  }, [slug, query, activeSpotlight]);
  const spotlightTeam = teams.find((t) => t.id === activeSpotlight);
  const sceneKey = (id: string) => `${topic}:${id}`;
  const scenes = useMemo(
    () =>
      (dive?.topic === topic ? dive.scenes : [])
        .filter((s) => !sceneOff[`${topic}:${s.id}`])
        .map((s) => ({ ...s, banner: sceneBanners[`${topic}:${s.id}`] ?? s.banner })),
    [dive, topic, sceneOff, sceneBanners],
  );

  const brand = useMemo(() => ({ leagueName: subtitle || data?.league.name || "", leagueLogoUrl, primaryHex }), [subtitle, data, leagueLogoUrl, primaryHex]);

  const [scene, setScene] = useState<ReelScenePlan | null>(null);
  const [drawing, setDrawing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (!data || teams.length === 0) {
      setScene(null);
      return;
    }
    setDrawing(true);
    void prepareReel({
      style,
      title,
      banner,
      brand,
      chart: data.chart,
      teams,
      teamLogoUrls,
      spotlightId: activeSpotlight,
      mystery,
      showBand,
      pace: Number(pace),
      hook,
      scenes,
    })
      .then((s) => !cancelled && setScene(s))
      .catch((err) => !cancelled && setError(err?.message || "Could not draw the chart"))
      .finally(() => !cancelled && setDrawing(false));
    return () => {
      cancelled = true;
    };
  }, [style, title, banner, brand, data, teams, teamLogoUrls, activeSpotlight, mystery, showBand, pace, hook, scenes]);

  // ── preview: one canvas, showing the finished chart or the animation at `time` ──
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [time, setTime] = useState<number>(Infinity);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const raf = useRef(0);
  const size = FORMAT_SIZE[format];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !scene) return;
    canvas.width = size.w;
    canvas.height = size.h;
    drawReelFrame(canvas.getContext("2d")!, scene, time, format);
  }, [scene, time, format, size.w, size.h]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Runs the animation once in real time; resolves when it ends or is stopped. */
  const run = (onFrame?: () => void) =>
    new Promise<void>((resolve) => {
      if (!scene) return resolve();
      const start = performance.now();
      const tick = () => {
        const t = (performance.now() - start) / 1000;
        if (t >= scene.duration) {
          setTime(Infinity);
          setPlaying(false);
          return resolve();
        }
        setTime(t);
        onFrame?.();
        raf.current = requestAnimationFrame(tick);
      };
      setPlaying(true);
      tick();
      stopRun.current = () => {
        cancelAnimationFrame(raf.current);
        setPlaying(false);
        resolve();
      };
    });
  const stopRun = useRef<() => void>(() => {});

  const togglePlay = () => {
    if (playing) {
      stopRun.current();
      return;
    }
    void run();
  };

  const recordType = useMemo(recordingType, []);
  const fileBase = `${topic}-${slug}${usesDeficit ? `-${deficit}` : ""}`;

  const recordVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !scene || !recordType) return;
    setError(null);
    setRecording(true);
    try {
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType: recordType.mime, videoBitsPerSecond: 12_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
      // Open on the first frame so the video doesn't start on the finished chart.
      setTime(0);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      recorder.start(250);
      await run();
      recorder.stop();
      await done;
      stream.getTracks().forEach((tr) => tr.stop());
      saveBlob(new Blob(chunks, { type: recordType.mime.split(";")[0] }), `${fileBase}.${recordType.ext}`);
    } catch (err: any) {
      setError(err?.message || "Recording failed");
    } finally {
      setRecording(false);
    }
  };

  const downloadStill = async () => {
    if (!scene) return;
    const canvas = document.createElement("canvas");
    canvas.width = size.w;
    canvas.height = size.h;
    drawReelFrame(canvas.getContext("2d")!, scene, Infinity, format);
    const blob = await canvasToBlob(canvas);
    if (blob) saveBlob(blob, `${fileBase}-${format}.png`);
  };

  const chooseSlug = (v: string) => {
    setSlug(v);
    setGroup(ALL);
    setSubtitle("");
    setBannerText(null);
    rememberCompetition(SLUG_KEY, v);
  };

  const busy = playing || recording;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[380px_minmax(0,1fr)]">
      <Panel
        title="Reels"
        description="A chart of every team on one topic, then a closer look at one of them. Make it a still card, or a reel that opens on your hook, builds the chart and moves through the team's numbers."
        className="order-2 lg:order-1"
        bodyClassName="space-y-4"
      >
        <CompetitionField value={slug} onChange={chooseSlug} competitions={competitions} />

        <Field label="Topic" hint={TOPICS.find((x) => x.id === topic)?.about}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Topic">
            {TOPICS.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => {
                  setTopic(x.id);
                  setTitleText(null);
                }}
                data-active={topic === x.id}
                aria-pressed={topic === x.id}
                className="ch-chip inline-flex h-8 items-center px-3 text-xs"
                data-testid={`topic-${x.id}`}
              >
                {x.label}
              </button>
            ))}
          </div>
        </Field>

        {usesDeficit && (
        <Field label={topic === "blown" ? "Up by" : "Down by"} hint={`A game counts when the team ${topic === "blown" ? "led" : "trailed"} by this much at any point.`}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Deficit">
            {DEFICITS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDeficit(d)}
                data-active={deficit === d}
                aria-pressed={deficit === d}
                className="ch-chip inline-flex h-8 items-center px-3 text-xs"
              >
                {d}+ points
              </button>
            ))}
          </div>
        </Field>
        )}

        {groups.length > 0 && (
          <Field label="Show">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Teams shown">
              {[{ id: ALL, name: "All teams" }, ...groups].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGroup(g.id)}
                  data-active={activeGroup === g.id}
                  aria-pressed={activeGroup === g.id}
                  className="ch-chip inline-flex h-8 items-center px-3 text-xs"
                >
                  {g.id === ALL ? g.name : stripSeason(g.name)}
                </button>
              ))}
            </div>
          </Field>
        )}

        {points.length > 0 && (
          <Field label="Talking points" hint="Facts from the numbers, for your hook and voiceover. Tap one with a team to put that team in the spotlight.">
            <ul className="space-y-1.5" data-testid="reel-talking-points">
              {points.map((p) => {
                const on = !!p.teamId && p.teamId === activeSpotlight;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={!p.teamId}
                      onClick={() => p.teamId && setSpotlightId(p.teamId)}
                      data-active={on}
                      className={`ch-tile w-full p-2.5 text-left text-[12.5px] leading-snug text-[color:var(--ch-text)] ${p.teamId ? "hover:border-[color:var(--ch-accent)]" : "cursor-default"} ${on ? "border-[color:var(--ch-accent)]" : ""}`}
                    >
                      {p.text}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Field>
        )}

        <Field label="Hook" hint="Your opening line. It fills the screen for the first couple of seconds of the reel, then the chart builds. Leave empty to start on the chart.">
          <textarea
            value={hook}
            onChange={(e) => setHook(e.target.value)}
            rows={2}
            maxLength={90}
            className={`${FIELD} h-auto py-2`}
            data-testid="input-hook"
          />
        </Field>

        <Field label="Spotlight" hint="Singled out with a ring and its numbers once every crest is in.">
          <Select value={activeSpotlight ?? NONE} onValueChange={setSpotlightId}>
            <SelectTrigger className={FIELD} data-testid="select-spotlight">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={SELECT_MENU}>
              <SelectItem value={NONE}>No spotlight</SelectItem>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {cleanTeamLabel(t.name)} · {t.pill.toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Toggle
          checked={mystery}
          onChange={setMystery}
          label="Hide it as a “?” until the end"
          hint="The spotlight team shows as a question mark, then flips to its crest. The still card always shows the crest."
          testId="toggle-mystery"
        />
        {data?.chart.band && <Toggle checked={showBand} onChange={setShowBand} label="Shade the leaders" hint="A band across the top row of the chart." testId="toggle-band" />}

        {spotlightTeam && (
          <Field
            label={`A closer look: ${cleanTeamLabel(spotlightTeam.name)}`}
            hint="After the chart, the reel moves on to the spotlight team. Facts below are for your voiceover; switch scenes on or off and rename their headings."
          >
            {diveLoading ? (
              <p className={HINT}>Reading their games…</p>
            ) : !dive || dive.scenes.length === 0 ? (
              <p className={HINT}>Nothing to break down for this team on this topic.</p>
            ) : (
              <div className="space-y-3">
                <ul className="space-y-1.5" data-testid="reel-dive-points">
                  {dive.facts.map((p) => (
                    <li key={p.id} className="ch-tile p-2.5 text-[12.5px] leading-snug text-[color:var(--ch-text)]">
                      {p.text}
                    </li>
                  ))}
                </ul>
                {dive.scenes.map((sc) => {
                  const on = !sceneOff[sceneKey(sc.id)];
                  return (
                    <div key={sc.id} className="ch-tile space-y-2 p-3">
                      <Toggle
                        bare
                        checked={on}
                        onChange={(v) => setSceneOff((prev) => ({ ...prev, [sceneKey(sc.id)]: !v }))}
                        label={`Scene: ${sc.banner}`}
                        testId={`toggle-scene-${sc.id}`}
                      />
                      {on && (
                        <input
                          value={sceneBanners[sceneKey(sc.id)] ?? sc.banner}
                          onChange={(e) => setSceneBanners((prev) => ({ ...prev, [sceneKey(sc.id)]: e.target.value }))}
                          className={FIELD}
                          aria-label={`${sc.banner} heading`}
                          data-testid={`input-scene-${sc.id}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Field>
        )}

        <Field label="Pace" hint="Slow leaves more time between beats for a voiceover.">
          <Select value={pace} onValueChange={setPace}>
            <SelectTrigger className={FIELD} data-testid="select-pace">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={SELECT_MENU}>
              {PACES.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Title">
          <input value={title} onChange={(e) => setTitleText(e.target.value)} className={FIELD} data-testid="input-title" />
        </Field>
        <Field label="Card subtitle">
          <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} className={FIELD} />
        </Field>
        <Field label="Banner line" hint="Clear it to go back to the date of the latest game.">
          <input value={banner} onChange={(e) => setBannerText(e.target.value || null)} className={FIELD} data-testid="input-banner" />
        </Field>

        <CardStylePicker value={style} onChange={setStyle} primaryHex={primaryHex} />
        {usesLeagueColour(style) && <ColourField value={primaryHex} custom={!!colorOverride} onChange={updateColour} onReset={resetColour} />}

        {error && <p className={ERROR}>{error}</p>}
      </Panel>

      <Panel className="order-1 lg:order-2" bodyClassName="!p-3 sm:!p-5">
        <div className="mx-auto mb-3 flex max-w-[640px] justify-center gap-2" role="group" aria-label="Format">
          {(
            [
              { id: "reel", label: "Reel 9:16" },
              { id: "post", label: "Post 4:5" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              disabled={busy}
              onClick={() => {
                setFormat(f.id);
                setTime(Infinity);
              }}
              data-active={format === f.id}
              aria-pressed={format === f.id}
              className="ch-chip inline-flex h-8 items-center px-3 text-xs"
              data-testid={`format-${f.id}`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div
          className="relative mx-auto w-full overflow-hidden rounded-xl bg-[color:var(--ch-surface-3)]"
          style={{ maxWidth: format === "reel" ? 380 : 560 }}
        >
          {loading && !data ? (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-[color:var(--ch-accent)]" />
            </div>
          ) : !scene && !drawing ? (
            <p className="px-4 py-12 text-center text-sm text-[color:var(--ch-text-2)]">
              {data && data.teams.length === 0 ? "No play-by-play for this competition yet." : "Pick a competition."}
            </p>
          ) : (
            <canvas ref={canvasRef} className="block h-auto w-full" style={{ aspectRatio: `${size.w} / ${size.h}` }} data-testid="reel-canvas" />
          )}
          {recording && (
            <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white">
              <Circle className="h-2.5 w-2.5 fill-red-500 text-red-500" /> Recording
            </span>
          )}
        </div>

        {scene && (
          <div className="mx-auto mt-3 max-w-[560px] space-y-3">
            <div className="flex items-center gap-3">
              <button type="button" onClick={togglePlay} disabled={recording} className={`${BTN_GHOST} h-9 w-9 flex-none !p-0`} aria-label={playing ? "Stop" : "Play"} data-testid="button-play">
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={scene.duration}
                step={0.05}
                value={Number.isFinite(time) ? time : scene.duration}
                onChange={(e) => setTime(Number(e.target.value))}
                disabled={busy}
                className="w-full accent-[color:var(--ch-accent)]"
                aria-label="Scrub the animation"
                data-testid="scrub"
              />
              <span className="ch-num w-12 flex-none text-right text-[11px] text-[color:var(--ch-muted)]">{Math.round(scene.duration)}s</span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={recordVideo} disabled={busy || !recordType} className={`${BTN_PRIMARY} ${TALL} flex-1`} data-testid="button-record">
                {recording ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                {recording ? "Recording…" : `Download video (${recordType?.ext.toUpperCase() ?? "not supported"})`}
              </button>
              <button type="button" onClick={downloadStill} disabled={busy} className={`${BTN_GHOST} ${TALL}`} data-testid="button-still">
                <Download className="h-4 w-4" />
                PNG
              </button>
            </div>
            <p className={`text-center ${HINT}`}>
              The video is silent and records in real time ({Math.round(scene.duration)}s); keep this tab in front while it records. Add your voiceover in
              Instagram or your editor.
              {recordType?.ext === "webm" ? " This browser saves WebM; Chrome or Safari on a recent version save MP4." : ""}
              {spotlightTeam ? ` Spotlight: ${cleanTeamLabel(spotlightTeam.name)}.` : ""}
              {data ? ` Based on ${data.gamesCounted} games with play-by-play.` : ""}
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
