import assert from "node:assert/strict";
import test from "node:test";

import {
  RUNTIME_KEY,
  SETTINGS_KEY,
  SHARED_CONFIG_KEY,
} from "../src/shared/constants.js";
import {
  createConfigRepository,
  createRuntimeRepository,
} from "../src/shared/storage.js";

const createStorageArea = (initial = {}) => {
  const state = structuredClone(initial);
  return {
    state,
    async get(keys) {
      const selectedKeys = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(
        selectedKeys
          .filter((key) => Object.hasOwn(state, key))
          .map((key) => [key, structuredClone(state[key])]),
      );
    },
    async set(entries) {
      Object.assign(state, structuredClone(entries));
    },
  };
};

const nativeConfig = Object.freeze({
  version: 1,
  blockingEnabled: false,
  blockedSites: ["facebook.com"],
  blockedCategories: ["social-networks"],
  cooldownSeconds: 15,
  pauseSeconds: 60,
  upstreamDNSServers: ["9.9.9.9"],
});

test("native config is authoritative and extension edits preserve shared fields", async () => {
  const storageArea = createStorageArea({
    [SETTINGS_KEY]: {
      blockingEnabled: true,
      domains: ["local.example"],
      categoryIds: ["dating"],
    },
  });
  const initializations = [];
  const writes = [];
  const bridge = {
    initializeConfig: async (candidate) => {
      initializations.push(candidate);
      return { available: true, config: nativeConfig };
    },
    patchConfig: async (patch) => {
      writes.push(patch);
      return { available: true, config: { ...nativeConfig, ...patch } };
    },
  };
  const repository = createConfigRepository({ bridge, storageArea });

  assert.deepEqual(await repository.loadSettings(), {
    blockingEnabled: false,
    domains: ["facebook.com"],
    categoryIds: ["social-networks"],
  });
  assert.deepEqual(await repository.loadDurations(), {
    cooldownDurationMs: 15_000,
    pauseDurationMs: 60_000,
  });
  assert.deepEqual(initializations, [
    {
      version: 1,
      blockingEnabled: true,
      blockedSites: ["local.example"],
      blockedCategories: ["dating"],
      cooldownSeconds: 120,
      pauseSeconds: 600,
      upstreamDNSServers: ["1.1.1.1", "1.0.0.1"],
    },
  ]);

  const saved = await repository.saveSettings({
    blockingEnabled: true,
    domains: ["linkedin.com"],
    categoryIds: ["dating"],
  });
  assert.deepEqual(saved, {
    blockingEnabled: true,
    domains: ["linkedin.com"],
    categoryIds: ["dating"],
  });
  assert.deepEqual(writes, [
    {
      blockingEnabled: true,
      blockedSites: ["linkedin.com"],
      blockedCategories: ["dating"],
    },
  ]);
  assert.deepEqual(storageArea.state[SHARED_CONFIG_KEY], {
    ...nativeConfig,
    ...writes[0],
  });
  assert.deepEqual(storageArea.state[SETTINGS_KEY], saved);
});

test("storage fallback retains cached durations when no native host exists", async () => {
  const storageArea = createStorageArea({
    [SETTINGS_KEY]: {
      blockingEnabled: true,
      domains: ["example.com"],
      categoryIds: ["gaming"],
    },
    [SHARED_CONFIG_KEY]: {
      ...nativeConfig,
      cooldownSeconds: 20,
      pauseSeconds: 180,
    },
  });
  const bridge = {
    initializeConfig: async () => ({ available: false, config: null }),
    patchConfig: async () => ({ available: false, config: null }),
  };
  const repository = createConfigRepository({ bridge, storageArea });

  assert.deepEqual(await repository.loadSettings(), {
    blockingEnabled: true,
    domains: ["example.com"],
    categoryIds: ["gaming"],
  });
  assert.deepEqual(await repository.loadDurations(), {
    cooldownDurationMs: 20_000,
    pauseDurationMs: 180_000,
  });

  await repository.saveSettings({
    blockingEnabled: false,
    domains: [],
    categoryIds: [],
  });
  assert.equal(storageArea.state[SHARED_CONFIG_KEY].blockingEnabled, false);
  assert.equal(storageArea.state[SHARED_CONFIG_KEY].cooldownSeconds, 20);
  assert.equal(storageArea.state[SHARED_CONFIG_KEY].pauseSeconds, 180);
});

