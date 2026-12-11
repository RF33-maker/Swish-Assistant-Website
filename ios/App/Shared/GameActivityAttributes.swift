import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// One game's Live Activity: the score on the lock screen and in the Dynamic Island.
/// The app starts it; the server keeps ContentState up to date through Apple's push
/// service (server/liveActivities.ts), so the names below must match the JSON there.
@available(iOS 16.1, *)
public struct GameActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var homeScore: Int
        public var awayScore: Int
        /// "Q3", "OT", "Half time", "Final", "Tip-off soon".
        public var period: String
        /// Time left in the period, "4:12", when the game is in play.
        public var clock: String?
        /// "scheduled", "live", "break" or "final".
        public var status: String
        /// The latest scoring play, e.g. "E. Reynolds II 3PT".
        public var lastPlay: String?

        public init(homeScore: Int, awayScore: Int, period: String, clock: String?, status: String, lastPlay: String?) {
            self.homeScore = homeScore
            self.awayScore = awayScore
            self.period = period
            self.clock = clock
            self.status = status
            self.lastPlay = lastPlay
        }
    }

    public var gameKey: String
    public var homeName: String
    public var awayName: String
    /// Short codes, "LEI".
    public var homeCode: String
    public var awayCode: String
    /// The competition's tag, "SLB".
    public var league: String?
    /// Logo files the app saved in the shared App Group folder (see GameActivityLogos), if any.
    public var homeLogo: String?
    public var awayLogo: String?
    /// The game page's banner colours, "#rrggbb".
    public var homeColor: String?
    public var awayColor: String?

    public init(gameKey: String, homeName: String, awayName: String, homeCode: String, awayCode: String, league: String?,
                homeLogo: String? = nil, awayLogo: String? = nil, homeColor: String? = nil, awayColor: String? = nil) {
        self.gameKey = gameKey
        self.homeName = homeName
        self.awayName = awayName
        self.homeCode = homeCode
        self.awayCode = awayCode
        self.league = league
        self.homeLogo = homeLogo
        self.awayLogo = awayLogo
        self.homeColor = homeColor
        self.awayColor = awayColor
    }
}
#endif

/// Team logos for Live Activities. A Live Activity can't download pictures, so
/// the app saves them in a folder it shares with the widget extension.
public enum GameActivityLogos {
    public static let appGroup = "group.com.swishassistant.app"

    public static var folder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent("LiveActivityLogos", isDirectory: true)
    }

    public static func url(_ name: String?) -> URL? {
        guard let name, !name.isEmpty else { return nil }
        return folder?.appendingPathComponent(name)
    }
}
