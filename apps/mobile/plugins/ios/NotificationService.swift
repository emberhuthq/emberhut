import CoreGraphics
import Foundation
import Intents
import UIKit
import UserNotifications

/// Enriches remote push notifications with iOS Communication Notifications (`INSendMessageIntent`),
/// rendering circular room avatar badges (`badge { glyph, color }`) or cached room images (`image { path }`).
final class NotificationService: UNNotificationServiceExtension {
    private static let avatarSize: CGFloat = 192
    private static let maxCachedImageBytes = 4 * 1024 * 1024
    private static let maxImagePathBytes = 256
    private static let maxImagePathSegments = 4
    private static let allowedImageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "heic", "webp"]

    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        let bestAttempt = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        self.bestAttemptContent = bestAttempt

        let userInfo = request.content.userInfo
        let roomId = Self.parseRoomId(from: userInfo)
        let roomName = Self.parseRoomName(from: userInfo) ?? Self.nonEmpty(bestAttempt.title) ?? "OpenSecond"
        let icon = Self.parseRoomIcon(from: userInfo["room_icon"])

        if let roomId, bestAttempt.threadIdentifier.isEmpty {
            bestAttempt.threadIdentifier = "room-\(roomId)"
        }

        let avatarData = Self.resolveAvatarPNG(icon: icon, fallbackName: roomName)
        guard let enriched = Self.buildCommunicationContent(
            base: bestAttempt,
            roomId: roomId,
            roomName: roomName,
            avatarData: avatarData
        ) else {
            contentHandler(bestAttempt)
            return
        }

        contentHandler(enriched)
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let bestAttemptContent {
            contentHandler(bestAttemptContent)
        }
    }

    private enum RoomIcon {
        case badge(glyph: String, color: String)
        case image(path: String)
    }

    private static func nonEmpty(_ text: String?) -> String? {
        guard let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    private static func parseRoomId(from userInfo: [AnyHashable: Any]) -> Int? {
        for key in ["room_id", "room"] {
            if let num = userInfo[key] as? NSNumber {
                let value = num.intValue
                if value > 0 { return value }
            }
            if let str = userInfo[key] as? String,
               let parsed = Int(str.trimmingCharacters(in: .whitespacesAndNewlines)),
               parsed > 0 {
                return parsed
            }
        }
        return nil
    }

    private static func parseRoomName(from userInfo: [AnyHashable: Any]) -> String? {
        return nonEmpty(userInfo["room_name"] as? String)
    }

    private static func parseRoomIcon(from raw: Any?) -> RoomIcon? {
        var candidate: Any? = raw
        if let jsonString = raw as? String, let data = jsonString.data(using: .utf8) {
            candidate = try? JSONSerialization.jsonObject(with: data, options: [])
        }
        guard let dict = candidate as? [String: Any], let kind = dict["kind"] as? String else {
            return nil
        }
        switch kind {
        case "badge":
            guard let glyph = nonEmpty(dict["glyph"] as? String),
                  let color = nonEmpty(dict["color"] as? String) else {
                return nil
            }
            return .badge(glyph: glyph, color: color)
        case "image":
            guard let path = nonEmpty(dict["path"] as? String) else {
                return nil
            }
            return .image(path: path)
        default:
            return nil
        }
    }

    private static func resolveAvatarPNG(icon: RoomIcon?, fallbackName: String) -> Data? {
        switch icon {
        case let .badge(glyph, color):
            return renderCircularBadgeAvatar(glyph: glyph, hexColor: color)
        case let .image(path):
            if let cached = loadCachedImageAvatar(relativePath: path) {
                return cached
            }
            let initial = String(fallbackName.prefix(1)).uppercased()
            return renderCircularBadgeAvatar(glyph: initial.isEmpty ? "E" : initial, hexColor: "#E0501E")
        case .none:
            return nil
        }
    }

    private static func buildCommunicationContent(
        base: UNMutableNotificationContent,
        roomId: Int?,
        roomName: String,
        avatarData: Data?
    ) -> UNNotificationContent? {
        let conversationId = roomId.map { "room-\($0)" } ?? "room-\(roomName.lowercased())"
        let handle = INPersonHandle(value: "opensecond-\(conversationId)", type: .unknown)
        let avatar = avatarData.map { INImage(imageData: $0) }
        let sender = INPerson(
            personHandle: handle,
            nameComponents: nil,
            displayName: roomName,
            image: avatar,
            contactIdentifier: nil,
            customIdentifier: conversationId
        )

        let intent = INSendMessageIntent(
            recipients: [sender],
            outgoingMessageType: .outgoingMessageText,
            content: base.body,
            speakableGroupName: INSpeakableString(spokenPhrase: roomName),
            conversationIdentifier: conversationId,
            serviceName: "OpenSecond",
            sender: sender,
            attachments: nil
        )
        if let avatar {
            intent.setImage(avatar, forParameterNamed: \.sender)
        }

        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.donate(completion: nil)

        do {
            return try base.updating(from: intent)
        } catch {
            return nil
        }
    }

    private static func renderCircularBadgeAvatar(glyph: String, hexColor: String) -> Data? {
        let size = CGSize(width: avatarSize, height: avatarSize)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = false

        let fill = colorFromHex(hexColor) ?? UIColor(red: 0.88, green: 0.31, blue: 0.12, alpha: 1.0)
        let textColor = contrastingTextColor(for: fill)
        let count = glyph.count
        let fontSize: CGFloat = count <= 1 ? 94 : (count == 2 ? 70 : 52)

        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        let image = renderer.image { context in
            let rect = CGRect(origin: .zero, size: size)
            let circle = UIBezierPath(ovalIn: rect)
            circle.addClip()

            fill.setFill()
            context.fill(rect)

            UIColor(white: 1.0, alpha: 0.16).setStroke()
            let stroke = UIBezierPath(ovalIn: rect.insetBy(dx: 2, dy: 2))
            stroke.lineWidth = 4
            stroke.stroke()

            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = .center

            let attributes: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: fontSize, weight: .bold),
                .foregroundColor: textColor,
                .paragraphStyle: paragraph,
            ]
            let attributed = NSAttributedString(string: glyph, attributes: attributes)
            let measured = attributed.boundingRect(
                with: CGSize(width: size.width - 24, height: size.height - 24),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                context: nil
            )
            let textRect = CGRect(
                x: (size.width - measured.width) / 2.0,
                y: (size.height - measured.height) / 2.0,
                width: measured.width,
                height: measured.height
            )
            attributed.draw(in: textRect)
        }
        return image.pngData()
    }

    private static func loadCachedImageAvatar(relativePath: String) -> Data? {
        guard isSafeRelativeImagePath(relativePath) else { return nil }
        let fileManager = FileManager.default
        var candidateRoots: [URL] = []

        if let bundleId = Bundle.main.bundleIdentifier {
            let mainId = bundleId.hasSuffix(".NotificationService")
                ? String(bundleId.dropLast(".NotificationService".count))
                : bundleId
            if let groupURL = fileManager.containerURL(forSecurityApplicationGroupIdentifier: "group.\(mainId)") {
                candidateRoots.append(groupURL.appendingPathComponent("room-icons", isDirectory: true))
            }
        }
        if let cachesURL = fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first {
            candidateRoots.append(cachesURL.appendingPathComponent("room-icons", isDirectory: true))
        }

        for root in candidateRoots {
            let candidate = root.appendingPathComponent(relativePath, isDirectory: false).standardizedFileURL
            let standardizedRoot = root.standardizedFileURL.path
            guard candidate.path.hasPrefix(standardizedRoot + "/") else { continue }
            guard let attrs = try? fileManager.attributesOfItem(atPath: candidate.path),
                  let fileSize = attrs[.size] as? NSNumber,
                  fileSize.intValue > 0 && fileSize.intValue <= maxCachedImageBytes,
                  let rawData = try? Data(contentsOf: candidate),
                  let uiImage = UIImage(data: rawData) else {
                continue
            }
            return renderCircularImageAvatar(uiImage)
        }
        return nil
    }

    private static func renderCircularImageAvatar(_ source: UIImage) -> Data? {
        let targetSize = CGSize(width: avatarSize, height: avatarSize)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = false

        let scale = max(targetSize.width / max(source.size.width, 1), targetSize.height / max(source.size.height, 1))
        let scaledSize = CGSize(width: source.size.width * scale, height: source.size.height * scale)
        let drawRect = CGRect(
            x: (targetSize.width - scaledSize.width) / 2.0,
            y: (targetSize.height - scaledSize.height) / 2.0,
            width: scaledSize.width,
            height: scaledSize.height
        )

        let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
        let output = renderer.image { _ in
            UIBezierPath(ovalIn: CGRect(origin: .zero, size: targetSize)).addClip()
            source.draw(in: drawRect)
        }
        return output.pngData()
    }

    private static func isSafeRelativeImagePath(_ path: String) -> Bool {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.utf8.count <= maxImagePathBytes,
              !trimmed.hasPrefix("/"),
              !trimmed.hasPrefix("\\"),
              !trimmed.hasPrefix("~") else {
            return false
        }
        let forbidden = CharacterSet(charactersIn: "\\\0:?#%")
        if trimmed.rangeOfCharacter(from: forbidden) != nil ||
           trimmed.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) {
            return false
        }
        let segments = trimmed.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !segments.isEmpty && segments.count <= maxImagePathSegments else { return false }
        let allowedChars = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._ -")
        for seg in segments {
            if seg.isEmpty || seg == "." || seg == ".." || seg.contains("..") ||
               seg.hasPrefix(".") || seg.hasPrefix(" ") || seg.hasSuffix(" ") {
                return false
            }
            if seg.unicodeScalars.contains(where: { !allowedChars.contains($0) }) {
                return false
            }
        }
        guard let last = segments.last, let dotIndex = last.lastIndex(of: ".") else { return false }
        let ext = String(last[last.index(after: dotIndex)...]).lowercased()
        return !ext.isEmpty && allowedImageExtensions.contains(ext)
    }

    private static func colorFromHex(_ hex: String) -> UIColor? {
        let trimmed = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("#"), trimmed.count == 7 else { return nil }
        let digits = String(trimmed.dropFirst())
        guard let value = UInt32(digits, radix: 16) else { return nil }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }

    private static func contrastingTextColor(for color: UIColor) -> UIColor {
        var r: CGFloat = 0
        var g: CGFloat = 0
        var b: CGFloat = 0
        var a: CGFloat = 0
        guard color.getRed(&r, green: &g, blue: &b, alpha: &a) else {
            return .white
        }
        let linear: (CGFloat) -> CGFloat = { c in
            c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        let luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        return luminance > 0.35 ? UIColor(red: 0.07, green: 0.09, blue: 0.15, alpha: 1.0) : .white
    }
}
