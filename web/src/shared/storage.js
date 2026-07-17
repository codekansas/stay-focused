import {
  CATEGORY_BY_ID,
  LEGACY_CATEGORY_ID_ALIASES,
} from "./categories.js";
import {
  MAX_CUSTOM_DOMAINS,
  RUNTIME_KEY,
  SETTINGS_KEY,
  SHARED_CONFIG_KEY,
} from "./constants.js";
import { normalizeDomain } from "./domains.js";
import {
  DEFAULT_SHARED_CONFIG,
  getConfigDurations,
  sanitizeSharedConfig,
} from "./native-config.js";
import { nativeBridge } from "./native-bridge.js";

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

export const configToSettings = (config) => {
  const sanitized = sanitizeSharedConfig(config);
  return sanitizeSettings({
    blockingEnabled: sanitized.blockingEnabled,
    domains: sanitized.blockedSites,
    categoryIds: sanitized.blockedCategories,
  });
};

export const configWithSettings = (config, settings) => {
  const sanitizedConfig = sanitizeSharedConfig(config);
  const sanitized = sanitizeSettings(settings);
  return sanitizeSharedConfig({
    ...sanitizedConfig,
    blockingEnabled: sanitized.blockingEnabled,
    blockedSites: sanitized.domains,
    blockedCategories: sanitized.categoryIds,
  });
};

const hasOwn = (candidate, key) =>
  candidate !== null &&
  typeof candidate === "object" &&
  Object.hasOwn(candidate, key);

export const sanitizeSettingsPatch = (candidate) => {
  const patch = {};
  if (hasOwn(candidate, "blockingEnabled")) {
    patch.blockingEnabled = candidate.blockingEnabled !== false;
  }
  if (hasOwn(candidate, "domains")) {
    patch.domains = sanitizeSettings({ domains: candidate.domains }).domains;
  }
  if (hasOwn(candidate, "categoryIds")) {
    patch.categoryIds = sanitizeSettings({ categoryIds: candidate.categoryIds })
      .categoryIds;
  }
  return patch;
};

const settingsPatchToConfigPatch = (settingsPatch) => {
  const patch = {};
  if (hasOwn(settingsPatch, "blockingEnabled")) {
    patch.blockingEnabled = settingsPatch.blockingEnabled;
  }
  if (hasOwn(settingsPatch, "domains")) {
    patch.blockedSites = settingsPatch.domains;
  }
  if (hasOwn(settingsPatch, "categoryIds")) {
    patch.blockedCategories = settingsPatch.categoryIds;
  }
  return patch;
};

export const createConfigRepository = ({ bridge, storageArea }) => {
  let configPromise = null;
  let nativeAuthorityInitialized = false;

  const persistMirror = async (config) => {
    const sanitized = sanitizeSharedConfig(config);
    await storageArea.set({
      [SETTINGS_KEY]: configToSettings(sanitized),
      [SHARED_CONFIG_KEY]: sanitized,
    });
    return sanitized;
  };

  const loadFallbackConfig = async () => {
    const stored = await storageArea.get([SETTINGS_KEY, SHARED_CONFIG_KEY]);
    const cachedConfig = sanitizeSharedConfig(
      stored[SHARED_CONFIG_KEY] ?? DEFAULT_SHARED_CONFIG,
    );
    return stored[SETTINGS_KEY]
      ? configWithSettings(cachedConfig, stored[SETTINGS_KEY])
      : cachedConfig;
  };

  const loadConfigFromAuthority = async () => {
    const fallbackConfig = await loadFallbackConfig();
    const nativeResult = await bridge.initializeConfig(fallbackConfig);
    nativeAuthorityInitialized = nativeResult.available;
    const config = nativeResult.available
      ? sanitizeSharedConfig(nativeResult.config)
      : fallbackConfig;
    return persistMirror(config);
  };

  const loadConfig = () => {
    if (configPromise) {
      return configPromise;
    }
    const pending = loadConfigFromAuthority().catch((error) => {
      if (configPromise === pending) {
        configPromise = null;
      }
      throw error;
    });
    configPromise = pending;
    return pending;
  };

  const patchSettings = async (candidate) => {
    const settingsPatch = sanitizeSettingsPatch(candidate);
    const currentConfig = await loadConfig();
    const currentSettings = configToSettings(currentConfig);
    const desiredConfig = configWithSettings(currentConfig, {
      ...currentSettings,
      ...settingsPatch,
    });

    if (!nativeAuthorityInitialized) {
      const initialization = await bridge.initializeConfig(currentConfig);
      nativeAuthorityInitialized = initialization.available;
      if (initialization.available) {
        configPromise = Promise.resolve(sanitizeSharedConfig(initialization.config));
      }
    }

    const nativeResult = nativeAuthorityInitialized
      ? await bridge.patchConfig(settingsPatchToConfigPatch(settingsPatch))
      : { available: false, config: null };
    if (!nativeResult.available) {
      nativeAuthorityInitialized = false;
    }
    const authoritativeConfig = nativeResult.available
      ? sanitizeSharedConfig(nativeResult.config)
      : desiredConfig;
    configPromise = Promise.resolve(authoritativeConfig);
    await persistMirror(authoritativeConfig);
    return configToSettings(authoritativeConfig);
  };

  const saveSettings = (settings) =>
    patchSettings(sanitizeSettings(settings));

  return Object.freeze({
    invalidate: () => {
      configPromise = null;
    },
    loadConfig,
    loadDurations: async () => getConfigDurations(await loadConfig()),
    loadSettings: async () => configToSettings(await loadConfig()),
    patchSettings,
    refresh: () => {
      configPromise = null;
      return loadConfig();
    },
    saveSettings,
  });
};

