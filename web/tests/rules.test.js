import assert from "node:assert/strict";
import test from "node:test";

import { CATEGORIES } from "../src/shared/categories.js";
import { CUSTOM_RULE_ID, PAUSE_RULE_ID } from "../src/shared/constants.js";
import {
  createCustomRule,
  createGlobalPauseRule,
  createPauseRule,
  getTargetRulesetIds,
} from "../src/shared/rules.js";
import { sanitizeSettings } from "../src/shared/storage.js";

test("custom rules redirect only main-frame requests for normalized domains", () => {
  assert.equal(createCustomRule([]), null);
  assert.deepEqual(createCustomRule(["facebook.com", "linkedin.com"]), {
    id: CUSTOM_RULE_ID,
    priority: 90,
    action: {
      type: "redirect",
      redirect: {
        extensionPath: "/src/blocked/blocked.html?category=custom",
      },
    },
    condition: {
      requestDomains: ["facebook.com", "linkedin.com"],
      resourceTypes: ["main_frame"],
    },
  });
});

test("pause rule is scoped to one blocked domain in one tab", () => {
  assert.deepEqual(
    createPauseRule({ domain: "example.com", ruleId: PAUSE_RULE_ID, tabId: 42 }),
    {
    id: PAUSE_RULE_ID,
    priority: 100,
    action: { type: "allow" },
    condition: {
      requestDomains: ["example.com"],
      resourceTypes: ["main_frame"],
      tabIds: [42],
    },
    },
  );
});

test("global pause rule outranks blocking rules for main-frame navigation", () => {
  assert.deepEqual(createGlobalPauseRule(), {
    id: PAUSE_RULE_ID,
    priority: 100,
    action: { type: "allow" },
    condition: {
      resourceTypes: ["main_frame"],
    },
  });
});

test("settings sanitation normalizes, deduplicates, and repairs categories", () => {
  assert.deepEqual(
    sanitizeSettings({
      blockingEnabled: false,
      domains: ["WWW.Facebook.com", "facebook.com", "bad domain"],
      categoryIds: [
        "gambling",
        "missing",
        "gambling",
        "pornography",
        "social-media",
      ],
    }),
    {
      blockingEnabled: false,
      domains: ["facebook.com"],
      categoryIds: ["gambling", "porn", "social-networks"],
    },
  );
});

test("category rulesets follow enabled category settings", () => {
  assert.deepEqual(
    getTargetRulesetIds({
      blockingEnabled: true,
      domains: [],
      categoryIds: ["porn", "social-networks"],
    }),
    ["category_porn", "category_social_networks"],
  );
  assert.deepEqual(
    getTargetRulesetIds({
      blockingEnabled: false,
      domains: [],
      categoryIds: CATEGORIES.map((category) => category.id),
    }),
    [],
  );
});
