import SwiftUI

@main
struct StayFocusedApp: App {
    @NSApplicationDelegateAdaptor(StayFocusedApplicationDelegate.self) private var appDelegate
    @StateObject private var configurationController: ConfigurationController
    @StateObject private var proxyController: DNSProxyController
    @StateObject private var pauseController: PauseController

    init() {
        let configurationController = ConfigurationController()
        let proxyController = DNSProxyController()
        _configurationController = StateObject(wrappedValue: configurationController)
        _proxyController = StateObject(wrappedValue: proxyController)
        _pauseController = StateObject(wrappedValue: PauseController())

        Task { @MainActor in
            configurationController.load()
            if configurationController.ensureConfigurationAvailable() {
                proxyController.refresh(repairEnabledProxy: true)
            } else {
                proxyController.refresh()
            }
        }
    }

    var body: some Scene {
        MenuBarExtra {
            MenuContentView(
                configurationController: configurationController,
                proxyController: proxyController,
                pauseController: pauseController
            )
        } label: {
            Label("Stay Focused", systemImage: "scope")
        }
        .menuBarExtraStyle(.window)

        Settings {
            SettingsView(
                configurationController: configurationController,
                proxyController: proxyController
            )
        }
    }
}

final class StayFocusedApplicationDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NativeMessagingHostInstaller.install()
    }
}
