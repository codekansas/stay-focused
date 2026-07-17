import assert from "node:assert/strict";
import test from "node:test";

import {
  domainMatches,
  getBlockMatch,
  getCategoryBlockMatch,
  normalizeDomain,
} from "../src/shared/domains.js";

test("normalizeDomain accepts domains and URLs", () => {
  assert.equal(normalizeDomain(" FACEBOOK.com "), "facebook.com");
  assert.equal(normalizeDomain("https://www.LinkedIn.com/feed?q=1"), "linkedin.com");
  assert.equal(normalizeDomain("*.news.example.com"), "news.example.com");
  assert.equal(normalizeDomain("https://münich.example"), "xn--mnich-kva.example");
});

test("normalizeDomain rejects unsupported or malformed input", () => {
  assert.throws(() => normalizeDomain(""), /Enter a domain/);
  assert.throws(() => normalizeDomain("ftp://example.com"), /HTTP or HTTPS/);
  assert.throws(() => normalizeDomain("https://user:pass@example.com"), /HTTP or HTTPS/);
  assert.throws(() => normalizeDomain("not a domain"), /valid domain/);
});

test("domainMatches includes subdomains without substring overmatching", () => {
  assert.equal(domainMatches("facebook.com", "facebook.com"), true);
  assert.equal(domainMatches("m.facebook.com", "facebook.com"), true);
  assert.equal(domainMatches("evilfacebook.com", "facebook.com"), false);
  assert.equal(domainMatches("facebook.com.evil.test", "facebook.com"), false);
});

test("runtime matching stays compact and resolves custom and category reasons", () => {
  const settings = {
    blockingEnabled: true,
    domains: ["linkedin.com"],
    categoryIds: ["gambling"],
  };
  assert.deepEqual(getBlockMatch("www.linkedin.com", settings), {
    type: "custom",
    id: "linkedin.com",
    label: "Blocked site",
  });
  assert.equal(getBlockMatch("sports.stake.com", settings), null);
  assert.deepEqual(getCategoryBlockMatch("gambling"), {
    type: "category",
    id: "gambling",
    label: "Gambling",
  });
  assert.equal(getCategoryBlockMatch("missing"), null);
  assert.equal(getBlockMatch("example.com", settings), null);
  assert.equal(
    getBlockMatch("stake.com", { ...settings, blockingEnabled: false }),
    null,
  );
});
