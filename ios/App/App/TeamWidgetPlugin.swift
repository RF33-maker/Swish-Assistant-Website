import Foundation
import Capacitor
import WidgetKit
import PostHog

/// Hands the teams you follow to the home-screen Team widget.
///
/// The web code calls setTeams() whenever your follows load or change; the list
/// goes into the shared App Group, where the widget's "Team" picker reads it
/// (ios/App/GameActivity/TeamWidget.swift). The widget then fetches each team's
/// numbers from the site itself, so it stays current without the app open.
@objc(TeamWidgetPlugin)
public class TeamWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TeamWidgetPlugin"
    public let jsName = "TeamWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setTeams", returnType: CAPPluginReturnPromise),
    ]

    static let appGroup = "group.com.swishassistant.app"
    static let teamsKey = "teamWidget.followedTeams"
    static let apiKey = "teamWidget.apiBase"

    /// teams: [{ key, label, leagueId, color }] in follow order; apiBase: optional, for testing against a dev server.
    @objc func setTeams(_ call: CAPPluginCall) {
        guard let defaults = UserDefaults(suiteName: Self.appGroup) else {
            call.reject("App Group unavailable")
            return
        }
        let teams = (call.getArray("teams") as? [[String: Any]] ?? []).compactMap { t -> [String: String]? in
            guard let key = t["key"] as? String, let label = t["label"] as? String else { return nil }
            var out = ["key": key, "label": label]
            if let league = t["leagueId"] as? String { out["leagueId"] = league }
            if let color = t["color"] as? String { out["color"] = color }
            if let title = t["title"] as? String { out["title"] = title }
            return out
        }
        let data = try? JSONSerialization.data(withJSONObject: teams)
        let changed = defaults.data(forKey: Self.teamsKey) != data
        defaults.set(data, forKey: Self.teamsKey)
        if let api = call.getString("apiBase"), !api.isEmpty {
            defaults.set(api, forKey: Self.apiKey)
        } else {
            defaults.removeObject(forKey: Self.apiKey)
        }
        if changed {
            WidgetCenter.shared.reloadTimelines(ofKind: "TeamWidget")
            PostHogSDK.shared.capture("team_widget_teams_updated", properties: ["team_count": teams.count])
            PostHogSDK.shared.logger?.info("team widget teams updated", attributes: ["team_count": teams.count])
        }
        call.resolve(["count": teams.count])
    }
}
