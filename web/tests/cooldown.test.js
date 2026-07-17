import assert from "node:assert/strict";
import test from "node:test";

import {
  formatDuration,
  formatDurationLabel,
  getCooldownSnapshot,
} from "../src/shared/cooldown.js";

test("cooldown snapshots clamp progress and eligibility", () => {
  assert.deepEqual(
    getCooldownSnapshot({ durationMs: 120_000, nowMs: 500, startedAtMs: null }),
    {
      elapsedMs: 0,
      progress: 0,
      remainingMs: 120_000,
      eligible: false,
    },
  );

  assert.deepEqual(
    getCooldownSnapshot({ durationMs: 120_000, nowMs: 70_000, startedAtMs: 10_000 }),
    {
      elapsedMs: 60_000,
      progress: 0.5,
      remainingMs: 60_000,
      eligible: false,
    },
  );

  assert.deepEqual(
    getCooldownSnapshot({ durationMs: 120_000, nowMs: 150_000, startedAtMs: 10_000 }),
    {
      elapsedMs: 140_000,
      progress: 1,
      remainingMs: 0,
      eligible: true,
    },
  );
});
test("formatDuration uses timer-style ceiling semantics", () => {
  assert.equal(formatDuration(120_000), "02:00");
  assert.equal(formatDuration(119_001), "02:00");
  assert.equal(formatDuration(119_000), "01:59");
  assert.equal(formatDuration(0), "00:00");
});

test("formatDurationLabel selects exact human units", () => {
  assert.equal(formatDurationLabel(1_000), "1 second");
  assert.equal(formatDurationLabel(45_000), "45 seconds");
  assert.equal(formatDurationLabel(120_000), "2 minutes");
  assert.equal(formatDurationLabel(3_600_000), "1 hour");
});
