import UIKit
import Capacitor
import Photos

/// The app's web view. It exists to register the app's own plugins, which
/// live in this target rather than in an npm package.
class AppViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        // Until the page draws, show the phone's own background (black in dark
        // mode) rather than the web view's white, so the opening never flashes.
        view.backgroundColor = .systemBackground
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
                call.reject("Photos access was not allowed", "DENIED")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: data, options: nil)
            }) { saved, error in
                if saved {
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
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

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
