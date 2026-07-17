import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SHARED_CONFIG,
  getConfigDurations,
  sanitizeSharedConfig,
} from "../src/shared/native-config.js";
import {
  configToSettings,
  configWithSettings,
} from "../src/shared/storage.js";

test("shared config maps native fields to extension settings and durations", () => {
  const config = sanitizeSharedConfig({
    version: 1,
    blockingEnabled: false,
    blockedSites: [" WWW.Facebook.com ", "facebook.com", "bad domain"],
    blockedCategories: ["social-media", "gambling", "missing"],
    cooldownSeconds: 45,
    pauseSeconds: 90,
    upstreamDNSServers: ["9.9.9.9", " 9.9.9.9 ", "149.112.112.112"],
  });

  assert.deepEqual(configToSettings(config), {
    blockingEnabled: false,
    domains: ["facebook.com"],
    categoryIds: ["social-networks", "gambling"],
  });
  assert.deepEqual(getConfigDurations(config), {
    cooldownDurationMs: 45_000,
    pauseDurationMs: 90_000,
  });
  assert.deepEqual(config.upstreamDNSServers, ["9.9.9.9", "149.112.112.112"]);
});

test("extension setting edits preserve native-only config fields", () => {
  const config = configWithSettings(
    {
      ...DEFAULT_SHARED_CONFIG,
      cooldownSeconds: 30,
      pauseSeconds: 300,
      upstreamDNSServers: ["9.9.9.9"],
    },
    {
      blockingEnabled: true,
      domains: ["linkedin.com"],
      categoryIds: ["dating"],
    },
  );

  assert.deepEqual(config, {
    version: 1,
    blockingEnabled: true,
    blockedSites: ["linkedin.com"],
    blockedCategories: ["dating"],
    cooldownSeconds: 30,
    pauseSeconds: 300,
    upstreamDNSServers: ["9.9.9.9"],
  });
});

test("invalid duration fields repair to schema defaults", () => {
  const config = sanitizeSharedConfig({
    cooldownSeconds: 0,
    pauseSeconds: 2.5,
  });
  assert.equal(config.cooldownSeconds, 120);
  assert.equal(config.pauseSeconds, 600);
});
