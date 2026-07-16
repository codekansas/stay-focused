import {
  CATEGORY_BY_ID,
  LEGACY_CATEGORY_ID_ALIASES,
} from "./categories.js";
import { MAX_CUSTOM_DOMAINS, RUNTIME_KEY, SETTINGS_KEY } from "./constants.js";
import { normalizeDomain } from "./domains.js";

export const DEFAULT_SETTINGS = Object.freeze({
  blockingEnabled: true,
  domains: Object.freeze([]),
  categoryIds: Object.freeze([]),
});

export const DEFAULT_RUNTIME = Object.freeze({
  pauseUntilMs: null,
});

export const sanitizeSettings = (candidate) => {
  const rawDomains = Array.isArray(candidate?.domains) ? candidate.domains : [];
  const domains = [];
  for (const input of rawDomains) {
    try {
      const domain = normalizeDomain(input);
      if (!domains.includes(domain)) {
        domains.push(domain);
      }
    } catch {
      // Invalid persisted entries are omitted during schema repair.
    }
  }

  const rawCategoryIds = Array.isArray(candidate?.categoryIds)
    ? candidate.categoryIds
    : [];
  const categoryIds = [
    ...new Set(
      rawCategoryIds.map(
        (categoryId) => LEGACY_CATEGORY_ID_ALIASES[categoryId] ?? categoryId,
      ),
    ),
  ].filter((categoryId) => CATEGORY_BY_ID.has(categoryId));

  return {
    blockingEnabled: candidate?.blockingEnabled !== false,
    domains: domains.slice(0, MAX_CUSTOM_DOMAINS),
    categoryIds,
  };
};

export const sanitizeRuntime = (candidate) => ({
  pauseUntilMs:
    Number.isFinite(candidate?.pauseUntilMs) && candidate.pauseUntilMs > 0
      ? candidate.pauseUntilMs
      : null,
});

export const loadSettings = async () => {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  return sanitizeSettings(result[SETTINGS_KEY] ?? DEFAULT_SETTINGS);
};

export const saveSettings = async (settings) => {
  const sanitized = sanitizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: sanitized });
  return sanitized;
};

export const loadRuntime = async () => {
  const result = await chrome.storage.local.get(RUNTIME_KEY);
  return sanitizeRuntime(result[RUNTIME_KEY] ?? DEFAULT_RUNTIME);
};

export const saveRuntime = async (runtime) => {
  const sanitized = sanitizeRuntime(runtime);
  await chrome.storage.local.set({ [RUNTIME_KEY]: sanitized });
  return sanitized;
};
