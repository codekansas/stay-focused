import Combine
import Foundation
import StayFocusedPlatform

@MainActor
final class PauseController: ObservableObject {
    @Published private(set) var cooldownRemaining = 0
    @Published private(set) var pauseRemaining = 0
    @Published private(set) var errorMessage: String?

    private let runtimeStateStoreProvider: @Sendable () throws -> RuntimeStateStore
    private let now: @Sendable () -> Date
    private let uptime: @Sendable () -> TimeInterval
    private let schedulesTimer: Bool

    private var cooldownSeconds = 120
    private var pauseSeconds = 600
    private var hasFocus = false
    private var focusStartedUptime: TimeInterval?
    private var timer: Timer?

    init(
        runtimeStateStoreProvider: @escaping @Sendable () throws -> RuntimeStateStore = {
            try RuntimeStateStore.shared()
        },
        now: @escaping @Sendable () -> Date = Date.init,
        uptime: @escaping @Sendable () -> TimeInterval = {
            ProcessInfo.processInfo.systemUptime
        },
        schedulesTimer: Bool = true
    ) {
        self.runtimeStateStoreProvider = runtimeStateStoreProvider
        self.now = now
        self.uptime = uptime
        self.schedulesTimer = schedulesTimer
    }

    var isPaused: Bool {
        pauseRemaining > 0
    }

    var canPause: Bool {
        hasFocus && !isPaused && cooldownRemaining == 0 && focusStartedUptime != nil
    }

    func configure(cooldownSeconds: Int, pauseSeconds: Int) {
        let previousCooldown = self.cooldownSeconds
        self.cooldownSeconds = max(0, cooldownSeconds)
        self.pauseSeconds = max(1, pauseSeconds)

        if focusStartedUptime == nil || cooldownRemaining == previousCooldown {
            cooldownRemaining = self.cooldownSeconds
        }
        refreshRuntimeState()
    }

    func focusGained() {
        hasFocus = true
        refreshRuntimeState()
        guard !isPaused, focusStartedUptime == nil else {
            startTimer()
            return
        }
        focusStartedUptime = uptime()
        cooldownRemaining = cooldownSeconds
        startTimer()
    }

    func focusLost() {
        hasFocus = false
        focusStartedUptime = nil
        cooldownRemaining = cooldownSeconds
        stopTimerIfIdle()
    }

    func startPause() {
        tick()
        guard canPause else {
            return
        }

        do {
            let pauseUntil = now().addingTimeInterval(TimeInterval(pauseSeconds))
            try runtimeStateStoreProvider().pause(until: pauseUntil)
            pauseRemaining = pauseSeconds
            focusStartedUptime = nil
            cooldownRemaining = cooldownSeconds
            errorMessage = nil
            startTimer()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func endPause() {
        do {
            try runtimeStateStoreProvider().clearPause()
            pauseRemaining = 0
            focusStartedUptime = hasFocus ? uptime() : nil
            cooldownRemaining = cooldownSeconds
            errorMessage = nil
            startTimer()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func tick() {
        let wasPaused = pauseRemaining > 0
        do {
            let store = try runtimeStateStoreProvider()
            let currentDate = now()
            let state = try store.loadAndClearIfExpired(at: currentDate)
            if let pauseUntil = state.pauseUntil {
                pauseRemaining = max(0, Int(ceil(pauseUntil.timeIntervalSince(currentDate))))
            } else {
                pauseRemaining = 0
            }
            errorMessage = nil
        } catch {
            pauseRemaining = 0
            errorMessage = error.localizedDescription
        }

        if pauseRemaining > 0 {
            cooldownRemaining = cooldownSeconds
            return
        }

        if wasPaused {
            focusStartedUptime = hasFocus ? uptime() : nil
            cooldownRemaining = cooldownSeconds
        }

        guard hasFocus, let focusStartedUptime else {
            cooldownRemaining = cooldownSeconds
            stopTimerIfIdle()
            return
        }
        let elapsed = uptime() - focusStartedUptime
        cooldownRemaining = max(0, cooldownSeconds - Int(elapsed))
    }

    private func startTimer() {
        guard schedulesTimer else {
            tick()
            return
        }
        guard timer == nil else {
            return
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.tick()
            }
        }
        tick()
    }

    private func refreshRuntimeState() {
        do {
            let store = try runtimeStateStoreProvider()
            let currentDate = now()
            let state = try store.loadAndClearIfExpired(at: currentDate)
            guard let pauseUntil = state.pauseUntil else {
                pauseRemaining = 0
                errorMessage = nil
                return
            }
            pauseRemaining = max(0, Int(ceil(pauseUntil.timeIntervalSince(currentDate))))
            errorMessage = nil
        } catch {
            pauseRemaining = 0
            errorMessage = error.localizedDescription
        }
    }

    private func stopTimerIfIdle() {
        guard focusStartedUptime == nil, pauseRemaining == 0 else {
            return
        }
        timer?.invalidate()
        timer = nil
    }
}