let defaultConfigRepository = null;
const getDefaultConfigRepository = () => {
  defaultConfigRepository ??= createConfigRepository({
    bridge: nativeBridge,
    storageArea: chrome.storage.local,
  });
  return defaultConfigRepository;
};

export const invalidateConfigCache = () =>
  getDefaultConfigRepository().invalidate();

export const loadSharedConfig = () =>
  getDefaultConfigRepository().loadConfig();

export const refreshSharedConfig = () =>
  getDefaultConfigRepository().refresh();

export const loadDurations = () =>
  getDefaultConfigRepository().loadDurations();

export const loadSettings = () =>
  getDefaultConfigRepository().loadSettings();

export const saveSettings = (settings) =>
  getDefaultConfigRepository().saveSettings(settings);

export const patchSettings = (settingsPatch) =>
  getDefaultConfigRepository().patchSettings(settingsPatch);

export const createRuntimeRepository = ({ bridge, storageArea }) => {
  let runtimePromise = null;

  const persistMirror = async (runtime) => {
    const sanitized = sanitizeRuntime(runtime);
    await storageArea.set({ [RUNTIME_KEY]: sanitized });
    return sanitized;
  };

  const loadFallbackRuntime = async () => {
    const stored = await storageArea.get(RUNTIME_KEY);
    return sanitizeRuntime(stored[RUNTIME_KEY] ?? DEFAULT_RUNTIME);
  };

  const loadRuntimeFromAuthority = async () => {
    const nativeResult = await bridge.getStatus();
    const runtime = nativeResult.available
      ? sanitizeRuntime({ pauseUntilMs: nativeResult.pauseUntilMs })
      : await loadFallbackRuntime();
    return persistMirror(runtime);
  };

  const loadRuntime = () => {
    if (runtimePromise) {
      return runtimePromise;
    }
    const pending = loadRuntimeFromAuthority().catch((error) => {
      if (runtimePromise === pending) {
        runtimePromise = null;
      }
      throw error;
    });
    runtimePromise = pending;
    return pending;
  };

  const saveRuntime = async (runtime) => {
    const desiredRuntime = sanitizeRuntime(runtime);
    const nativeResult = desiredRuntime.pauseUntilMs === null
      ? await bridge.clearPause()
      : await bridge.setPause(desiredRuntime.pauseUntilMs);
    const authoritativeRuntime = nativeResult.available
      ? sanitizeRuntime({ pauseUntilMs: nativeResult.pauseUntilMs })
      : desiredRuntime;
    runtimePromise = Promise.resolve(authoritativeRuntime);
    return persistMirror(authoritativeRuntime);
  };

  return Object.freeze({
    invalidate: () => {
      runtimePromise = null;
    },
    loadRuntime,
    refresh: () => {
      runtimePromise = null;
      return loadRuntime();
    },
    saveRuntime,
  });
};

let defaultRuntimeRepository = null;
const getDefaultRuntimeRepository = () => {
  defaultRuntimeRepository ??= createRuntimeRepository({
    bridge: nativeBridge,
    storageArea: chrome.storage.local,
  });
  return defaultRuntimeRepository;
};

export const invalidateRuntimeCache = () =>
  getDefaultRuntimeRepository().invalidate();

export const refreshRuntime = () =>
  getDefaultRuntimeRepository().refresh();

export const loadRuntime = () =>
  getDefaultRuntimeRepository().loadRuntime();

export const saveRuntime = (runtime) =>
  getDefaultRuntimeRepository().saveRuntime(runtime);
