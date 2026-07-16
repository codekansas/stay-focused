import assert from "node:assert/strict";
import test from "node:test";

import { getCategoryConfigSha256 } from "../scripts/category-sources.mjs";

const createConfig = () => ({
  excludeDomains: ["messenger.example", "chat.example"],
  includeDomains: ["manual-b.example", "manual-a.example"],
  sources: [
    {
      filePath: "lists/second",
      format: "hosts",
      sourceId: "second",
      url: "https://example.test/second",
    },
    {
      filePath: "lists/first",
      format: "domains",
      sourceId: "first",
      url: "https://example.test/first",
    },
  ],
});

test("category config provenance is canonical and covers transformation inputs", () => {
  const config = createConfig();
  const sha256 = getCategoryConfigSha256(config);
  assert.match(sha256, /^[a-f\d]{64}$/);
  assert.equal(
    getCategoryConfigSha256({
      ...config,
      excludeDomains: [...config.excludeDomains].reverse(),
      includeDomains: [...config.includeDomains].reverse(),
      sources: [...config.sources].reverse(),
    }),
    sha256,
  );

  const changedConfigs = [
    { ...config, excludeDomains: [...config.excludeDomains, "new.example"] },
    { ...config, includeDomains: [...config.includeDomains, "new.example"] },
    {
      ...config,
      sources: config.sources.map((source, idx) =>
        idx === 0 ? { ...source, format: "domains" } : source,
      ),
    },
    {
      ...config,
      sources: config.sources.map((source, idx) =>
        idx === 0 ? { ...source, url: `${source.url}?revision=2` } : source,
      ),
    },
  ];
  changedConfigs.forEach((changedConfig) => {
    assert.notEqual(getCategoryConfigSha256(changedConfig), sha256);
  });
});
