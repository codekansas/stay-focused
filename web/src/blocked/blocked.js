import {
  COOLDOWN_MS,
  HEARTBEAT_STALE_MS,
  MESSAGE,
  PAUSE_MS,
} from "../shared/constants.js";
import {
  formatDuration,
  formatDurationLabel,
  getCooldownSnapshot,
} from "../shared/cooldown.js";

const hostname = document.querySelector("#hostname");
const matchLabel = document.querySelector("#match-label");
const timer = document.querySelector("#timer");
const progress = document.querySelector(".progress");
const progressFill = document.querySelector("#progress-fill");
const focusStatus = document.querySelector("#focus-status");
const pauseButton = document.querySelector("#pause-button");
const pauseButtonLabel = document.querySelector("#pause-button-label");
const cooldownDurationLabel = document.querySelector("#cooldown-duration-label");
const pauseDurationLabel = document.querySelector("#pause-duration-label");
const editRules = document.querySelector("#edit-rules");

let token = null;
let localStartedAtMs = null;
let lastRenderAtMs = performance.now();
let heartbeatTimerId = null;
let renderTimerId = null;
let serverEligible = false;
let initializationComplete = false;
let focusGeneration = 0;
let lifecycleSuspended = false;
let focusTransitionQueue = Promise.resolve();
let startRetryTimerId = null;
let startRetryCount = 0;
let cooldownDurationMs = COOLDOWN_MS;
let pauseDurationMs = PAUSE_MS;

const MAX_START_RETRIES = 2;
const START_RETRY_DELAY_MS = 250;

const sendMessage = async (message) => {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw new Error(response?.error ?? "The extension could not complete the request.");
  }
  return response;
};

const isPageFocused = () =>
  initializationComplete &&
  !lifecycleSuspended &&
  document.visibilityState === "visible" &&
  document.hasFocus();

const enqueueFocusTransition = (operation) => {
  const transition = focusTransitionQueue
    .catch(() => undefined)
    .then(operation);
  focusTransitionQueue = transition;
  return transition;
};

const setDurations = ({
  cooldownDurationMs: nextCooldownDurationMs,
  pauseDurationMs: nextPauseDurationMs,
}) => {
  if (Number.isFinite(nextCooldownDurationMs) && nextCooldownDurationMs > 0) {
    cooldownDurationMs = nextCooldownDurationMs;
  }
  if (Number.isFinite(nextPauseDurationMs) && nextPauseDurationMs > 0) {
    pauseDurationMs = nextPauseDurationMs;
  }
  const cooldownLabel = formatDurationLabel(cooldownDurationMs);
  const pauseLabel = formatDurationLabel(pauseDurationMs);
  progress.setAttribute("aria-valuemax", String(cooldownDurationMs / 1_000));
  pauseButtonLabel.textContent = `Pause for ${pauseLabel}`;
  cooldownDurationLabel.textContent = cooldownLabel;
  pauseDurationLabel.textContent = `${pauseLabel} release`;
};

const render = () => {
  const nowMs = performance.now();
  if (localStartedAtMs !== null && !isPageFocused()) {
    void resetFocusPeriod("Focus changed. Timer reset.");
    return;
  }
  if (
    localStartedAtMs !== null &&
    nowMs - lastRenderAtMs > HEARTBEAT_STALE_MS &&
    isPageFocused()
  ) {
    void resetFocusPeriod("Timer restarted after an interruption.", {
      restartWhenFocused: true,
    });
    return;
  }
  lastRenderAtMs = nowMs;

  const snapshot = getCooldownSnapshot({
    durationMs: cooldownDurationMs,
    nowMs,
    startedAtMs: localStartedAtMs,
  });
  timer.textContent = formatDuration(snapshot.remainingMs);
  timer.dateTime = `PT${Math.ceil(snapshot.remainingMs / 1000)}S`;
  progressFill.style.width = `${snapshot.progress * 100}%`;
  progress.setAttribute("aria-valuenow", String(Math.floor(snapshot.elapsedMs / 1000)));
  pauseButton.disabled = !(snapshot.eligible && serverEligible);
};

const heartbeat = async () => {
  if (!token || !isPageFocused()) {
    if (token) {
      void resetFocusPeriod("Focus changed. Timer reset.");
    }
    return;
  }
  const heartbeatToken = token;
  const heartbeatGeneration = focusGeneration;
  try {
    const response = await sendMessage({
      type: MESSAGE.cooldownHeartbeat,
      token: heartbeatToken,
    });
    setDurations({
      cooldownDurationMs: response.durationMs,
      pauseDurationMs: response.pauseDurationMs,
    });
    if (
      token !== heartbeatToken ||
      focusGeneration !== heartbeatGeneration
    ) {
      return;
    }
    if (response.reset) {
      await resetFocusPeriod("Timer restarted after an interruption.", {
        restartWhenFocused: true,
      });
      return;
    }
    serverEligible = response.eligible;
    render();
    if (response.eligible) {
      focusStatus.textContent = "Pause available.";
    }
  } catch (error) {
    if (
      token !== heartbeatToken ||
      focusGeneration !== heartbeatGeneration
    ) {
      return;
    }
    focusStatus.textContent = error.message;
    serverEligible = false;
    render();
  }
};

const stopTimers = () => {
  window.clearInterval(heartbeatTimerId);
  window.clearInterval(renderTimerId);
  heartbeatTimerId = null;
  renderTimerId = null;
};

const clearStartRetry = () => {
  window.clearTimeout(startRetryTimerId);
  startRetryTimerId = null;
};

