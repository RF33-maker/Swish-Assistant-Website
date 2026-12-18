import AppIntents
import SwiftUI
import UIKit
import WidgetKit

// The home-screen Team widget: a followed team's record, standing, last results,
// next games and, on the large size, the top performers of the last game.
//
// The app writes the teams you follow into the App Group (App/TeamWidgetPlugin.swift);
// the widget's Edit menu picks one of them, and the widget fetches that team's
// numbers from /api/public/widget/team (server/teamWidget.ts, shared/teamWidget.ts
// for the JSON). The last answer is kept, so a failed fetch shows the last known.

let teamWidgetGroup = "group.com.swishassistant.app"
private let teamsKey = "teamWidget.followedTeams"
private let apiKey = "teamWidget.apiBase"
private let productionAPI = "https://swishassistant.com"

// MARK: - The JSON

struct TWSide: Codable, Hashable {
    var name: String
    var code: String
    var logo: String?
    var score: Int?
    var record: String?
    var isUs: Bool
}

struct TWGame: Codable, Hashable, Identifiable {
    var gameKey: String
    var time: String?
    var state: String
    var isHome: Bool
    var competition: String?
    var home: TWSide
    var away: TWSide
    var result: String?
    var id: String { gameKey }
}

struct TWStanding: Codable, Hashable {
    var position: Int
    var of: Int
    var gamesBehind: Double
    var label: String
    var competition: String?
    var streak: String
}

struct TWPlayer: Codable, Hashable {
    var first: String
    var last: String
    var pts: Int
    var reb: Int
    var ast: Int
}

struct TWPerformers: Codable, Hashable {
    struct Opponent: Codable, Hashable { var code: String; var logo: String? }
    var gameKey: String
    var isHome: Bool
    var opponent: Opponent
    var players: [TWPlayer]
}

struct TWPayload: Codable, Hashable {
    struct Team: Codable, Hashable { var name: String; var code: String; var logo: String? }
    var team: Team
    var record: String?
    var form: String
    var standing: TWStanding?
    var last: [TWGame]
    var next: [TWGame]
    var performers: TWPerformers?
    var updatedAt: String
}

/// A team you follow, as the app saved it.
struct FollowedTeam: Codable, Hashable {
    var key: String
    var label: String
    var leagueId: String?
    var color: String?
    /// How the picker names it: "London Lions Women", "Gloucester City Kings".
    var title: String?

    /// The picker's value and label. A plain name, so the Edit menu never shows a raw key.
    var pickerName: String { title ?? label }
}

enum TeamWidgetStore {
    static var defaults: UserDefaults? { UserDefaults(suiteName: teamWidgetGroup) }

    static func followedTeams() -> [FollowedTeam] {
        guard let data = defaults?.data(forKey: teamsKey) else { return [] }
        return (try? JSONDecoder().decode([FollowedTeam].self, from: data)) ?? []
    }

    static var apiBase: String { defaults?.string(forKey: apiKey) ?? productionAPI }

    static func cached(_ key: String) -> TWPayload? {
        guard let data = defaults?.data(forKey: "teamWidget.payload.\(key)") else { return nil }
        return try? JSONDecoder().decode(TWPayload.self, from: data)
    }

    static func save(_ payload: TWPayload, for key: String) {
        if let data = try? JSONEncoder().encode(payload) { defaults?.set(data, forKey: "teamWidget.payload.\(key)") }
    }
}

// MARK: - Picking the team

/// The teams the user follows, offered by key with their display name.
/// A plain string parameter rather than an AppEntity: the system failed to
/// read a saved entity back ("not a registered AppEntity identifier"), so the
/// widget always fell back to the first team.
@available(iOS 17.0, *)
struct TeamOptions: DynamicOptionsProvider {
    func results() async throws -> ItemCollection<String> {
        ItemCollection {
            ItemSection(items: TeamWidgetStore.followedTeams().map {
                IntentItem($0.pickerName, title: "\($0.pickerName)")
            })
        }
    }

    func defaultResult() async -> String? {
        TeamWidgetStore.followedTeams().first?.pickerName
    }
}

@available(iOS 17.0, *)
struct SelectTeamIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Team"
    static var description = IntentDescription("Pick one of the teams you follow.")

    @Parameter(title: "Team", optionsProvider: TeamOptions())
    var team: String?
}

/// The refresh button: fetch again now.
@available(iOS 17.0, *)
struct RefreshTeamWidgetIntent: AppIntent {
    static var title: LocalizedStringResource = "Refresh team"
    static var isDiscoverable = false

    func perform() async throws -> some IntentResult {
        WidgetCenter.shared.reloadTimelines(ofKind: "TeamWidget")
        return .result()
    }
}

// MARK: - Timeline

struct TeamEntry: TimelineEntry {
    enum Kind { case team, noTeams, unavailable }
    var date: Date
    var kind: Kind
    var followed: FollowedTeam?
    var payload: TWPayload?
    /// Logos by URL, already drawn small.
    var logos: [String: UIImage] = [:]
    var isSample = false

