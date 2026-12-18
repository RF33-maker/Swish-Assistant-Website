import AppIntents
import SwiftUI
import WidgetKit

// The Team widget's look. Two faces, picked by where the team is in its week:
//
//  • Scoreline: while a game is live and for two days after a result, the score
//    is the hero, logo against logo, winner bright and loser dimmed.
//  • Ticket: the rest of the time, the next game as a match ticket, the team's
//    record on the stub.
//
// Ink background with a soft glow of the team colour, no hard panels or boxes.
// Team logos everywhere a team is named. The site's orange only for what needs
// a glance (tip-off time, live).

private let ink = Color(red: 0.063, green: 0.067, blue: 0.075)
private let orange = Color(red: 0.96, green: 0.45, blue: 0.13)
private let dim = Color.white.opacity(0.6)
private let faint = Color.white.opacity(0.36)
private let hair = Color.white.opacity(0.14)

enum TeamMode {
    case scoreline(TWGame)
    case ticket(TWGame)
    case empty
}

/// Live, or within two days of the last result: the score. Otherwise the next game.
func teamMode(_ p: TWPayload, at now: Date) -> TeamMode {
    if let live = p.next.first(where: { $0.state == "live" }) { return .scoreline(live) }
    if let last = p.last.first, let tip = realTime(last.time), now.timeIntervalSince(tip) < resultWindow { return .scoreline(last) }
    if let next = p.next.first { return .ticket(next) }
    if let last = p.last.first { return .scoreline(last) }
    return .empty
}

/// How long a result stays the hero, counted from tip-off (about 2 days after the final buzzer).
let resultWindow: TimeInterval = 50 * 3600

private func us(_ g: TWGame) -> TWSide { g.home.isUs ? g.home : g.away }
private func them(_ g: TWGame) -> TWSide { g.home.isUs ? g.away : g.home }
private func vs(_ g: TWGame) -> String { g.isHome ? "v" : "at" }
private func rec(_ s: String?) -> String { (s ?? "0-0").replacingOccurrences(of: "-", with: "–") }
private func gameURL(_ g: TWGame) -> URL { URL(string: "swishassistant://game/\(g.gameKey)")! }
private func standingLine(_ s: TWStanding?) -> String? { s.map { "\(ordinal($0.position)) \($0.label)" } }

@available(iOS 17.0, *)
struct TeamWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TeamEntry

    var body: some View {
        Group {
            switch entry.kind {
            case .noTeams: EmptyState(text: "Follow a team in Swish to see it here.")
            case .unavailable: EmptyState(text: "Couldn't load \(entry.followed?.label ?? "your team") just now.", refresh: true)
            case .team:
                if let p = entry.payload {
                    let mode = teamMode(p, at: entry.date)
                    switch family {
                    case .systemSmall: SmallTeam(entry: entry, p: p, mode: mode)
                    case .systemMedium: MediumTeam(entry: entry, p: p, mode: mode)
                    case .systemLarge: LargeTeam(entry: entry, p: p, mode: mode)
                    case .accessoryRectangular: RectangularTeam(p: p)
                    case .accessoryInline: Text(inlineText(p))
                    default: SmallTeam(entry: entry, p: p, mode: mode)
                    }
                }
            }
        }
        .widgetURL(teamURL(entry.followed?.key.isEmpty == false ? entry.followed?.key : nil))
        .containerBackground(for: .widget) {
            if family == .accessoryRectangular || family == .accessoryInline { Color.clear } else { Backdrop(color: entry.teamColor) }
        }
    }

    private func inlineText(_ p: TWPayload) -> String {
        var s = "\(p.team.code) \(p.record ?? "")"
        if let n = p.next.first {
            s += n.state == "live" ? " · Live v \(them(n).code)" : " · \(tipLabel(n.time)) \(vs(n)) \(them(n).code)"
        }
        return s
    }
}

// MARK: - Pieces

/// Ink with the team colour glowing in from the top corner.
private struct Backdrop: View {
    let color: Color
    var body: some View {
        ZStack {
            ink
            RadialGradient(colors: [color.opacity(0.5), color.opacity(0)], center: .topLeading, startRadius: 0, endRadius: 260)
        }
    }
}

private struct Logo: View {
    let image: UIImage?
    let code: String
    var size: CGFloat = 18

