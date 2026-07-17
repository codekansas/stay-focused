import AppKit
import SwiftUI

struct MenuContentView: View {
    @ObservedObject var configurationController: ConfigurationController
    @ObservedObject var proxyController: DNSProxyController
    @ObservedObject var pauseController: PauseController

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()
            pauseSection
            Divider()
            protectionSection
            Divider()
            footer
        }
        .frame(width: 340)
        .background(Color(nsColor: .windowBackgroundColor))
        .task {
            configurationController.load()
            proxyController.refresh()
            configurePause()
        }
        .onAppear {
            configurePause()
            pauseController.focusGained()
        }
        .onDisappear {
            pauseController.focusLost()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) {
            _ in pauseController.focusLost()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) {
            _ in pauseController.focusLost()
        }
        .onReceive(
            NSWorkspace.shared.notificationCenter.publisher(
                for: NSWorkspace.willSleepNotification
            )
        ) { _ in
            pauseController.focusLost()
        }
        .onReceive(
            NSWorkspace.shared.notificationCenter.publisher(
                for: NSWorkspace.sessionDidResignActiveNotification
            )
        ) { _ in
            pauseController.focusLost()
        }
        .onReceive(
            NSWorkspace.shared.notificationCenter.publisher(
                for: NSWorkspace.screensDidSleepNotification
            )
        ) { _ in
            pauseController.focusLost()
        }
        .onChange(of: configurationController.configuration.cooldownSeconds) {
            configurePause()
        }
        .onChange(of: configurationController.configuration.pauseSeconds) {
            configurePause()
        }
        .tint(.red)
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            Text("STAY FOCUSED")
                .font(.system(size: 17, weight: .black))
            Spacer()
            Text("NET / 01")
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .foregroundStyle(.secondary)
        }
        .padding(20)
    }

    private var pauseSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(pauseController.isPaused ? "PAUSED" : "COOLDOWN")
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .foregroundStyle(.secondary)

            Text(displayedTime)
                .font(.system(size: 42, weight: .medium, design: .monospaced))
                .monospacedDigit()

            if pauseController.isPaused {
                Button("Resume blocking") {
                    pauseController.endPause()
                }
                    .buttonStyle(SwissSecondaryButtonStyle())
            } else {
                Button("Pause for \(formatDuration(configurationController.configuration.pauseSeconds))") {
                    pauseController.startPause()
                }
                .buttonStyle(SwissPrimaryButtonStyle())
                .disabled(!pauseController.canPause)
            }

            if let errorMessage = pauseController.errorMessage {
                Text(errorMessage)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(20)
    }

    private var protectionSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Rectangle()
                    .fill(proxyController.state.isEnabled ? Color.green : Color.red)
                    .frame(width: 8, height: 8)
                Text(proxyController.state.label)
                    .font(.system(size: 13, weight: .semibold))
                Spacer()
            }

            switch proxyController.state {
            case .enabled:
                Text("System DNS and HTTPS filtering is active.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            case .awaitingApproval:
                Text("Approve Stay Focused in System Settings to complete installation.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button("Open Extension Settings") {
                    SystemSettingsNavigator.openExtensionApproval()
                }
                    .buttonStyle(SwissSecondaryButtonStyle())
            case .conflict(let name):
                Text("\(name) already owns a conflicting macOS network filter. Disable it before enabling Stay Focused.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Open Network Settings") {
                    openNetworkSettings()
                }
                    .buttonStyle(SwissSecondaryButtonStyle())
            case .failed(let message):
                Text(message)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Try again") {
                    if configurationController.ensureConfigurationAvailable() {
                        proxyController.enable()
                    }
                }
                    .buttonStyle(SwissSecondaryButtonStyle())
            case .restartRequired:
                Text("Restart macOS to finish installing the network filter.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            case .loading, .disabled, .enabling:
                Button("Enable system filter") {
                    if configurationController.ensureConfigurationAvailable() {
                        proxyController.enable()
                    }
                }
                    .buttonStyle(SwissSecondaryButtonStyle())
                    .disabled(proxyController.state == .loading || proxyController.state == .enabling)
            }

            if let configurationError = configurationController.errorMessage {
                Text(configurationError)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(20)
    }

    private var footer: some View {
        HStack {
            SettingsLink {
                Label("Settings", systemImage: "slider.horizontal.3")
            }
            .buttonStyle(.plain)
            Spacer()
            Button("Quit") {
                NSApplication.shared.terminate(nil)
            }
            .buttonStyle(.plain)
        }
        .font(.system(size: 12, weight: .medium))
        .padding(20)
    }

    private var displayedTime: String {
        formatClock(
            pauseController.isPaused
                ? pauseController.pauseRemaining
                : pauseController.cooldownRemaining
        )
    }

    private func configurePause() {
        pauseController.configure(
            cooldownSeconds: configurationController.configuration.cooldownSeconds,
            pauseSeconds: configurationController.configuration.pauseSeconds
        )
    }

    private func formatClock(_ seconds: Int) -> String {
        String(format: "%02d:%02d", max(0, seconds) / 60, max(0, seconds) % 60)
    }

    private func formatDuration(_ seconds: Int) -> String {
        if seconds.isMultiple(of: 60) {
            return "\(seconds / 60) min"
        }
        return "\(seconds) sec"
    }

    private func openNetworkSettings() {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.Network-Settings.extension") else {
            return
        }
        NSWorkspace.shared.open(url)
    }
}

private struct SwissPrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .bold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .foregroundStyle(.white)
            .background(isEnabled ? Color.red : Color.gray)
            .opacity(configuration.isPressed ? 0.78 : 1)
            .clipShape(Rectangle())
    }
}

private struct SwissSecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .semibold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .foregroundStyle(isEnabled ? Color.primary : Color.secondary)
            .overlay(Rectangle().stroke(Color.secondary.opacity(0.5), lineWidth: 1))
            .opacity(configuration.isPressed ? 0.65 : 1)
    }
}
