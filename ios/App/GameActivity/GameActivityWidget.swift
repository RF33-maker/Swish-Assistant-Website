import ActivityKit
import SwiftUI
import WidgetKit

@main
struct GameActivityBundle: WidgetBundle {
    var body: some Widget {
        GameActivityWidget()
        if #available(iOS 17.0, *) {
            TeamWidget()
        }
    }
}

/// The site's orange, for the leading side and the live dot.
private let accent = Color(red: 0.96, green: 0.45, blue: 0.13)

struct GameActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: GameActivityAttributes.self) { context in
            ActivityCard(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color(hex: context.attributes.homeColor) ?? Color.black.opacity(0.75))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(gameURL(context.attributes.gameKey))
        } dynamicIsland: { context in
            let s = context.state
            let a = context.attributes
            return DynamicIsland {
                // Sports-app layout: a big logo at each side, the score and clock between.
                DynamicIslandExpandedRegion(.leading) {
                    IslandTeam(code: a.homeCode, logo: a.homeLogo)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    IslandTeam(code: a.awayCode, logo: a.awayLogo)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 4) {
                        HStack(spacing: 10) {
                            Text("\(s.homeScore)").font(.system(size: 34, weight: .bold)).monospacedDigit()
                                .foregroundStyle(s.homeScore > s.awayScore ? accent : .white)
                            Text("–").font(.title3).foregroundStyle(.secondary)
                            Text("\(s.awayScore)").font(.system(size: 34, weight: .bold)).monospacedDigit()
                                .foregroundStyle(s.awayScore > s.homeScore ? accent : .white)
                        }
                        .fixedSize()
                        GameClock(state: s)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 6) {
                        StatusLine(state: s, league: a.league)
                        if let play = s.lastPlay {
                            Text("· \(play)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    .padding(.top, 2)
                }
            } compactLeading: {
                HStack(spacing: 6) {
                    Logo(file: a.homeLogo, code: a.homeCode, size: 26)
                    Text("\(s.homeScore)").font(.callout.weight(.bold)).monospacedDigit()
                        .foregroundStyle(s.homeScore > s.awayScore ? accent : .white)
                }
            } compactTrailing: {
                HStack(spacing: 6) {
                    Text("\(s.awayScore)").font(.callout.weight(.bold)).monospacedDigit()
                        .foregroundStyle(s.awayScore > s.homeScore ? accent : .white)
                    Logo(file: a.awayLogo, code: a.awayCode, size: 26)
                }
            } minimal: {
                Text("\(s.homeScore)–\(s.awayScore)").font(.caption2.weight(.semibold)).monospacedDigit()
            }
            .widgetURL(gameURL(a.gameKey))
        }
        .withSmallCard()
    }
}

private extension WidgetConfiguration {
    /// Tells iOS there is a small card too, for the CarPlay dashboard and the Apple
    /// Watch Smart Stack. Without it they show the Dynamic Island's compact pieces.
    func withSmallCard() -> some WidgetConfiguration {
        if #available(iOS 18.0, *) {
            return supplementalActivityFamilies([.small])
        } else {
            return self
        }
    }
}

/// The lock screen card, or the small one where iOS asks for it.
private struct ActivityCard: View {
    let attributes: GameActivityAttributes
    let state: GameActivityAttributes.ContentState

    var body: some View {
        if #available(iOS 18.0, *) {
            SizedCard(attributes: attributes, state: state)
        } else {
            LockScreenView(attributes: attributes, state: state)
        }
    }
}

@available(iOS 18.0, *)
private struct SizedCard: View {
    @Environment(\.activityFamily) private var family
    let attributes: GameActivityAttributes
    let state: GameActivityAttributes.ContentState

    var body: some View {
        if family == .small {
            SmallCard(attributes: attributes, state: state)
        } else {
            LockScreenView(attributes: attributes, state: state)
        }
    }
}

/// A team's logo from the shared folder, or its code in a circle when there is none.
private struct Logo: View {
    let file: String?
    let code: String
    let size: CGFloat

    var body: some View {
        if let url = GameActivityLogos.url(file), let image = UIImage(contentsOfFile: url.path) {
            Image(uiImage: image).resizable().scaledToFit()
                .frame(width: size, height: size)
                .shadow(color: .black.opacity(0.35), radius: 2, y: 1)
        } else {
            Text(code.prefix(3)).font(.system(size: size * 0.32, weight: .bold))
                .frame(width: size, height: size)
                .background(Circle().fill(Color.white.opacity(0.15)))
        }
    }
}