    var body: some View {
        if let image {
            Image(uiImage: image).resizable().interpolation(.high).scaledToFit().frame(width: size, height: size)
        } else {
            Text(code.prefix(3)).font(.system(size: size * 0.34, weight: .bold)).foregroundStyle(.white.opacity(0.8))
                .lineLimit(1).minimumScaleFactor(0.5).padding(.horizontal, 1)
                .frame(width: size, height: size).background(Circle().fill(.white.opacity(0.12)))
        }
    }
}

@available(iOS 17.0, *)
private struct RefreshButton: View {
    var body: some View {
        Button(intent: RefreshTeamWidgetIntent()) {
            Image(systemName: "arrow.clockwise").font(.system(size: 9, weight: .semibold)).foregroundStyle(dim)
                .frame(width: 20, height: 20).background(Circle().fill(.white.opacity(0.08)))
        }
        .buttonStyle(.plain)
    }
}

/// The Swish hoop, small, so the widget reads as ours at a glance.
private struct SwishMark: View {
    var size: CGFloat = 13
    var body: some View {
        Image("SwishMark").resizable().interpolation(.high).scaledToFit().frame(width: size, height: size)
            .accessibilityLabel("Swish Assistant")
    }
}

/// Top-right corner: the mark, then refresh.
@available(iOS 17.0, *)
private struct CornerControls: View {
    var body: some View {
        HStack(spacing: 5) {
            SwishMark()
            RefreshButton()
        }
    }
}

/// Last five as dots: a win filled, a loss hollow.
private struct FormDots: View {
    let form: String
    var size: CGFloat = 6
    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(form.suffix(5).enumerated()), id: \.offset) { _, c in
                Circle().fill(c == "W" ? Color.white : .clear)
                    .overlay(Circle().stroke(.white.opacity(c == "W" ? 0 : 0.45), lineWidth: 1))
                    .frame(width: size, height: size)
            }
        }
    }
}

private struct DashLine: Shape {
    var vertical = true
    func path(in r: CGRect) -> Path {
        var p = Path()
        if vertical {
            p.move(to: CGPoint(x: r.midX, y: r.minY)); p.addLine(to: CGPoint(x: r.midX, y: r.maxY))
        } else {
            p.move(to: CGPoint(x: r.minX, y: r.midY)); p.addLine(to: CGPoint(x: r.maxX, y: r.midY))
        }
        return p
    }
}

private struct Perforation: View {
    var vertical = true
    var body: some View {
        DashLine(vertical: vertical).stroke(hair, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
            .frame(width: vertical ? 1 : nil, height: vertical ? nil : 1)
    }
}

/// "Live" in orange, or "Final · W".
private struct StatusTag: View {
    let game: TWGame
    var body: some View {
        if game.state == "live" {
            HStack(spacing: 4) {
                Circle().fill(orange).frame(width: 5, height: 5)
                Text("Live").font(.system(size: 10, weight: .semibold)).foregroundStyle(orange)
            }
        } else {
            HStack(spacing: 4) {
                Text("Final").font(.system(size: 10, weight: .medium)).foregroundStyle(faint)
                if let r = game.result { Text(r).font(.system(size: 10, weight: .bold)).foregroundStyle(r == "W" ? .white : dim) }
            }
        }
    }
}

/// Is this side the bright one: the winner once final, the leader (or level) while live.
private func bright(_ g: TWGame, home: Bool) -> Bool {
    let h = g.home.score ?? 0, a = g.away.score ?? 0
    return home ? h >= a : a >= h
}

/// Logo, score, dash, score, logo.
private struct BigScore: View {
    let game: TWGame
    let entry: TeamEntry
    var logo: CGFloat = 34
    var digits: CGFloat = 32

    private func team(_ s: TWSide) -> some View {
        VStack(spacing: 3) {
            Logo(image: entry.logo(s.logo), code: s.code, size: logo)
            Text(s.code).font(.system(size: 9, weight: .semibold)).foregroundStyle(s.isUs ? .white : dim).lineLimit(1)
        }
        .frame(width: logo + 12)
    }

    private func score(_ v: Int?, on: Bool) -> some View {
        Text(v.map(String.init) ?? "–").font(.system(size: digits, weight: on ? .semibold : .light).monospacedDigit())
            .foregroundStyle(on ? .white : dim).lineLimit(1).minimumScaleFactor(0.6)
    }

    var body: some View {
        HStack(spacing: 6) {
            team(game.home)
            Spacer(minLength: 2)
            score(game.home.score, on: bright(game, home: true))
            Text("–").font(.system(size: digits * 0.55, weight: .ultraLight)).foregroundStyle(faint)
            score(game.away.score, on: bright(game, home: false))
            Spacer(minLength: 2)
            team(game.away)
        }
    }
}

/// One slim line in a list: opponent logo and code, then the score or the tip-off.
private struct GameLine: View {
    let game: TWGame
    let entry: TeamEntry

