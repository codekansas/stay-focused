import {
  CATEGORY_BY_ID,
  LEGACY_CATEGORY_ID_ALIASES,
} from "./categories.js";
import { COMMON_CONFIG_DEFAULTS } from "./common-data.js";
import { normalizeDomain } from "./domains.js";

export const SHARED_CONFIG_VERSION = COMMON_CONFIG_DEFAULTS.version;
export const DEFAULT_UPSTREAM_DNS_SERVERS = Object.freeze([
  ...COMMON_CONFIG_DEFAULTS.upstreamDNSServers,
]);

const sanitizeStringList = (candidate, fallback = [], maximumLength = Infinity) => {
  if (!Array.isArray(candidate)) {
    return [...fallback];
  }
  return [
    ...new Set(
      candidate
        .filter((value) => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ].slice(0, maximumLength);
};

const sanitizeDurationSeconds = (candidate, fallback) =>
  Number.isSafeInteger(candidate) && candidate >= 1 && candidate <= 86_400
    ? candidate
    : fallback;

const sanitizeBlockedSites = (candidate) => {
  const domains = [];
  for (const input of sanitizeStringList(candidate)) {
    try {
      const domain = normalizeDomain(input);
      if (!domains.includes(domain)) {
        domains.push(domain);
      }
    } catch {
      // Native config is validated at the host; this protects cached fallback data.
    }
  }
  return domains.slice(0, 500);
};

const sanitizeBlockedCategories = (candidate) => [
  ...new Set(
    sanitizeStringList(candidate)
      .map((categoryId) => LEGACY_CATEGORY_ID_ALIASES[categoryId] ?? categoryId)
      .filter((categoryId) => CATEGORY_BY_ID.has(categoryId)),
  ),
];

const sanitizeUpstreamServers = (candidate) => {
  const servers = sanitizeStringList(candidate, [], 4).filter(
    (server) => server.length >= 2 && server.length <= 45,
  );
  return servers.length > 0 ? servers : [...DEFAULT_UPSTREAM_DNS_SERVERS];
};

export const DEFAULT_SHARED_CONFIG = Object.freeze({
  ...COMMON_CONFIG_DEFAULTS,
  blockedSites: Object.freeze([...COMMON_CONFIG_DEFAULTS.blockedSites]),
  blockedCategories: Object.freeze([
    ...COMMON_CONFIG_DEFAULTS.blockedCategories,
  ]),
  upstreamDNSServers: DEFAULT_UPSTREAM_DNS_SERVERS,
});

export const sanitizeSharedConfig = (candidate) => ({
  version: SHARED_CONFIG_VERSION,
  blockingEnabled: candidate?.blockingEnabled !== false,
  blockedSites: sanitizeBlockedSites(candidate?.blockedSites),
  blockedCategories: sanitizeBlockedCategories(candidate?.blockedCategories),
  cooldownSeconds: sanitizeDurationSeconds(
    candidate?.cooldownSeconds,
    DEFAULT_SHARED_CONFIG.cooldownSeconds,
  ),
  pauseSeconds: sanitizeDurationSeconds(
    candidate?.pauseSeconds,
    DEFAULT_SHARED_CONFIG.pauseSeconds,
  ),
  upstreamDNSServers: sanitizeUpstreamServers(candidate?.upstreamDNSServers),
});

export const getConfigDurations = (config) => {
  const sanitized = sanitizeSharedConfig(config);
  return {
    cooldownDurationMs: sanitized.cooldownSeconds * 1_000,
    pauseDurationMs: sanitized.pauseSeconds * 1_000,
  };
};
