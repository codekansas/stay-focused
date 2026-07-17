// swift-tools-version: 6.2

import PackageDescription

let package = Package(
    name: "StayFocusedMacOS",
    platforms: [
        .macOS(.v15),
    ],
    products: [
        .library(name: "StayFocusedCore", targets: ["StayFocusedCore"]),
        .library(name: "StayFocusedDNSProxy", targets: ["StayFocusedDNSProxy"]),
        .executable(name: "StayFocusedMenu", targets: ["StayFocusedApp"]),
        .executable(name: "StayFocusedNativeBridge", targets: ["StayFocusedNativeBridge"]),
    ],
    dependencies: [
        .package(
            url: "https://github.com/swiftlang/swift-testing.git",
            exact: "0.12.0"
        ),
    ],
    targets: [
        .target(name: "StayFocusedCore"),
        .target(
            name: "StayFocusedPlatform",
            dependencies: ["StayFocusedCore"]
        ),
        .target(
            name: "StayFocusedDNSProxy",
            dependencies: ["StayFocusedCore", "StayFocusedPlatform"],
            exclude: ["main.swift"]
        ),
        .executableTarget(
            name: "StayFocusedApp",
            dependencies: ["StayFocusedCore", "StayFocusedPlatform"]
        ),
        .executableTarget(
            name: "StayFocusedNativeBridge",
            dependencies: ["StayFocusedCore", "StayFocusedPlatform"]
        ),
        .testTarget(
            name: "StayFocusedCoreTests",
            dependencies: [
                "StayFocusedCore",
                .product(name: "Testing", package: "swift-testing"),
            ]
        ),
        .testTarget(
            name: "StayFocusedDNSProxyTests",
            dependencies: [
                "StayFocusedCore",
                "StayFocusedDNSProxy",
                "StayFocusedPlatform",
                .product(name: "Testing", package: "swift-testing"),
            ]
        ),
        .testTarget(
            name: "StayFocusedPlatformTests",
            dependencies: [
                "StayFocusedCore",
                "StayFocusedPlatform",
                .product(name: "Testing", package: "swift-testing"),
            ]
        ),
        .testTarget(
            name: "StayFocusedAppTests",
            dependencies: [
                "StayFocusedApp",
                "StayFocusedCore",
                "StayFocusedPlatform",
                .product(name: "Testing", package: "swift-testing"),
            ]
        ),
    ],
    swiftLanguageModes: [.v6]
)