    func logo(_ url: String?) -> UIImage? { url.flatMap { logos[$0] } }

    var teamColor: Color { Color(teamHex: followed?.color) ?? Color(red: 0.2, green: 0.25, blue: 0.33) }
}

@available(iOS 17.0, *)
struct TeamProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TeamEntry { .sample }

    func snapshot(for configuration: SelectTeamIntent, in context: Context) async -> TeamEntry {
        if context.isPreview, TeamWidgetStore.followedTeams().isEmpty { return .sample }
        return await entry(for: configuration, fast: context.isPreview)
    }

    func timeline(for configuration: SelectTeamIntent, in context: Context) async -> Timeline<TeamEntry> {
        let entry = await entry(for: configuration, fast: false)
        return Timeline(entries: [entry], policy: .after(nextRefresh(entry.payload)))
    }

    private func team(for configuration: SelectTeamIntent) -> FollowedTeam? {
        let teams = TeamWidgetStore.followedTeams()
        // Saved as the name the picker shows; older choices were saved as the key.
        if let id = configuration.team, let t = teams.first(where: { $0.pickerName == id }) ?? teams.first(where: { $0.key == id }) { return t }
        return teams.first
    }

    private func entry(for configuration: SelectTeamIntent, fast: Bool) async -> TeamEntry {
        guard let team = team(for: configuration) else { return TeamEntry(date: .now, kind: .noTeams) }
        var payload = await fetch(team)
        if let payload { TeamWidgetStore.save(payload, for: team.key) } else { payload = TeamWidgetStore.cached(team.key) }
        guard let payload else { return TeamEntry(date: .now, kind: .unavailable, followed: team) }
        let logos = await loadLogos(payload)
        return TeamEntry(date: .now, kind: .team, followed: team, payload: payload, logos: logos)
    }

    private func fetch(_ team: FollowedTeam) async -> TWPayload? {
        var parts = URLComponents(string: "\(TeamWidgetStore.apiBase)/api/public/widget/team")
        parts?.queryItems = [URLQueryItem(name: "team", value: team.label)] + (team.leagueId.map { [URLQueryItem(name: "league", value: $0)] } ?? [])
        guard let url = parts?.url else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 12)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(TWPayload.self, from: data)
    }

    private func loadLogos(_ p: TWPayload) async -> [String: UIImage] {
        var urls = Set<String>()
        if let l = p.team.logo { urls.insert(l) }
        for g in p.last + p.next { [g.home.logo, g.away.logo].compactMap { $0 }.forEach { urls.insert($0) } }
        if let l = p.performers?.opponent.logo { urls.insert(l) }
        return await withTaskGroup(of: (String, UIImage?).self) { group in
            for u in urls {
                group.addTask {
                    guard let url = URL(string: u), let (data, _) = try? await URLSession.shared.data(from: url),
                          let image = UIImage(data: data) else { return (u, nil) }
                    return (u, image.shrunk(to: 96))
                }
            }
            var out: [String: UIImage] = [:]
            for await (u, image) in group { if let image { out[u] = image } }
            return out
        }
    }

    /// Every 30 minutes; every 5 during a game; on the minute of tip-off; and when
    /// the last result stops being the hero (the widget turns into the next game's ticket).
    private func nextRefresh(_ p: TWPayload?) -> Date {
        let now = Date()
        guard let p else { return now.addingTimeInterval(15 * 60) }
        if p.next.contains(where: { $0.state == "live" }) { return now.addingTimeInterval(5 * 60) }
        var next = now.addingTimeInterval(30 * 60)
        if let tipReal = p.next.first.flatMap({ realTime($0.time) }) {
            if tipReal <= now { return now.addingTimeInterval(5 * 60) }
            next = min(next, tipReal.addingTimeInterval(60))
        }
        if let lastTip = p.last.first.flatMap({ realTime($0.time) }) {
            let flip = lastTip.addingTimeInterval(resultWindow + 60)
            if flip > now { next = min(next, flip) }
        }
        return next
    }
}

// MARK: - The widget

@available(iOS 17.0, *)
struct TeamWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "TeamWidget", intent: SelectTeamIntent.self, provider: TeamProvider()) { entry in
            TeamWidgetView(entry: entry)
        }
        .configurationDisplayName("Team")
        .description("Your team's record, standing, last result and next game.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline])
        .contentMarginsDisabled()
    }
}

// MARK: - Helpers

