import UIKit
import Capacitor
import OSLog
import PostHog

// The PostHog project token is a public client-side key designed to ship in the app binary.
// It is embedded here because Archive/Release builds have no Xcode scheme environment.
// POSTHOG_PROJECT_TOKEN / POSTHOG_HOST scheme variables are only an optional local override.
private let posthogProjectToken: String? = "phc_nd6shdbwUkrtAzfT74TyC88WXKSKoKo2CqXks66oLzDa"
private let posthogHost = "https://eu.i.posthog.com"

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        Self.configurePostHog()
        return true
    }

    private static func configurePostHog() {
        let env = ProcessInfo.processInfo.environment
        let envToken = env["POSTHOG_PROJECT_TOKEN"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let token = (envToken?.isEmpty == false ? envToken : nil)
            ?? posthogProjectToken?.trimmingCharacters(in: .whitespacesAndNewlines)
        let envHost = env["POSTHOG_HOST"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let host = (envHost?.isEmpty == false ? envHost : nil) ?? posthogHost

        if let token = token, !token.isEmpty {
            let config = PostHogConfig(projectToken: token, host: host)
            config.captureApplicationLifecycleEvents = true
            config.errorTrackingConfig.autoCapture = true
            // PostHog Logs: only lines the app emits through PostHogSDK.shared.logger are exported.
            config.logs.serviceName = "swish-assistant-ios"
            #if DEBUG
            config.logs.environment = "development"
            config.debug = true
            #else
            config.logs.environment = "production"
            #endif
            PostHogSDK.shared.setup(config)
        } else {
            #if DEBUG
            Logger(subsystem: Bundle.main.bundleIdentifier ?? "App", category: "PostHog")
                .error("POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured")
            #endif
        }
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
