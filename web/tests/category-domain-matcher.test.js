import assert from "node:assert/strict";
import test from "node:test";

import { createCategoryDomainMatcher } from "../src/shared/category-domain-matcher.js";

const rulesWithDomains = (...requestDomains) => [
  {
    condition: { requestDomains },
  },
];

test("category matcher handles exact hosts and subdomains", async () => {
  const matchCategory = createCategoryDomainMatcher({
    loadRules: async ({ id }) =>
      id === "social-networks" ? rulesWithDomains("x.com", "twitter.com") : [],
  });

  assert.equal(
    (await matchCategory("x.com", ["social-networks"]))?.id,
    "social-networks",
  );
  assert.equal(
    (await matchCategory("mobile.twitter.com", ["social-networks"]))?.id,
    "social-networks",
  );
  assert.equal(
    (await matchCategory("WWW.X.COM.", ["social-networks"]))?.id,
    "social-networks",
  );
  assert.equal(await matchCategory("notx.com", ["social-networks"]), null);
});

test("category matcher flattens rule chunks and ignores malformed conditions", async () => {
  const matchCategory = createCategoryDomainMatcher({
    loadRules: async () => [
      { condition: { requestDomains: ["first.example"] } },
      { condition: {} },
      null,
      { condition: { requestDomains: ["second.example"] } },
    ],
  });

  assert.equal(
    (await matchCategory("sub.second.example", ["dating"]))?.id,
    "dating",
  );
});

test("category matcher follows category priority instead of caller order", async () => {
  const calls = [];
  const matchCategory = createCategoryDomainMatcher({
    loadRules: async ({ id }) => {
      calls.push(id);
      return rulesWithDomains("overlap.example");
    },
  });

  assert.equal(
    (
      await matchCategory("overlap.example", [
        "video-streaming",
        "social-networks",
        "porn",
      ])
    )?.id,
    "porn",
  );
  assert.deepEqual(calls, ["porn"]);
});

test("category matcher lazily caches each category", async () => {
  const calls = [];
  const matchCategory = createCategoryDomainMatcher({
    loadRules: async ({ id }) => {
      calls.push(id);
      return rulesWithDomains("x.com");
    },
  });

  await matchCategory("x.com", ["social-networks"]);
  await matchCategory("www.x.com", ["social-networks"]);
  assert.deepEqual(calls, ["social-networks"]);

  assert.equal(await matchCategory("x.com", []), null);
  assert.deepEqual(calls, ["social-networks"]);
});

test("category matcher retries a failed category load", async () => {
  let attempts = 0;
  const matchCategory = createCategoryDomainMatcher({
    loadRules: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("temporary read failure");
      }
      return rulesWithDomains("x.com");
    },
  });

  await assert.rejects(
    matchCategory("x.com", ["social-networks"]),
    /temporary read failure/,
  );
  assert.equal(
    (await matchCategory("x.com", ["social-networks"]))?.id,
    "social-networks",
  );
  assert.equal(attempts, 2);
});