    var body: some View {
        let t = them(game), u = us(game)
        HStack(spacing: 5) {
            Text(vs(game)).font(.system(size: 10, weight: .medium)).foregroundStyle(faint).frame(width: 12, alignment: .leading)
            Logo(image: entry.logo(t.logo), code: t.code, size: 16)
            Text(t.code).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
            Spacer(minLength: 4)
            switch game.state {
            case "final":
                Text(game.result ?? "").font(.system(size: 10, weight: .bold)).foregroundStyle(game.result == "W" ? .white : dim)
                Text("\(u.score ?? 0)–\(t.score ?? 0)").font(.system(size: 12, weight: .medium).monospacedDigit()).foregroundStyle(dim)
            case "live":
                Text("Live \(u.score ?? 0)–\(t.score ?? 0)").font(.system(size: 11, weight: .semibold).monospacedDigit()).foregroundStyle(orange)
            default:
                Text(tipLabel(game.time)).font(.system(size: 11, weight: .semibold)).foregroundStyle(orange).lineLimit(1)
            }
        }
    }
}

private struct SectionLabel: View {
    let text: String
    var body: some View { Text(text).font(.system(size: 10, weight: .medium)).foregroundStyle(faint) }
}

@available(iOS 17.0, *)
private struct EmptyState: View {
    let text: String
    var refresh = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                HStack(spacing: 5) {
                    SwishMark(size: 16)
                    Text("Swish").font(.system(size: 13, weight: .bold)).foregroundStyle(orange)
                }
                Spacer()
                if refresh { RefreshButton() }
            }
            Spacer()
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(.white)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Small

@available(iOS 17.0, *)
private struct SmallTeam: View {
    let entry: TeamEntry
    let p: TWPayload
    let mode: TeamMode

    var body: some View {
        Group {
            switch mode {
            case .scoreline(let g): scoreline(g)
            case .ticket(let g): ticket(g)
            case .empty: header(nil)
            }
        }
        .padding(13)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func header(_ g: TWGame?) -> some View {
        HStack(spacing: 5) {
            if let g { StatusTag(game: g) } else { Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 22) }
            Spacer(minLength: 0)
            CornerControls()
        }
    }

    private func row(_ g: TWGame, _ s: TWSide, home: Bool) -> some View {
        let on = bright(g, home: home)
        return HStack(spacing: 6) {
            Logo(image: entry.logo(s.logo), code: s.code, size: 24)
            Text(s.code).font(.system(size: 12, weight: .semibold)).foregroundStyle(on ? .white : dim).lineLimit(1)
            Spacer(minLength: 2)
            Text(s.score.map(String.init) ?? "–").font(.system(size: 22, weight: on ? .semibold : .light).monospacedDigit())
                .foregroundStyle(on ? .white : dim)
        }
    }

    private func scoreline(_ g: TWGame) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header(g)
            Spacer(minLength: 4)
            row(g, g.home, home: true)
            row(g, g.away, home: false).padding(.top, 4)
            Spacer(minLength: 4)
            Text([rec(p.record), standingLine(p.standing)].compactMap { $0 }.joined(separator: " · "))
                .font(.system(size: 10, weight: .medium)).foregroundStyle(dim).lineLimit(1).minimumScaleFactor(0.8)
        }
    }

    private func ticket(_ g: TWGame) -> some View {
        let t = them(g)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 26)
                Text(vs(g)).font(.system(size: 11, weight: .medium)).foregroundStyle(faint)
                Logo(image: entry.logo(t.logo), code: t.code, size: 26)
                Spacer(minLength: 0)
                CornerControls()
            }
            Spacer(minLength: 4)
            Text(t.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                .lineLimit(2).minimumScaleFactor(0.75)
            Spacer(minLength: 6)
            Perforation(vertical: false)
            HStack {
                Text(tipLabel(g.time)).font(.system(size: 12, weight: .semibold)).foregroundStyle(orange).lineLimit(1)
                Spacer(minLength: 2)
                Text(rec(p.record)).font(.system(size: 10, weight: .medium).monospacedDigit()).foregroundStyle(faint)
            }
            .padding(.top, 7)
        }
    }
}

// MARK: - Medium

@available(iOS 17.0, *)
private struct MediumTeam: View {
    let entry: TeamEntry
    let p: TWPayload
    let mode: TeamMode

