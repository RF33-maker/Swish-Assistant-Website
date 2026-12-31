import UIKit
import Capacitor
import Photos

/// The app's web view. It exists to register the app's own plugins, which
/// live in this target rather than in an npm package.
class AppViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        // Until the page draws, show the phone's own background (black in dark
        // mode) rather than the web view's white, so the opening never flashes.
        // Once the app has a theme of its own, the screen follows that instead
        // (DevicePlugin.setAppearance): the page shrinks when the keyboard
        // opens, and what shows behind it must match the page, not the phone.
        view.backgroundColor = .systemBackground
        AppAppearance.applySaved(to: view)
        webView?.isOpaque = false
        webView?.backgroundColor = .clear
        webView?.scrollView.backgroundColor = .clear
        // The launch screen's hoop stays behind the page until the page's own
        // opening draws its hoop in the same spot (components/AppIntro.tsx),
        // so the hoop never blinks out between the two. Same image and fit as
        // LaunchScreen.storyboard. Gone once the opening has finished.
        let launch = UIImageView(image: UIImage(named: "Splash"))
        launch.contentMode = .scaleAspectFill
        launch.frame = view.bounds
        launch.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.insertSubview(launch, at: 0)
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
            UIView.animate(withDuration: 0.2, animations: { launch.alpha = 0 }) { _ in launch.removeFromSuperview() }
        }
        bridge?.registerPluginInstance(PhotosPlugin())
        bridge?.registerPluginInstance(DevicePlugin())
        bridge?.registerPluginInstance(LiveActivityPlugin())
        bridge?.registerPluginInstance(TeamWidgetPlugin())
    }

    // The window doesn't exist yet in capacitorDidLoad, so it gets last run's
    // theme here.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        AppAppearance.applySaved(to: view)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        clearWindowControls()
    }

    /// On an iPad the app can sit in a window, whose close and resize buttons
    /// float over its top left corner, right where every page has its back
    /// button. Growing the safe area by their height moves the pages (which
    /// already keep below it) clear of them. Nothing to clear in full screen.
    private func clearWindowControls() {
        guard #available(iOS 26.0, *), traitCollection.userInterfaceIdiom == .pad, let window = view.window else { return }
        // Measured on the window, whose safe area doesn't include what's added here.
        let clear = window.edgeInsets(for: .safeArea(cornerAdaptation: .vertical)).top
        let extra = max(0, clear - window.safeAreaInsets.top)
        if abs(additionalSafeAreaInsets.top - extra) > 0.5 { additionalSafeAreaInsets.top = extra }
    }
}

/// Saves an image straight into Photos. Add-only access is enough, so iOS
/// asks "allow adding photos" rather than for the whole library.
@objc(PhotosPlugin)
public class PhotosPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhotosPlugin"
    public let jsName = "Photos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise)
    ]

    @objc func saveImage(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"), let data = Data(base64Encoded: base64) else {
            call.reject("No image data")
            return
        }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                UsageReporting.count(.photosAccessDenied)
                call.reject("Photos access was not allowed", "DENIED")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }) { saved, error in
                if saved {
                    UsageReporting.count(.imageSavedToPhotos)
                    call.resolve()
                } else {
                    call.reject(error?.localizedDescription ?? "The image could not be saved")
                }
            }
        }
    }
}

/// Small things the web code can't find out for itself.
@objc(DevicePlugin)
public class DevicePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DevicePlugin"
    public let jsName = "Device"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pushEnvironment", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAppearance", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setUsage", returnType: CAPPluginReturnPromise)
    ]

    /// The app's own light or dark theme, which can differ from the phone's.
    /// The screen behind the page, the keyboard and the system sheets follow
    /// it, and it is kept for the next launch.
    @objc func setAppearance(_ call: CAPPluginCall) {
        let dark = call.getBool("dark") ?? false
        UserDefaults.standard.set(dark ? "dark" : "light", forKey: AppAppearance.key)
        DispatchQueue.main.async {
            if let view = self.bridge?.viewController?.view {
                AppAppearance.apply(dark: dark, to: view)
            }
            call.resolve()
        }
    }

    /// Whether they said yes to usage counts, and their account id when signed in.
    @objc func setUsage(_ call: CAPPluginCall) {
        let allowed = call.getBool("allowed") ?? false
        let person = call.getString("person")
        DispatchQueue.main.async {
            UsageReporting.set(allowed: allowed, person: person)
            call.resolve()
        }
    }

    /// Which Apple push service this build's device token belongs to: Xcode
    /// runs (Debug) use the sandbox, TestFlight and App Store builds production.
    @objc func pushEnvironment(_ call: CAPPluginCall) {
        #if DEBUG
        call.resolve(["environment": "development"])
        #else
        call.resolve(["environment": "production"])
        #endif
    }

    /// Opens the app's page in iPhone Settings, e.g. to turn notifications back on.
    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
            call.resolve()
        }
    }
}

/// Matches the native screen to the app's theme. The colours are the page's
/// own background (--ch-bg: #f5f6f8 and #08090b), so nothing shows at the edges. The
/// window matters most: it is what shows round the keyboard's corners and
/// under the page while the keyboard opens, and it is black by default.
enum AppAppearance {
    static let key = "appAppearance"

    static func apply(dark: Bool, to view: UIView) {
        let style: UIUserInterfaceStyle = dark ? .dark : .light
        let colour = dark
            ? UIColor(red: 8 / 255, green: 9 / 255, blue: 11 / 255, alpha: 1)
            : UIColor(red: 245 / 255, green: 246 / 255, blue: 248 / 255, alpha: 1)
        view.overrideUserInterfaceStyle = style
        view.backgroundColor = colour
        if let window = view.window {
            window.overrideUserInterfaceStyle = style
            window.backgroundColor = colour
        }
    }

    /// The theme from the last run, before the page has said which it is.
    static func applySaved(to view: UIView) {
        guard let saved = UserDefaults.standard.string(forKey: key) else { return }
        apply(dark: saved == "dark", to: view)
    }
}
