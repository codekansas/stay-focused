import Foundation

public enum ResourceLocator {
    public static func commonDirectory(in bundle: Bundle = .main) -> URL? {
        guard let resourceURL = bundle.resourceURL else {
            return nil
        }

        let folderReferenceURL = resourceURL.appendingPathComponent("common", isDirectory: true)
        if FileManager.default.fileExists(atPath: folderReferenceURL.path) {
            return folderReferenceURL
        }

        // SwiftPM flattens copied resource directories differently from Xcode folder references.
        let directConfigurationURL = resourceURL.appendingPathComponent("config", isDirectory: true)
        if FileManager.default.fileExists(atPath: directConfigurationURL.path) {
            return resourceURL
        }
        return nil
    }

    public static func categoryListsDirectory(in bundle: Bundle = .main) -> URL? {
        commonDirectory(in: bundle)?.appendingPathComponent("categories", isDirectory: true)
    }

    public static func categoryMetadataURL(in bundle: Bundle = .main) -> URL? {
        commonDirectory(in: bundle)?
            .appendingPathComponent("config", isDirectory: true)
            .appendingPathComponent("categories.json", isDirectory: false)
    }
}
