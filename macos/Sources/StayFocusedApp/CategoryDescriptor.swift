import Foundation
import StayFocusedPlatform

struct CategoryDescriptor: Codable, Identifiable, Sendable {
    let id: String
    let label: String
    let description: String
    let priority: Int

    static func bundled() -> [CategoryDescriptor] {
        guard
            let fileURL = ResourceLocator.categoryMetadataURL(),
            let data = try? Data(contentsOf: fileURL),
            let categories = try? JSONDecoder().decode([CategoryDescriptor].self, from: data)
        else {
            return fallback
        }
        return categories.sorted { $0.priority > $1.priority }
    }

    private static let fallback = [
        CategoryDescriptor(
            id: "porn",
            label: "Porn",
            description: "Adult and pornographic content.",
            priority: 70
        ),
        CategoryDescriptor(
            id: "gambling",
            label: "Gambling",
            description: "Gambling websites and services.",
            priority: 60
        ),
        CategoryDescriptor(
            id: "dating",
            label: "Dating",
            description: "Dating websites and web apps.",
            priority: 50
        ),
        CategoryDescriptor(
            id: "piracy",
            label: "Piracy",
            description: "P2P and copyright-infringing services.",
            priority: 40
        ),
        CategoryDescriptor(
            id: "social-networks",
            label: "Social Networks",
            description: "Social networks, excluding messaging apps.",
            priority: 30
        ),
        CategoryDescriptor(
            id: "gaming",
            label: "Online Gaming",
            description: "Gaming sites and network portals.",
            priority: 20
        ),
        CategoryDescriptor(
            id: "video-streaming",
            label: "Video Streaming",
            description: "Video services and video-first social networks.",
            priority: 10
        ),
    ]
}
