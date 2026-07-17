import Foundation

public enum CategoryListError: Error, Equatable, LocalizedError, Sendable {
    case invalidCategoryID(String)
    case unreadableList(String)

    public var errorDescription: String? {
        switch self {
        case .invalidCategoryID(let categoryID):
            "Invalid category identifier: \(categoryID)"
        case .unreadableList(let categoryID):
            "Could not read the domain list for category \(categoryID)."
        }
    }
}

public struct CategoryListLoader: Sendable {
    public let directoryURL: URL

    public init(directoryURL: URL) {
        self.directoryURL = directoryURL
    }

    public func load(categoryIDs: [String]) throws -> Set<String> {
        var domains = Set<String>()
        for categoryID in Set(categoryIDs) {
            domains.formUnion(try load(categoryID: categoryID))
        }
        return domains
    }

    public func load(categoryID: String) throws -> Set<String> {
        guard isValidCategoryID(categoryID) else {
            throw CategoryListError.invalidCategoryID(categoryID)
        }

        let fileURL = directoryURL.appendingPathComponent(categoryID).appendingPathExtension("txt")
        guard let contents = try? String(contentsOf: fileURL, encoding: .utf8) else {
            throw CategoryListError.unreadableList(categoryID)
        }

        var domains = Set<String>()
        contents.enumerateLines { line, _ in
            let beforeComment = line.split(
                separator: "#",
                maxSplits: 1,
                omittingEmptySubsequences: false
            ).first ?? ""
            let fields = beforeComment.split(whereSeparator: \Character.isWhitespace)
            guard !fields.isEmpty else {
                return
            }

            let candidates: ArraySlice<Substring>
            if fields.count > 1, Self.looksLikeSinkAddress(String(fields[0])) {
                candidates = fields.dropFirst()
            } else {
                candidates = fields[...]
            }

            for candidate in candidates {
                if let domain = try? DomainNormalizer.normalize(String(candidate)) {
                    domains.insert(domain)
                }
            }
        }
        return domains
    }

    private func isValidCategoryID(_ categoryID: String) -> Bool {
        !categoryID.isEmpty && categoryID.allSatisfy { character in
            character.isLetter || character.isNumber || character == "-" || character == "_"
        }
    }

    private static func looksLikeSinkAddress(_ value: String) -> Bool {
        value == "0.0.0.0" || value == "127.0.0.1" || value == "::" || value == "::1"
    }
}