private func gameURL(_ gameKey: String) -> URL? {
    URL(string: "swishassistant://game/\(gameKey)")
}

private struct LockScreenView: View {
    let attributes: GameActivityAttributes
    let state: GameActivityAttributes.ContentState

    var body: some View {
        VStack(spacing: 8) {
            StatusLine(state: state, league: attributes.league)
            HStack(alignment: .center) {
                Team(name: attributes.homeName, code: attributes.homeCode, logo: attributes.homeLogo, alignment: .leading)
                Spacer(minLength: 8)
                VStack(spacing: 4) {
                    HStack(spacing: 8) {
                        Text("\(state.homeScore)").font(.system(size: 34, weight: .bold)).monospacedDigit()
                            .foregroundStyle(.white.opacity(state.homeScore < state.awayScore ? 0.65 : 1))
                        Text("–").font(.title2).foregroundStyle(.white.opacity(0.6))
                        Text("\(state.awayScore)").font(.system(size: 34, weight: .bold)).monospacedDigit()
                            .foregroundStyle(.white.opacity(state.awayScore < state.homeScore ? 0.65 : 1))
                    }
                    GameClock(state: state, onColour: true)
                }
                // The scores never shrink: long team names give way instead.
                .fixedSize()
                .layoutPriority(1)
                Spacer(minLength: 8)
                Team(name: attributes.awayName, code: attributes.awayCode, logo: attributes.awayLogo, alignment: .trailing)
            }
            if let play = state.lastPlay {
                Text(play).font(.caption).foregroundStyle(.white.opacity(0.75)).lineLimit(1)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .foregroundStyle(.white)
        .background(TeamColours(home: attributes.homeColor, away: attributes.awayColor))
    }
}

/// The lock screen card cut down for a glance at the car's screen: logos, score and
/// clock on the team colours. No last play or full names, which are too small to read
/// there. Has to fit from 170 × 78 to 240 × 100 points, CarPlay's sizes.
private struct SmallCard: View {
    let attributes: GameActivityAttributes
    let state: GameActivityAttributes.ContentState

    var body: some View {
        // The roomy size, or a tighter one for narrow cars and three-digit scores.
        ViewThatFits(in: .horizontal) {
            row(logo: 40, points: 30, clock: 13)
            row(logo: 34, points: 24, clock: 12)
            row(logo: 28, points: 21, clock: 11)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(.white)
        .background(TeamColours(home: attributes.homeColor, away: attributes.awayColor))
    }

    private func row(logo: CGFloat, points: CGFloat, clock: CGFloat) -> some View {
        HStack(spacing: 0) {
            SmallTeam(code: attributes.homeCode, logo: attributes.homeLogo, size: logo)
            Spacer(minLength: 4)
            VStack(spacing: 3) {
                HStack(spacing: 4) {
                    score(state.homeScore, behind: state.homeScore < state.awayScore)
                    Text("–").fontWeight(.regular).foregroundStyle(.white.opacity(0.6))
                    score(state.awayScore, behind: state.awayScore < state.homeScore)
                }
                .font(.system(size: points, weight: .bold))
                HStack(spacing: 4) {
                    if state.status == "live" { Circle().fill(Color.red).frame(width: 6, height: 6) }
                    Text(state.period).fontWeight(.bold)
                    if state.status == "live", let time = state.clock {
                        Text(time).fontWeight(.semibold).monospacedDigit()
                    }
                }
                .font(.system(size: clock))
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Capsule().fill(Color.black.opacity(0.28)))
            }
            .fixedSize()
            Spacer(minLength: 4)
            SmallTeam(code: attributes.awayCode, logo: attributes.awayLogo, size: logo)
        }
    }

    private func score(_ points: Int, behind: Bool) -> some View {
        Text("\(points)").monospacedDigit().foregroundStyle(.white.opacity(behind ? 0.65 : 1))
    }
}

/// A logo with the code under it. With no logo, the code's circle says it already.
private struct SmallTeam: View {
    let code: String
    let logo: String?
    let size: CGFloat

    var body: some View {
        VStack(spacing: 2) {
            Logo(file: logo, code: code, size: size)
            if logo != nil {
                Text(code).font(.system(size: 11, weight: .bold)).lineLimit(1)
            }
        }
        .fixedSize()
    }
}

/// The game page's banner: home colour on the left blending into the away colour,
/// darkened towards the middle and the bottom so white text reads.
private struct TeamColours: View {
    let home: String?
    let away: String?

    var body: some View {
        let h = Color(hex: home) ?? Color(white: 0.16)
        let a = Color(hex: away) ?? Color(white: 0.10)
        ZStack {
            LinearGradient(stops: [.init(color: h, location: 0), .init(color: h, location: 0.22),
                                   .init(color: a, location: 0.78), .init(color: a, location: 1)],
                           startPoint: .leading, endPoint: .trailing)
            // The banner's fine dots: one faint white dot every 6 points.
            Image(uiImage: dotTile).resizable(resizingMode: .tile)
            RadialGradient(colors: [.black.opacity(0.34), .black.opacity(0.1), .clear],
                           center: .center, startRadius: 0, endRadius: 220)
            LinearGradient(colors: [.clear, .black.opacity(0.28)], startPoint: .center, endPoint: .bottom)
        }
    }
}

/// One 6 × 6 pt tile of the game page banner's dot pattern.
private let dotTile: UIImage = {
    let format = UIGraphicsImageRendererFormat()
    format.opaque = false
    return UIGraphicsImageRenderer(size: CGSize(width: 6, height: 6), format: format).image { ctx in
        UIColor.white.withAlphaComponent(0.14).setFill()
        ctx.cgContext.fillEllipse(in: CGRect(x: 2.25, y: 2.25, width: 1.5, height: 1.5))
    }
}()

private extension Color {
    /// "#rrggbb" → a colour; nil for anything else.
    init?(hex: String?) {
        guard var t = hex?.trimmingCharacters(in: .whitespaces), t.hasPrefix("#") else { return nil }
        t.removeFirst()
        guard t.count == 6, let v = UInt32(t, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

private struct Team: View {
    let name: String
    let code: String
    let logo: String?
    let alignment: HorizontalAlignment

    var body: some View {
        VStack(alignment: alignment, spacing: 2) {
            Logo(file: logo, code: code, size: 34)
            Text(code).font(.headline.weight(.bold))
            // One line, so both sides sit level whatever the name's length.
            Text(name).font(.caption2).foregroundStyle(.white.opacity(0.75)).lineLimit(1).minimumScaleFactor(0.75)
        }
        .frame(maxWidth: 100, alignment: alignment == .leading ? .leading : .trailing)
    }
}

/// One side of the expanded Dynamic Island: a big logo with the team's code under it.
private struct IslandTeam: View {
    let code: String
    let logo: String?

    var body: some View {
        VStack(spacing: 4) {
            Logo(file: logo, code: code, size: 52)
            Text(code).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 6)
        .padding(.top, 4)
    }
}

private struct SideScore: View {
    let code: String
    let logo: String?
    let score: Int
    let leading: Bool
    let alignment: HorizontalAlignment

    var body: some View {
        HStack(spacing: 8) {
            if alignment == .leading { Logo(file: logo, code: code, size: 30) }
            VStack(alignment: alignment, spacing: 0) {
                Text(code).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text("\(score)").font(.title.weight(.bold)).monospacedDigit().foregroundStyle(leading ? accent : .white)
            }
            if alignment == .trailing { Logo(file: logo, code: code, size: 30) }
        }
        .padding(.horizontal, 4)
    }
}

/// The quarter and clock under the score while it's on ("Q3  7:06"), the break or
/// result in its place otherwise ("Half time", "Final").
private struct GameClock: View {
    let state: GameActivityAttributes.ContentState
    /// On the team colours the clock is white; on the black Dynamic Island, orange.
    var onColour = false

    var body: some View {
        HStack(spacing: 6) {
            Text(state.period).font(.subheadline.weight(.bold))
            if state.status == "live", let clock = state.clock {
                Text(clock).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(onColour ? Color.white : accent)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background(Capsule().fill(onColour ? Color.black.opacity(0.28) : Color.white.opacity(0.12)))
        .foregroundStyle(state.status == "final" ? Color.white.opacity(0.85) : Color.white)
    }
}

private struct StatusLine: View {
    let state: GameActivityAttributes.ContentState
    let league: String?

    var body: some View {
        HStack(spacing: 6) {
            if state.status == "live" {
                Circle().fill(Color.red).frame(width: 6, height: 6)
            }
            Text(state.status == "live" ? (league.map { "\($0) · LIVE" } ?? "LIVE") : [league, state.period].compactMap { $0 }.joined(separator: " · "))
                .font(.caption.weight(.semibold))
                .monospacedDigit()
        }
        .foregroundStyle(state.status == "final" ? Color.secondary : Color.white)
    }
}
