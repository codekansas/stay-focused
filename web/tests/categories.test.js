import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CATEGORIES } from "../src/shared/categories.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(
  await fs.readFile(path.join(rootDir, "manifest.json"), "utf8"),
);
const minimumCounts = Object.freeze({
  porn: 40_000,
  gambling: 30_000,
  dating: 6_000,
  piracy: 2_800,
  "social-networks": 900,
  gaming: 33_000,
  "video-streaming": 1_200,
});
const representativeDomains = Object.freeze({
  porn: ["pornhub.com", "onlyfans.com", "skipthegames.com"],
  gambling: ["bet365.com", "stake.com", "draftkings.com"],
  dating: ["tinder.com", "bumble.com", "grindr.com"],
  piracy: ["1337x.to", "thepiratebay.org"],
  "social-networks": ["facebook.com", "linkedin.com", "tiktok.com"],
  gaming: ["steampowered.com", "roblox.com", "xbox.com"],
  "video-streaming": ["youtube.com", "netflix.com", "pornhub.com"],
});
const readDomains = async (categoryId) => {
  const text = await fs.readFile(
    path.join(rootDir, "..", "common", "categories", `${categoryId}.txt`),
    "utf8",
  );
  return text.trim().split(/\r?\n/);
};

test("the extension exposes the seven NextDNS-aligned categories", () => {
  assert.deepEqual(
    CATEGORIES.map(({ id, label }) => ({ id, label })),
    [
      { id: "porn", label: "Porn" },
      { id: "gambling", label: "Gambling" },
      { id: "dating", label: "Dating" },
      { id: "piracy", label: "Piracy" },
      { id: "social-networks", label: "Social Networks" },
      { id: "gaming", label: "Online Gaming" },
      { id: "video-streaming", label: "Video Streaming" },
    ],
  );
});

test("category snapshots are broad, deterministic, and include core services", async () => {
  for (const category of CATEGORIES) {
    const domains = await readDomains(category.id);
    assert.equal(domains.length, category.domainCount);
    assert.ok(domains.length >= minimumCounts[category.id]);
    assert.deepEqual(domains, [...new Set(domains)].sort());
    representativeDomains[category.id].forEach((domain) => {
      assert.ok(domains.includes(domain), `${category.id} should include ${domain}`);
    });
  }
});

test("social blocking excludes messaging-only services", async () => {
  const domains = new Set(await readDomains("social-networks"));
  [
    "discord.com",
    "discord.gg",
    "messenger.com",
    "signal.org",
    "skype.com",
    "slack.com",
    "telegram.org",
    "whatsapp.com",
    "zoom.us",
  ].forEach((domain) => assert.equal(domains.has(domain), false));
});

test("generated DNR rules are chunked, labeled, and declared in the manifest", async () => {
  const resources = manifest.declarative_net_request.rule_resources;
  assert.equal(resources.length, CATEGORIES.length);
  let totalRuleCount = 0;
  for (const category of CATEGORIES) {
    const resource = resources.find(({ id }) => id === category.rulesetId);
    assert.ok(resource, `missing manifest ruleset for ${category.id}`);
    const rules = JSON.parse(
      await fs.readFile(path.join(rootDir, resource.path), "utf8"),
    );
    totalRuleCount += rules.length;
    assert.deepEqual(
      rules.map(({ id }) => id),
      rules.map((_, idx) => idx + 1),
    );
    assert.equal(
      rules.reduce(
        (total, rule) => total + rule.condition.requestDomains.length,
        0,
      ),
      category.domainCount,
    );
    rules.forEach((rule) => {
      assert.ok(rule.condition.requestDomains.length <= 5_000);
      assert.equal(rule.priority, category.priority);
      assert.equal(
        rule.action.redirect.extensionPath,
        `/src/blocked/blocked.html?category=${category.id}`,
      );
    });
  }
  assert.ok(totalRuleCount < 30_000);
});
