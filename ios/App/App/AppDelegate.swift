import UIKit
import Capacitor
import PostHog

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        UsageReporting.startIfAllowed()
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    // Push: hand the device token (or the failure) to the Capacitor push plugin.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// Crash reports and a few counts from the phone's own side of the app, sent
/// to the same analytics project as the page's (client/src/lib/usage.ts).
///
/// Nothing starts until the person has said yes. The page asks, and passes the
/// answer on through DevicePlugin.setUsage; it is kept here so a crash is
/// reported at the next launch. What is sent: docs/usage-analytics.md.
enum UsageReporting {
    enum Event: String, CaseIterable {
        case liveActivityStarted = "live_activity_started"
        case liveActivityStartFailed = "live_activity_start_failed"
        case liveActivityEnded = "live_activity_ended"
        case teamWidgetTeamsUpdated = "team_widget_teams_updated"
        case imageSavedToPhotos = "image_saved_to_photos"
        case photosAccessDenied = "photos_access_denied"
    }

    private static let allowedKey = "usageAllowed"
    private static let personKey = "usagePerson"
    private static let forgetKey = "usageForget"
    // Public by design: it can only send events.
    private static let projectToken = "phc_nd6shdbwUkrtAzfT74TyC88WXKSKoKo2CqXks66oLzDa"
    private static let host = "https://eu.i.posthog.com"

    /// At launch, from the answer given in an earlier run.
    static func startIfAllowed() {
        if UserDefaults.standard.bool(forKey: allowedKey) { start() }
    }

    /// The person's answer, and who is signed in (their account id) or nil. Main thread only.
    static func set(allowed: Bool, person: String?) {
        let defaults = UserDefaults.standard
        let posthog = PostHogSDK.shared
        guard allowed else {
            if defaults.bool(forKey: allowedKey) { defaults.set(true, forKey: forgetKey) }
            defaults.set(false, forKey: allowedKey)
            defaults.removeObject(forKey: personKey)
            posthog.optOut()
            posthog.close()
            // Not reset(): it asks the server for settings under a new id, and
            // nothing may be sent now. A later yes starts with it instead.
            return
        }
        defaults.set(true, forKey: allowedKey)
        start()
        if defaults.bool(forKey: forgetKey) {
            posthog.reset()
            defaults.removeObject(forKey: forgetKey)
        }
        // The same id as the page uses, so deleting the account deletes these too.
        let before = defaults.string(forKey: personKey)
        guard before != person else { return }
        if before != nil { posthog.reset() }
        if let person {
            posthog.identify(person)
            defaults.set(person, forKey: personKey)
        } else {
            defaults.removeObject(forKey: personKey)
        }
    }

    /// Counts one thing. Does nothing without their yes.
    static func count(_ event: Event, _ properties: [String: Any] = [:]) {
        guard UserDefaults.standard.bool(forKey: allowedKey) else { return }
        PostHogSDK.shared.capture(event.rawValue, properties: properties)
    }

    private static func start() {
        let posthog = PostHogSDK.shared
        let config = PostHogConfig(projectToken: projectToken, host: host)
        config.errorTrackingConfig.autoCapture = true
        // Everything else the library would collect by itself is off. The push
        // ones matter most: they would send alert text and the phone's push token.
        config.captureApplicationLifecycleEvents = false
        config.captureScreenViews = false
        config.captureElementInteractions = false
        config.capturePushNotificationSubscriptions = false
        config.capturePushNotificationOpened = false
        config.enableSwizzling = false
        config.preloadFeatureFlags = false
        config.sendFeatureFlagEvent = false
        config.disableGeoIp = true
        let expected = Set(Event.allCases.map(\.rawValue) + ["$exception", "$identify"])
        config.setBeforeSend({ event in
            guard expected.contains(event.event) else { return nil }
            // No network address kept, as on the page.
            event.properties["$ip"] = "0.0.0.0"
            // Only what helps find a fault: app version, iPhone model, iOS version.
            for extra in ["$device_name", "$timezone", "$locale", "$app_language", "$network_wifi", "$network_cellular"] {
                event.properties.removeValue(forKey: extra)
            }
            return event
        })
        posthog.setup(config)
        // A "no" from before is remembered by the library as well.
        if posthog.isOptOut() { posthog.optIn() }
    }
}