extension Color {
    init?(teamHex hex: String?) {
        guard var h = hex?.trimmingCharacters(in: .whitespaces), !h.isEmpty else { return nil }
        if h.hasPrefix("#") { h.removeFirst() }
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
        self = Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}

extension UIImage {
    func shrunk(to side: CGFloat) -> UIImage {
        let scale = min(1, side / max(size.width, size.height))
        guard scale < 1 else { return self }
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        return UIGraphicsImageRenderer(size: target).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

/// Tip-off as stored: the UK clock face, written as if it were UTC.
func wallClock(_ iso: String?) -> Date? {
    guard let iso else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    if let d = f.date(from: iso) { return d }
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.date(from: iso)
}

/// Tip-off as a real moment: matchtime is the UK clock written as UTC (see shared/matchTime).
func realTime(_ iso: String?) -> Date? {
    guard let face = wallClock(iso) else { return nil }
    return face.addingTimeInterval(-Double(londonOffset(at: face)))
}

func londonOffset(at date: Date) -> Int {
    TimeZone(identifier: "Europe/London")?.secondsFromGMT(for: date) ?? 0
}

/// "Today 19:30", "Tmrw 19:30", "Sat 19:30", "Sat 9 Jan" — read off the UK clock.
func tipLabel(_ iso: String?, short: Bool = false) -> String {
    guard let tip = wallClock(iso) else { return "TBC" }
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "UTC")!
    let nowFace = Date().addingTimeInterval(Double(londonOffset(at: Date())))
    let days = cal.dateComponents([.day], from: cal.startOfDay(for: nowFace), to: cal.startOfDay(for: tip)).day ?? 99
    let f = DateFormatter()
    f.timeZone = TimeZone(identifier: "UTC")
    f.locale = Locale(identifier: "en_GB")
    f.dateFormat = "HH:mm"
    let time = f.string(from: tip)
    switch days {
    case 0: return short ? time : "Today \(time)"
    case 1: return "Tmrw \(time)"
    case 2..<7:
        f.dateFormat = "EEE"
        return "\(f.string(from: tip)) \(time)"
    default:
        f.dateFormat = "EEE d MMM"
        return f.string(from: tip)
    }
}

/// "Sat 13 Dec" for a result.
func resultDate(_ iso: String?) -> String {
    guard let d = wallClock(iso) else { return "" }
    let f = DateFormatter()
    f.timeZone = TimeZone(identifier: "UTC")
    f.locale = Locale(identifier: "en_GB")
    f.dateFormat = "EEE d MMM"
    return f.string(from: d)
}

func ordinal(_ n: Int) -> String {
    let tens = n % 100
    if (11...13).contains(tens) { return "\(n)th" }
    switch n % 10 {
    case 1: return "\(n)st"
    case 2: return "\(n)nd"
    case 3: return "\(n)rd"
    default: return "\(n)th"
    }
}

func gamesBehind(_ gb: Double) -> String {
    if gb <= 0 { return "–" }
    return gb.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(gb)) : String(format: "%.1f", gb)
}

func teamURL(_ key: String?) -> URL? {
    guard let key, let encoded = key.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return URL(string: "swishassistant://preferences") }
    return URL(string: "swishassistant://team/\(encoded)")
}

// MARK: - Sample (widget gallery before you follow anyone)

extension TeamEntry {
    static var sample: TeamEntry {
        func side(_ name: String, _ code: String, _ score: Int?, _ record: String, us: Bool = false) -> TWSide {
            TWSide(name: name, code: code, logo: nil, score: score, record: record, isUs: us)
        }
        let iso = ISO8601DateFormatter()
        let tip = iso.string(from: Date().addingTimeInterval(26 * 3600))
        let tip2 = iso.string(from: Date().addingTimeInterval(4 * 86400))
        let payload = TWPayload(
            team: .init(name: "Your team", code: "YOU", logo: nil),
            record: "9-3",
            form: "WWLWW",
            standing: TWStanding(position: 2, of: 10, gamesBehind: 1, label: "League", competition: nil, streak: "W2"),
            last: [
                TWGame(gameKey: "s1", time: iso.string(from: Date().addingTimeInterval(-3 * 86400)), state: "final", isHome: false, competition: nil,
                       home: side("Hosts", "HOS", 81, "6-6"), away: side("Your team", "YOU", 88, "9-3", us: true), result: "W"),
                TWGame(gameKey: "s2", time: iso.string(from: Date().addingTimeInterval(-8 * 86400)), state: "final", isHome: true, competition: nil,
                       home: side("Your team", "YOU", 90, "8-3", us: true), away: side("Visitors", "VIS", 77, "4-8"), result: "W"),
            ],
            next: [
                TWGame(gameKey: "s3", time: tip, state: "upcoming", isHome: true, competition: nil,
                       home: side("Your team", "YOU", nil, "9-3", us: true), away: side("Rivals", "RIV", nil, "7-5"), result: nil),
                TWGame(gameKey: "s4", time: tip2, state: "upcoming", isHome: false, competition: nil,
                       home: side("Leaders", "LEA", nil, "10-2"), away: side("Your team", "YOU", nil, "9-3", us: true), result: nil),
            ],
            performers: TWPerformers(gameKey: "s1", isHome: false, opponent: .init(code: "HOS", logo: nil), players: [
                TWPlayer(first: "First", last: "Player", pts: 24, reb: 6, ast: 5),
                TWPlayer(first: "Second", last: "Player", pts: 18, reb: 11, ast: 2),
            ]),
            updatedAt: iso.string(from: Date())
        )
        return TeamEntry(date: .now, kind: .team, followed: FollowedTeam(key: "", label: "Your team", leagueId: nil, color: "#C2410C"), payload: payload, isSample: true)
    }
}