    var body: some View {
        switch mode {
        case .scoreline(let g): scoreline(g)
        case .ticket(let g): ticket(g)
        case .empty: ticketStub().padding(14).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    // Scoreline: team line on top, the score in the middle, the next game underneath.
    private func scoreline(_ g: TWGame) -> some View {
        let next = p.next.first { $0.gameKey != g.gameKey }
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text([p.team.name, rec(p.record), standingLine(p.standing)].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(dim).lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 4)
                StatusTag(game: g)
                CornerControls()
            }
            Spacer(minLength: 4)
            Link(destination: gameURL(g)) { BigScore(game: g, entry: entry, logo: 36, digits: 34) }
            Spacer(minLength: 4)
            HStack(spacing: 5) {
                Text(g.state == "live" ? (g.competition ?? "") : [resultDate(g.time), g.competition].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 10, weight: .medium)).foregroundStyle(faint).lineLimit(1)
                Spacer(minLength: 4)
                if let n = next {
                    Text("Next \(vs(n))").font(.system(size: 10, weight: .medium)).foregroundStyle(faint)
                    Logo(image: entry.logo(them(n).logo), code: them(n).code, size: 14)
                    Text(tipLabel(n.time)).font(.system(size: 10, weight: .semibold)).foregroundStyle(orange).lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
    }

    // Ticket: record on the stub, the next game on the ticket.
    private func ticket(_ g: TWGame) -> some View {
        let t = them(g)
        return HStack(spacing: 0) {
            ticketStub()
                .padding(14)
                .frame(width: 112, alignment: .leading)
                .frame(maxHeight: .infinity, alignment: .topLeading)
            Perforation().padding(.vertical, 12)
            Link(destination: gameURL(g)) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 4) {
                        SectionLabel(text: ["Next game", g.competition].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
                        Spacer(minLength: 2)
                        CornerControls()
                    }
                    Spacer(minLength: 2)
                    HStack(spacing: 8) {
                        Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 28)
                        Text(vs(g)).font(.system(size: 12, weight: .medium)).foregroundStyle(faint)
                        Logo(image: entry.logo(t.logo), code: t.code, size: 28)
                    }
                    Spacer(minLength: 4)
                    Text(t.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    Spacer(minLength: 4)
                    HStack {
                        Text(tipLabel(g.time)).font(.system(size: 13, weight: .semibold)).foregroundStyle(orange).lineLimit(1)
                        Spacer(minLength: 4)
                        if let r = t.record { Text("\(t.code) \(rec(r))").font(.system(size: 10, weight: .medium).monospacedDigit()).foregroundStyle(faint) }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
            }
        }
    }

    private func ticketStub() -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 30)
            Spacer(minLength: 4)
            Text(rec(p.record)).font(.system(size: 26, weight: .light).monospacedDigit()).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
            if let s = p.standing {
                Text("\(ordinal(s.position)) · \(s.label)").font(.system(size: 10, weight: .medium)).foregroundStyle(dim).lineLimit(1).minimumScaleFactor(0.8)
                if s.position > 1 { Text("\(gamesBehind(s.gamesBehind)) back").font(.system(size: 10, weight: .medium)).foregroundStyle(faint) }
            }
            Spacer(minLength: 6)
            if !p.form.isEmpty { FormDots(form: p.form) }
        }
    }
}

// MARK: - Large

@available(iOS 17.0, *)
private struct LargeTeam: View {
    let entry: TeamEntry
    let p: TWPayload
    let mode: TeamMode

