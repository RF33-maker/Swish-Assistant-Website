import Foundation
import Capacitor
import UIKit
import PostHog
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Starts and ends game Live Activities for the web code ("Follow live").
/// start() resolves with the activity's push token; the web code gives it to the
/// server, which then sends score updates straight to the lock screen. iOS can
/// change the token later, so each new one is also sent as a "token" event.
@objc(LiveActivityPlugin)
public class LiveActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveActivityPlugin"
    public let jsName = "LiveActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "active", returnType: CAPPluginReturnPromise),
    ]

    /// True on iOS 16.2 or later with Live Activities allowed for the app.
    @objc func isAvailable(_ call: CAPPluginCall) {
        if #available(iOS 16.2, *) {
            call.resolve(["available": ActivityAuthorizationInfo().areActivitiesEnabled])
        } else {
            call.resolve(["available": false])
        }
    }

    /// The game keys with a Live Activity running.
    @objc func active(_ call: CAPPluginCall) {
        if #available(iOS 16.2, *) {
            call.resolve(["gameKeys": Activity<GameActivityAttributes>.activities.map { $0.attributes.gameKey }])
        } else {
            call.resolve(["gameKeys": []])
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else {
            call.reject("Live Activities need iOS 16.2 or later", "UNAVAILABLE")
            return
        }
        guard let gameKey = call.getString("gameKey"),
              let homeName = call.getString("homeName"), let awayName = call.getString("awayName") else {
            call.reject("gameKey, homeName and awayName are needed")
            return
        }
        // One per game: following it again returns the running one's token.
        if let running = Activity<GameActivityAttributes>.activities.first(where: { $0.attributes.gameKey == gameKey }),
           let token = running.pushToken {
            call.resolve(["token": Self.hex(token), "gameKey": gameKey])
            return
        }
        Task {
            let homeLogo = await Self.saveLogo(call, side: "home", gameKey: gameKey)
            let awayLogo = await Self.saveLogo(call, side: "away", gameKey: gameKey)
            let attributes = GameActivityAttributes(
                gameKey: gameKey,
                homeName: homeName,
                awayName: awayName,
                homeCode: call.getString("homeCode") ?? String(homeName.prefix(3)).uppercased(),
                awayCode: call.getString("awayCode") ?? String(awayName.prefix(3)).uppercased(),
                league: call.getString("league"),
                homeLogo: homeLogo,
                awayLogo: awayLogo,
                homeColor: call.getString("homeColor"),
                awayColor: call.getString("awayColor")
            )
            self.request(call, gameKey: gameKey, attributes: attributes)
        }
    }

    @available(iOS 16.2, *)
    private func request(_ call: CAPPluginCall, gameKey: String, attributes: GameActivityAttributes) {
        let state = GameActivityAttributes.ContentState(
            homeScore: call.getInt("homeScore") ?? 0,
            awayScore: call.getInt("awayScore") ?? 0,
            period: call.getString("period") ?? "Tip-off soon",
            clock: call.getString("clock"),
            status: call.getString("status") ?? "scheduled",
            lastPlay: nil
        )
        do {
            let activity = try Activity.request(
                attributes: attributes,
                content: ActivityContent(state: state, staleDate: nil),
                pushType: .token
            )
            PostHogSDK.shared.capture("live_activity_started", properties: [
                "game_key": gameKey,
                "league": attributes.league ?? "",
                "game_status": state.status
            ])
            PostHogSDK.shared.logger?.info("live activity started", attributes: ["game_key": gameKey, "game_status": state.status])
            var answered = false
            Task {
                for await data in activity.pushTokenUpdates {
                    let token = Self.hex(data)
                    if !answered {
                        answered = true
                        call.resolve(["token": token, "gameKey": gameKey])
                    } else {
                        self.notifyListeners("token", data: ["token": token, "gameKey": gameKey])
                    }
                }
            }
        } catch {
            PostHogSDK.shared.capture("live_activity_start_failed", properties: ["game_key": gameKey])
            PostHogSDK.shared.logger?.error("live activity start failed", attributes: ["game_key": gameKey, "error_type": String(describing: type(of: error))])
            call.reject(error.localizedDescription, "START_FAILED")
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else {
            call.resolve()
            return
        }
        let gameKey = call.getString("gameKey")
        Task {
            var endedCount = 0
            for activity in Activity<GameActivityAttributes>.activities where gameKey == nil || activity.attributes.gameKey == gameKey {
                await activity.end(nil, dismissalPolicy: .immediate)
                endedCount += 1
            }
            if endedCount > 0 {
                PostHogSDK.shared.capture("live_activity_ended", properties: [
                    "game_key": gameKey ?? "all",
                    "ended_count": endedCount
                ])
            }
            call.resolve()
        }
    }

    /// Saves one side's logo in the shared folder and returns its file name. The web
    /// code sends it as PNG data ("homeLogo") when it can draw it, else its address
    /// ("homeLogoUrl"), which is downloaded here. Nil when there is none.
    private static func saveLogo(_ call: CAPPluginCall, side: String, gameKey: String) async -> String? {
        guard let folder = GameActivityLogos.folder else { return nil }
        var data: Data?
        if let b64 = call.getString("\(side)Logo"), let d = Data(base64Encoded: b64) {
            data = d
        } else if let link = call.getString("\(side)LogoUrl"), let url = URL(string: link), url.scheme == "https" {
            var req = URLRequest(url: url)
            req.timeoutInterval = 6
            data = try? await URLSession.shared.data(for: req).0
        }
        guard let data, let image = UIImage(data: data) else { return nil }
        // Small and square, as the widget draws it: 120 × 120, the logo fitted inside.
        let side120: CGFloat = 120
        let scale = min(side120 / max(image.size.width, 1), side120 / max(image.size.height, 1))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let png = UIGraphicsImageRenderer(size: CGSize(width: side120, height: side120), format: format).pngData { _ in
            image.draw(in: CGRect(x: (side120 - size.width) / 2, y: (side120 - size.height) / 2, width: size.width, height: size.height))
        }
        let name = "\(gameKey)-\(side).png"
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try png.write(to: folder.appendingPathComponent(name), options: .atomic)
            return name
        } catch {
            return nil
        }
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