test("legacy storage atomically initializes a newly available native authority", async () => {
  const storageArea = createStorageArea({
    [SETTINGS_KEY]: {
      blockingEnabled: true,
      domains: ["legacy.example"],
      categoryIds: ["dating"],
    },
    [SHARED_CONFIG_KEY]: {
      ...nativeConfig,
      cooldownSeconds: 45,
      pauseSeconds: 300,
    },
  });
  let available = false;
  let nativeAuthority = null;
  const bridge = {
    initializeConfig: async (candidate) => {
      if (!available) {
        return { available: false, config: null };
      }
      nativeAuthority ??= structuredClone(candidate);
      return { available: true, config: nativeAuthority };
    },
    patchConfig: async () => ({ available: false, config: null }),
  };
  const repository = createConfigRepository({ bridge, storageArea });

  assert.deepEqual(await repository.loadSettings(), {
    blockingEnabled: true,
    domains: ["legacy.example"],
    categoryIds: ["dating"],
  });
  available = true;
  await repository.refresh();

  assert.deepEqual(nativeAuthority, {
    ...nativeConfig,
    blockingEnabled: true,
    blockedSites: ["legacy.example"],
    blockedCategories: ["dating"],
    cooldownSeconds: 45,
    pauseSeconds: 300,
  });
});

test("field patches preserve concurrently edited native fields", async () => {
  const storageArea = createStorageArea();
  let authority = structuredClone(nativeConfig);
  const writes = [];
  const bridge = {
    initializeConfig: async () => ({ available: true, config: authority }),
    patchConfig: async (patch) => {
      writes.push(patch);
      authority = { ...authority, ...patch };
      return { available: true, config: authority };
    },
  };
  const repository = createConfigRepository({ bridge, storageArea });
  await repository.loadConfig();
  authority = { ...authority, blockedSites: ["concurrent.example"] };

  await repository.patchSettings({ categoryIds: ["dating"] });

  assert.deepEqual(writes, [{ blockedCategories: ["dating"] }]);
  assert.deepEqual(storageArea.state[SETTINGS_KEY], {
    blockingEnabled: false,
    domains: ["concurrent.example"],
    categoryIds: ["dating"],
  });
});

test("runtime repository reconciles native pause state and commands", async () => {
  const storageArea = createStorageArea({
    [RUNTIME_KEY]: { pauseUntilMs: 1_000 },
  });
  let nativePauseUntilMs = 5_000;
  const calls = [];
  const bridge = {
    getStatus: async () => ({
      available: true,
      pauseUntilMs: nativePauseUntilMs,
    }),
    setPause: async (pauseUntilMs) => {
      calls.push(["setPause", pauseUntilMs]);
      nativePauseUntilMs = pauseUntilMs;
      return { available: true, pauseUntilMs };
    },
    clearPause: async () => {
      calls.push(["clearPause"]);
      nativePauseUntilMs = null;
      return { available: true, pauseUntilMs: null };
    },
  };
  const repository = createRuntimeRepository({ bridge, storageArea });

  assert.deepEqual(await repository.loadRuntime(), { pauseUntilMs: 5_000 });
  await repository.saveRuntime({ pauseUntilMs: 9_000 });
  await repository.saveRuntime({ pauseUntilMs: null });

  assert.deepEqual(calls, [["setPause", 9_000], ["clearPause"]]);
  assert.deepEqual(storageArea.state[RUNTIME_KEY], { pauseUntilMs: null });
});

test("runtime repository retains local pause state without a native host", async () => {
  const storageArea = createStorageArea({
    [RUNTIME_KEY]: { pauseUntilMs: 5_000 },
  });
  const bridge = {
    getStatus: async () => ({ available: false, pauseUntilMs: null }),
    setPause: async () => ({ available: false, pauseUntilMs: null }),
    clearPause: async () => ({ available: false, pauseUntilMs: null }),
  };
  const repository = createRuntimeRepository({ bridge, storageArea });

  assert.deepEqual(await repository.loadRuntime(), { pauseUntilMs: 5_000 });
  await repository.saveRuntime({ pauseUntilMs: 8_000 });
  assert.deepEqual(storageArea.state[RUNTIME_KEY], { pauseUntilMs: 8_000 });
});