    private var heroKey: String? {
        switch mode { case .scoreline(let g), .ticket(let g): return g.gameKey; case .empty: return nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            hero.padding(.vertical, 12)
            Rectangle().fill(hair).frame(height: 0.5)
            HStack(alignment: .top, spacing: 16) {
                list("Results", p.last.filter { $0.gameKey != heroKey }, empty: "None yet")
                list("Up next", p.next.filter { $0.gameKey != heroKey }, empty: "Not scheduled")
            }
            .padding(.vertical, 11)
            if let perf = p.performers, !perf.players.isEmpty {
                Rectangle().fill(hair).frame(height: 0.5)
                performers(perf).padding(.top, 10)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
    }

    private var header: some View {
        HStack(spacing: 9) {
            Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(p.team.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                Text(headerLine).font(.system(size: 10, weight: .medium)).foregroundStyle(dim).lineLimit(1).minimumScaleFactor(0.8)
            }
            Spacer(minLength: 4)
            if !p.form.isEmpty { FormDots(form: p.form) }
            CornerControls()
        }
    }

    private var headerLine: String {
        var parts = [rec(p.record)]
        if let s = p.standing {
            parts.append("\(ordinal(s.position)) in \(s.label)")
            if s.position > 1 { parts.append("\(gamesBehind(s.gamesBehind)) back") }
        }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private var hero: some View {
        switch mode {
        case .scoreline(let g):
            Link(destination: gameURL(g)) {
                VStack(spacing: 8) {
                    HStack {
                        StatusTag(game: g)
                        Spacer()
                        Text(g.state == "live" ? (g.competition ?? "") : [resultDate(g.time), g.competition].compactMap { $0 }.joined(separator: " · "))
                            .font(.system(size: 10, weight: .medium)).foregroundStyle(faint).lineLimit(1)
                    }
                    BigScore(game: g, entry: entry, logo: 46, digits: 42)
                }
            }
        case .ticket(let g):
            let t = them(g)
            Link(destination: gameURL(g)) {
                HStack(spacing: 14) {
                    HStack(spacing: 8) {
                        Logo(image: entry.logo(p.team.logo), code: p.team.code, size: 40)
                        Text(vs(g)).font(.system(size: 13, weight: .medium)).foregroundStyle(faint)
                        Logo(image: entry.logo(t.logo), code: t.code, size: 40)
                    }
                    Perforation().frame(height: 56)
                    VStack(alignment: .leading, spacing: 3) {
                        SectionLabel(text: ["Next game", g.competition].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
                        Text(t.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                        HStack(spacing: 6) {
                            Text(tipLabel(g.time)).font(.system(size: 13, weight: .semibold)).foregroundStyle(orange).lineLimit(1)
                            if let r = t.record { Text("\(t.code) \(rec(r))").font(.system(size: 10, weight: .medium).monospacedDigit()).foregroundStyle(faint) }
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
        case .empty:
            Text("No games yet").font(.system(size: 12, weight: .medium)).foregroundStyle(dim)
        }
    }

    @ViewBuilder private func list(_ title: String, _ games: [TWGame], empty: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: title)
            if games.isEmpty { Text(empty).font(.system(size: 11, weight: .medium)).foregroundStyle(dim) }
            ForEach(games.prefix(2)) { g in
                Link(destination: gameURL(g)) { GameLine(game: g, entry: entry) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func performers(_ perf: TWPerformers) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 5) {
                SectionLabel(text: "Top performers")
                Spacer()
                Text(perf.isHome ? "v" : "at").font(.system(size: 10, weight: .medium)).foregroundStyle(faint)
                Logo(image: entry.logo(perf.opponent.logo), code: perf.opponent.code, size: 14)
                Text(perf.opponent.code).font(.system(size: 10, weight: .medium)).foregroundStyle(dim)
            }
            ForEach(Array(perf.players.prefix(2).enumerated()), id: \.offset) { _, pl in
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 0) {
                        if !pl.first.isEmpty { Text(pl.first).font(.system(size: 9, weight: .medium)).foregroundStyle(dim).lineLimit(1) }
                        Text(pl.last).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    Spacer(minLength: 6)
                    stat(pl.pts, "PTS")
                    stat(pl.reb, "REB")
                    stat(pl.ast, "AST")
                }
            }
        }
    }

    private func stat(_ v: Int, _ c: String) -> some View {
        VStack(spacing: 0) {
            Text("\(v)").font(.system(size: 15, weight: .semibold).monospacedDigit()).foregroundStyle(.white)
            Text(c).font(.system(size: 8, weight: .medium)).foregroundStyle(faint)
        }
        .frame(width: 36)
    }
}

// MARK: - Lock screen

@available(iOS 17.0, *)
private struct RectangularTeam: View {
    let p: TWPayload

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(p.team.code) \(p.record ?? "")\(p.standing.map { " · \(ordinal($0.position)) \($0.label)" } ?? "")")
                .font(.system(size: 14, weight: .heavy)).lineLimit(1).minimumScaleFactor(0.8)
            if let l = p.last.first {
                Text("\(l.result ?? "") \(us(l).score ?? 0)-\(them(l).score ?? 0) \(vs(l)) \(them(l).code)").font(.system(size: 12, weight: .medium)).lineLimit(1)
            }
            if let n = p.next.first {
                Text(n.state == "live" ? "Live v \(them(n).code)" : "\(tipLabel(n.time)) \(vs(n)) \(them(n).code)").font(.system(size: 12, weight: .medium)).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
