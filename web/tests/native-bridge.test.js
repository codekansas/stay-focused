import assert from "node:assert/strict";
import test from "node:test";

import {
  createNativeBridge,
  NATIVE_HOST_NAME,
} from "../src/shared/native-bridge.js";

const config = Object.freeze({
  version: 1,
  blockingEnabled: true,
  blockedSites: [],
  blockedCategories: [],
  cooldownSeconds: 120,
  pauseSeconds: 600,
  upstreamDNSServers: ["1.1.1.1", "1.0.0.1"],
});

test("native bridge uses the fixed host and protocol envelopes", async () => {
  const calls = [];
  const bridge = createNativeBridge({
    sendNativeMessage: async (hostName, message) => {
      calls.push({ hostName, message });
      return ["getStatus", "setPause", "clearPause"].includes(message.type)
        ? { ok: true, pausedUntil: message.pausedUntil ?? null }
        : { ok: true, config };
    },
  });

  assert.deepEqual(await bridge.getConfig(), { available: true, config });
  assert.deepEqual(await bridge.initializeConfig(config), {
    available: true,
    config,
  });
  assert.deepEqual(await bridge.patchConfig({ blockingEnabled: false }), {
    available: true,
    config,
  });
  assert.deepEqual(await bridge.setConfig(config), { available: true, config });
  assert.deepEqual(await bridge.getStatus(), {
    available: true,
    pauseUntilMs: null,
  });
  assert.deepEqual(await bridge.setPause(12_345_000), {
    available: true,
    pauseUntilMs: 12_345_000,
  });
  assert.deepEqual(await bridge.clearPause(), {
    available: true,
    pauseUntilMs: null,
  });
  assert.deepEqual(calls, [
    { hostName: NATIVE_HOST_NAME, message: { type: "getConfig" } },
    {
      hostName: NATIVE_HOST_NAME,
      message: { type: "initializeConfig", config },
    },
    {
      hostName: NATIVE_HOST_NAME,
      message: { type: "patchConfig", patch: { blockingEnabled: false } },
    },
    {
      hostName: NATIVE_HOST_NAME,
      message: { type: "setConfig", config },
    },
    { hostName: NATIVE_HOST_NAME, message: { type: "getStatus" } },
    {
      hostName: NATIVE_HOST_NAME,
      message: { type: "setPause", pausedUntil: 12_345 },
    },
    { hostName: NATIVE_HOST_NAME, message: { type: "clearPause" } },
  ]);
});

test("missing native host is an explicit fallback signal", async () => {
  const bridge = createNativeBridge({
    sendNativeMessage: async () => {
      throw new Error("Specified native messaging host not found.");
    },
  });

  assert.deepEqual(await bridge.getConfig(), {
    available: false,
    config: null,
  });
});

test("stale native host manifests use the explicit fallback", async () => {
  for (const message of [
    "Failed to start native messaging host.",
    "Native host has exited.",
  ]) {
    const bridge = createNativeBridge({
      sendNativeMessage: async () => {
        throw new Error(message);
      },
    });
    assert.deepEqual(await bridge.getStatus(), {
      available: false,
      pauseUntilMs: null,
    });
  }
});

test("native bridge does not hide protocol failures", async () => {
  const protocolFailure = createNativeBridge({
    sendNativeMessage: async () => ({ ok: false, error: "Invalid config." }),
  });
  await assert.rejects(protocolFailure.getConfig(), /Invalid config/);
});
