import UIKit
import UserNotifications

/// Puts the picture on a game alert: the team's logo.
/// The server sends its address as `image` with `mutable-content: 1`; this
/// downloads it as the alert arrives. If there is no picture, or it can't be
/// fetched in time, the alert shows as it came, without one.
final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?
    private var delivered = false
    private let lock = NSLock()

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        self.content = content

        guard let link = request.content.userInfo["image"] as? String,
              let url = URL(string: link), url.scheme == "https" else {
            deliver()
            return
        }

        let task = URLSession.shared.downloadTask(with: url) { [weak self] location, response, _ in
            guard let self else { return }
            if let location, let attachment = Self.attachment(from: location, response: response, url: url) {
                self.content?.attachments = [attachment]
            }
            self.deliver()
        }
        task.resume()
    }

    /// iOS gives an extension about 30 seconds; show the alert without the picture.
    override func serviceExtensionTimeWillExpire() {
        deliver()
    }

    private func deliver() {
        lock.lock()
        defer { lock.unlock() }
        guard !delivered, let contentHandler, let content else { return }
        delivered = true
        contentHandler(content)
    }

    /// The downloaded file, renamed with an image extension so iOS knows what it is.
    private static func attachment(from location: URL, response: URLResponse?, url: URL) -> UNNotificationAttachment? {
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) { return nil }
        let ext: String
        switch response?.mimeType?.lowercased() {
        case "image/png": ext = "png"
        case "image/jpeg", "image/jpg": ext = "jpg"
        case "image/gif": ext = "gif"
        case "image/webp": ext = "webp"
        default:
            let fromUrl = url.pathExtension.lowercased()
            guard ["png", "jpg", "jpeg", "gif", "webp"].contains(fromUrl) else { return nil }
            ext = fromUrl
        }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            // iOS fills the alert's square thumbnail and crops what sticks out, so a
            // tall or wide logo loses its edges. Draw it whole, centred on a square
            // canvas with a margin, so every logo comes through at the same size.
            if let data = try? Data(contentsOf: location), let image = UIImage(data: data), let square = Self.squared(image) {
                let file = dir.appendingPathComponent("image.png")
                try square.write(to: file)
                return try UNNotificationAttachment(identifier: "image", url: file, options: nil)
            }
            let file = dir.appendingPathComponent("image.\(ext)")
            try FileManager.default.moveItem(at: location, to: file)
            return try UNNotificationAttachment(identifier: "image", url: file, options: nil)
        } catch {
            return nil
        }
    }

    /// The image fitted inside a 300 × 300 transparent square with a 12% margin, as PNG data.
    private static func squared(_ image: UIImage) -> Data? {
        let side: CGFloat = 300
        let inner = side * 0.76
        let w = image.size.width, h = image.size.height
        guard w > 0, h > 0 else { return nil }
        let scale = min(inner / w, inner / h)
        let size = CGSize(width: w * scale, height: h * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
        let png = renderer.pngData { _ in
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }
        return png
    }
}
