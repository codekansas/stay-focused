export const BLOCKED_PAGE_PATH = "src/blocked/blocked.html";
export const COOLDOWN_MS = 2 * 60 * 1000;
export const HEARTBEAT_STALE_MS = 3_000;
export const PAUSE_MS = 10 * 60 * 1000;
export const MAX_CUSTOM_DOMAINS = 500;

export const SETTINGS_KEY = "settingsV1";
export const SHARED_CONFIG_KEY = "sharedConfigV1";
export const RUNTIME_KEY = "runtimeV1";
export const CONFIG_SYNC_ALARM = "shared-config-sync";
export const PAUSE_ALARM = "pause-expired";

export const CUSTOM_RULE_ID = 200_001;
export const PAUSE_RULE_ID = 300_001;
export const TEMPORARY_PAUSE_RULE_ID_BASE = 1_000_000;

export const MESSAGE = Object.freeze({
  cooldownHeartbeat: "COOLDOWN_HEARTBEAT",
  cooldownReset: "COOLDOWN_RESET",
  cooldownStart: "COOLDOWN_START",
  getBlockContext: "GET_BLOCK_CONTEXT",
  getRuntimeStatus: "GET_RUNTIME_STATUS",
  pause: "PAUSE_10_MIN",
  resumePaused: "RESUME_PAUSED_NAVIGATION",
});
