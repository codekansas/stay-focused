import {
  COOLDOWN_MS,
  HEARTBEAT_STALE_MS,
  MESSAGE,
} from "../shared/constants.js";
import { formatDuration, getCooldownSnapshot } from "../shared/cooldown.js";

const hostname = document.querySelector("#hostname");
const matchLabel = document.querySelector("#match-label");
const timer = document.querySelector("#timer");
const progress = document.querySelector(".progress");
const progressFill = document.querySelector("#progress-fill");
const focusStatus = document.querySelector("#focus-status");
const pauseButton = document.querySelector("#pause-button");
const editRules = document.querySelector("#edit-rules");

let token = null;
let localStartedAtMs = null;
let lastRenderAtMs = performance.now();
let heartbeatTimerId = null;
let renderTimerId = null;
let serverEligible = false;
let resetInProgress = false;
let initializationComplete = false;

const sendMessage = async (message) => {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw new Error(response?.error ?? "The extension could not complete the request.");
  }
  return response;
};

const render = () => {
  const nowMs = performance.now();
  if (
    localStartedAtMs !== null &&
    nowMs - lastRenderAtMs > HEARTBEAT_STALE_MS &&
    document.visibilityState === "visible" &&
    document.hasFocus()
  ) {
    void resetFocusPeriod("Timer restarted after an interruption.", true);
    return;
  }
  lastRenderAtMs = nowMs;

  const snapshot = getCooldownSnapshot({
    durationMs: COOLDOWN_MS,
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
  if (!token || !document.hasFocus() || document.visibilityState !== "visible") {
    return;
  }
  const heartbeatToken = token;
  try {
    const response = await sendMessage({
      type: MESSAGE.cooldownHeartbeat,
      token: heartbeatToken,
    });
    if (token !== heartbeatToken) {
      return;
    }
    if (response.reset) {
      await resetFocusPeriod("Timer restarted after an interruption.", true);
      return;
    }
    serverEligible = response.eligible;
    render();
    if (response.eligible) {
      focusStatus.textContent = "Pause available.";
    }
  } catch (error) {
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

const resetFocusPeriod = async (message, restartWhenFocused = false) => {
  if (resetInProgress) {
    return;
  }
  resetInProgress = true;
  const expiredToken = token;
  token = null;
  localStartedAtMs = null;
  serverEligible = false;
  stopTimers();
  render();
  focusStatus.textContent = message;
  if (expiredToken) {
    await chrome.runtime.sendMessage({
      type: MESSAGE.cooldownReset,
      token: expiredToken,
    }).catch(() => undefined);
  }
  resetInProgress = false;

  if (
    (restartWhenFocused || document.hasFocus()) &&
    document.hasFocus() &&
    document.visibilityState === "visible"
  ) {
    await startFocusPeriod();
  }
};

const startFocusPeriod = async () => {
  if (
    token ||
    resetInProgress ||
    !document.hasFocus() ||
    document.visibilityState !== "visible"
  ) {
    return;
  }

  const nextToken = crypto.randomUUID();
  try {
    await sendMessage({ type: MESSAGE.cooldownStart, token: nextToken });
    if (!document.hasFocus() || document.visibilityState !== "visible") {
      await chrome.runtime.sendMessage({
        type: MESSAGE.cooldownReset,
        token: nextToken,
      }).catch(() => undefined);
      return;
    }
    token = nextToken;
    localStartedAtMs = performance.now();
    lastRenderAtMs = localStartedAtMs;
    serverEligible = false;
    focusStatus.textContent = "Keep this page in focus.";
    renderTimerId = window.setInterval(render, 200);
    heartbeatTimerId = window.setInterval(() => void heartbeat(), 1_000);
    render();
  } catch (error) {
    focusStatus.textContent = error.message;
  }
};

const loadContext = async () => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await sendMessage({ type: MESSAGE.getBlockContext });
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
  void resetFocusPeriod("Page closed. Timer reset.");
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
    await resetFocusPeriod(error.message, true);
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
