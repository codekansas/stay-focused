import SwiftUI

struct SettingsView: View {
    @ObservedObject var configurationController: ConfigurationController
    @ObservedObject var proxyController: DNSProxyController

    var body: some View {
        TabView {
            general
                .tabItem { Label("General", systemImage: "switch.2") }
            sites
                .tabItem { Label("Sites", systemImage: "globe") }
            categories
                .tabItem { Label("Categories", systemImage: "square.grid.2x2") }
            systemFilter
                .tabItem { Label("System", systemImage: "network") }
        }
        .frame(width: 680, height: 520)
        .padding(20)
        .task {
            configurationController.load()
            proxyController.refresh()
        }
        .tint(.red)
    }

    private var general: some View {
        VStack(alignment: .leading, spacing: 18) {
            sectionTitle("GENERAL")

            Stepper(
                "Cooldown: \(configurationController.configuration.cooldownSeconds) seconds",
                value: $configurationController.configuration.cooldownSeconds,
                in: 1...86_400,
                step: 10
            )
            Stepper(
                "Pause: \(configurationController.configuration.pauseSeconds) seconds",
                value: $configurationController.configuration.pauseSeconds,
                in: 1...86_400,
                step: 60
            )

            Text("The cooldown resets whenever the Stay Focused menu loses focus.")
                .font(.caption)
                .foregroundStyle(.secondary)

            Spacer()
            saveRow
        }
        .padding(.top, 8)
    }

    private var sites: some View {
        VStack(alignment: .leading, spacing: 14) {
            sectionTitle("BLOCKED SITES")
            Text("One hostname per line. Subdomains are included automatically.")
                .font(.caption)
                .foregroundStyle(.secondary)
            TextEditor(text: $configurationController.blockedSitesDraft)
                .font(.system(size: 13, design: .monospaced))
                .scrollContentBackground(.hidden)
                .padding(10)
                .background(Color(nsColor: .textBackgroundColor))
                .overlay(Rectangle().stroke(Color.secondary.opacity(0.35), lineWidth: 1))
            saveRow
        }
        .padding(.top, 8)
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: 14) {
            sectionTitle("BLOCK CATEGORIES")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(configurationController.categories) { category in
                        HStack(alignment: .center, spacing: 16) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(category.label)
                                    .font(.system(size: 13, weight: .semibold))
                                Text(category.description)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }

                            Spacer(minLength: 16)

                            Toggle(
                                category.label,
                                isOn: Binding(
                                    get: {
                                        configurationController.isCategoryEnabled(category.id)
                                    },
                                    set: {
                                        configurationController.setCategory(category.id, enabled: $0)
                                    }
                                )
                            )
                            .labelsHidden()
                            .toggleStyle(.checkbox)
                            .accessibilityLabel(category.label)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 12)
                        Divider()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay(Rectangle().stroke(Color.secondary.opacity(0.25), lineWidth: 1))
        }
        .padding(.top, 8)
    }

    private var systemFilter: some View {
        VStack(alignment: .leading, spacing: 16) {
            sectionTitle("SYSTEM NETWORK FILTER")
            HStack(spacing: 10) {
                Rectangle()
                    .fill(proxyController.state.isEnabled ? Color.green : Color.red)
                    .frame(width: 9, height: 9)
                Text(proxyController.state.label)
                    .font(.headline)
            }

            if case .conflict(let name) = proxyController.state {
                Text("\(name) is currently enabled. Stay Focused has left the conflicting system filter untouched.")
                    .foregroundStyle(.secondary)
            }

            if case .failed(let message) = proxyController.state {
                Text(message).foregroundStyle(.red)
            }

            HStack {
                Button("Enable") {
                    if configurationController.ensureConfigurationAvailable() {
                        proxyController.enable()
                    }
                }
                    .disabled(proxyController.state.isEnabled)
                if proxyController.state == .awaitingApproval {
                    Button("Open Extension Settings") {
                        SystemSettingsNavigator.openExtensionApproval()
                    }
                }
                Button("Refresh") {
                    proxyController.refresh()
                }
            }

            Text("Enabling installs signed DNS and content filters and requires macOS approval. Existing system filters are never replaced automatically.")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
        }
        .padding(.top, 8)
    }

    private var saveRow: some View {
        HStack {
            Group {
                if let errorMessage = configurationController.errorMessage {
                    Text(errorMessage).foregroundStyle(.red)
                } else if let statusMessage = configurationController.statusMessage {
                    Text(statusMessage).foregroundStyle(.secondary)
                }
            }
            .font(.caption)
            .lineLimit(2)
            Spacer()
            Button("Save") {
                configurationController.save()
            }
                .keyboardShortcut("s", modifiers: .command)
        }
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .bold, design: .monospaced))
            .foregroundStyle(.secondary)
    }
}