const resetFocusPeriod = (
  message,
  { restartWhenFocused = false, suspend = false } = {},
) => {
  if (suspend) {
    lifecycleSuspended = true;
  }
  focusGeneration += 1;
  startRetryCount = 0;
  clearStartRetry();
  const resetGeneration = focusGeneration;
  const expiredToken = token;
  token = null;
  localStartedAtMs = null;
  serverEligible = false;
  stopTimers();
  render();
  focusStatus.textContent = message;
  const remoteReset = expiredToken
    ? chrome.runtime.sendMessage({
        type: MESSAGE.cooldownReset,
        token: expiredToken,
      }).catch(() => undefined)
    : Promise.resolve();

  return enqueueFocusTransition(async () => {
    await remoteReset;
    if (
      restartWhenFocused &&
      resetGeneration === focusGeneration &&
      isPageFocused()
    ) {
      await startFocusPeriodNow(resetGeneration);
    }
  });
};

const startFocusPeriodNow = async (requestedGeneration) => {
  if (
    token ||
    requestedGeneration !== focusGeneration ||
    !isPageFocused()
  ) {
    return;
  }

  const nextToken = crypto.randomUUID();
  try {
    const response = await sendMessage({
      type: MESSAGE.cooldownStart,
      token: nextToken,
    });
    setDurations({
      cooldownDurationMs: response.durationMs,
      pauseDurationMs: response.pauseDurationMs,
    });
    if (
      requestedGeneration !== focusGeneration ||
      !isPageFocused()
    ) {
      await chrome.runtime.sendMessage({
        type: MESSAGE.cooldownReset,
        token: nextToken,
      }).catch(() => undefined);
      return;
    }
    token = nextToken;
    startRetryCount = 0;
    clearStartRetry();
    localStartedAtMs = performance.now();
    lastRenderAtMs = localStartedAtMs;
    serverEligible = false;
    focusStatus.textContent = "Keep this page in focus.";
    stopTimers();
    renderTimerId = window.setInterval(render, 200);
    heartbeatTimerId = window.setInterval(() => void heartbeat(), 1_000);
    render();
  } catch (error) {
    if (
      requestedGeneration === focusGeneration &&
      isPageFocused()
    ) {
      focusStatus.textContent = error.message;
      if (startRetryCount < MAX_START_RETRIES) {
        startRetryCount += 1;
        clearStartRetry();
        startRetryTimerId = window.setTimeout(() => {
          startRetryTimerId = null;
          if (
            requestedGeneration === focusGeneration &&
            isPageFocused()
          ) {
            void startFocusPeriod();
          }
        }, START_RETRY_DELAY_MS);
      }
    }
  }
};

const startFocusPeriod = () => {
  const requestedGeneration = focusGeneration;
  return enqueueFocusTransition(() => startFocusPeriodNow(requestedGeneration));
};

const loadContext = async () => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await sendMessage({ type: MESSAGE.getBlockContext });
    setDurations(response);
    if (response.context) {
      hostname.textContent = response.context.hostname;
      hostname.title = response.context.targetUrl;
      matchLabel.textContent = response.context.match.label;
      return response.pauseUntilMs !== null;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 125));
  }
  hostname.textContent = "Blocked destination";
  matchLabel.textContent = "Focus rule";
  return false;
};

const resumePausedDestination = async () => {
  focusStatus.textContent = "Pause active. Opening destination.";
  try {
    const response = await sendMessage({ type: MESSAGE.resumePaused });
    return response.resumed;
  } catch (error) {
    focusStatus.textContent = error.message;
    return false;
  }
};

window.addEventListener("blur", () => {
  if (initializationComplete) {
    void resetFocusPeriod("Focus changed. Timer reset.");
  }
});

window.addEventListener("focus", () => {
  if (initializationComplete) {
    void startFocusPeriod();
  }
});

document.addEventListener("visibilitychange", () => {
  if (!initializationComplete) {
    return;
  }
  if (document.visibilityState !== "visible") {
    void resetFocusPeriod("Page hidden. Timer reset.");
  } else {
    void startFocusPeriod();
  }
});

window.addEventListener("pagehide", () => {
  lifecycleSuspended = true;
  if (initializationComplete) {
    void resetFocusPeriod("Page closed. Timer reset.", { suspend: true });
  }
});

window.addEventListener("pageshow", () => {
  lifecycleSuspended = false;
  if (initializationComplete) {
    void startFocusPeriod();
  }
});

document.addEventListener("freeze", () => {
  lifecycleSuspended = true;
  if (initializationComplete) {
    void resetFocusPeriod("Page suspended. Timer reset.", { suspend: true });
  }
});

document.addEventListener("resume", () => {
  lifecycleSuspended = false;
  if (initializationComplete) {
    void startFocusPeriod();
  }
});

pauseButton.addEventListener("click", async () => {
  if (!token || pauseButton.disabled) {
    return;
  }
  pauseButton.disabled = true;
  focusStatus.textContent = "Opening destination…";
  try {
    await sendMessage({ type: MESSAGE.pause, token });
  } catch (error) {
    focusStatus.textContent = error.message;
    serverEligible = false;
    await resetFocusPeriod(error.message, { restartWhenFocused: true });
  }
});

editRules.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

const initialize = async () => {
  const pauseIsActive = await loadContext();
  if (pauseIsActive && (await resumePausedDestination())) {
    window.setTimeout(() => {
      initializationComplete = true;
      void startFocusPeriod();
    }, 1_000);
    return;
  }
  initializationComplete = true;
  await startFocusPeriod();
};

await initialize();
