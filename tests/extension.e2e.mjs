import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(rootDir, "output", "playwright");
const profileDir = path.join(outputDir, "profile");
const runPauseFlow = process.env.SKIP_PAUSE !== "1";
const fastCooldown =
  process.env.FULL_COOLDOWN === "0" || process.env.FAST_COOLDOWN === "1";
const categoryCases = Object.freeze([
  {
    id: "porn",
    label: "Porn",
    rulesetId: "category_porn",
    url: "https://onlyfans.com/category-check",
  },
  {
    id: "gambling",
    label: "Gambling",
    rulesetId: "category_gambling",
    url: "https://stake.com/category-check",
  },
  {
    id: "dating",
    label: "Dating",
    rulesetId: "category_dating",
    url: "https://tinder.com/category-check",
  },
  {
    id: "piracy",
    label: "Piracy",
    rulesetId: "category_piracy",
    url: "https://thepiratebay.org/category-check",
  },
  {
    id: "social-networks",
    label: "Social Networks",
    rulesetId: "category_social_networks",
    url: "https://facebook.com/category-check",
  },
  {
    id: "gaming",
    label: "Online Gaming",
    rulesetId: "category_gaming",
    url: "https://steampowered.com/category-check",
  },
  {
    id: "video-streaming",
    label: "Video Streaming",
    rulesetId: "category_video_streaming",
    url: "https://youtube.com/category-check",
  },
]);

await fs.rm(profileDir, { recursive: true, force: true });
await fs.mkdir(outputDir, { recursive: true });

const context = await chromium.launchPersistentContext(profileDir, {
  headless: process.env.HEADLESS === "1",
  args: [
    `--disable-extensions-except=${rootDir}`,
    `--load-extension=${rootDir}`,
  ],
  viewport: { width: 1440, height: 960 },
});

const waitForServiceWorker = async () => {
  const existing = context.serviceWorkers()[0];
  return existing ?? context.waitForEvent("serviceworker");
};

const waitFor = async (predicate, timeoutMs = 10_000) => {
  const deadlineMs = Date.now() + timeoutMs;
  while (Date.now() < deadlineMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for extension state.");
};

try {
  const worker = await waitForServiceWorker();
  const extensionId = new URL(worker.url()).host;
  const extensionUrl = (relativePath) =>
    `chrome-extension://${extensionId}/${relativePath}`;

  await context.route("https://example.com/**", async (route) => {
    await route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Released</title><h1 id='released'>Released destination</h1>",
    });
  });

  const options = await context.newPage();
  await options.goto(extensionUrl("src/options/options.html"));
  await options.locator("#domain-input").fill("https://www.example.com/distraction");
  await options.locator("#domain-form button").click();
  await options.locator("#site-count").waitFor({ state: "visible" });
  assert.equal(await options.locator("#site-count").textContent(), "01");

  for (const categoryCase of categoryCases) {
    await options.locator(`label[for="category-${categoryCase.id}"]`).click();
  }
  assert.equal(await options.locator("#category-count").textContent(), "07");
  await waitFor(async () =>
    options.evaluate(async (expectedRulesetIds) => {
      const [dynamicRules, enabledRulesets] = await Promise.all([
        chrome.declarativeNetRequest.getDynamicRules(),
        chrome.declarativeNetRequest.getEnabledRulesets(),
      ]);
      return (
        dynamicRules.some((rule) => rule.condition.requestDomains?.includes("example.com")) &&
        expectedRulesetIds.every((rulesetId) => enabledRulesets.includes(rulesetId))
      );
    }, categoryCases.map(({ rulesetId }) => rulesetId)),
  );

  const matchOutcomes = await options.evaluate(async (cases) => {
    const outcomes = [];
    for (const categoryCase of cases) {
      const result = await chrome.declarativeNetRequest.testMatchOutcome({
        type: "main_frame",
        url: categoryCase.url,
      });
      outcomes.push(result.matchedRules.map(({ rulesetId }) => rulesetId));
    }
    return outcomes;
  }, categoryCases);
  categoryCases.forEach((categoryCase, idx) => {
    assert.ok(matchOutcomes[idx].includes(categoryCase.rulesetId));
  });
  const messagingOutcome = await options.evaluate(() =>
    chrome.declarativeNetRequest.testMatchOutcome({
      type: "main_frame",
      url: "https://whatsapp.com/",
    }),
  );
  assert.equal(messagingOutcome.matchedRules.length, 0);

  await options.evaluate(() => window.scrollTo(0, 0));
  await options.screenshot({
    path: path.join(outputDir, "options-desktop.png"),
    fullPage: true,
  });
  await options.setViewportSize({ width: 390, height: 844 });
  await options.screenshot({
    path: path.join(outputDir, "options-mobile.png"),
    fullPage: true,
  });
  await options.setViewportSize({ width: 1440, height: 960 });

  const blocked = await context.newPage();
  await blocked.bringToFront();
  const targetUrl = "https://example.com/focus-check?case=custom#original";
  await blocked.goto(targetUrl);
  await blocked.locator("#hostname").waitFor();
  assert.match(blocked.url(), new RegExp(`^chrome-extension://${extensionId}/`));
  assert.equal(await blocked.locator("#hostname").textContent(), "example.com");
  assert.equal(await blocked.locator("#match-label").textContent(), "Blocked site");
  assert.equal(await blocked.locator("#pause-button").isDisabled(), true);

  await blocked.waitForTimeout(2_100);
  const runningTimer = await blocked.locator("#timer").textContent();
  assert.notEqual(runningTimer, "02:00");

  const distraction = await context.newPage();
  await distraction.goto("data:text/html,<title>Distraction</title>");
  await distraction.bringToFront();
  await distraction.waitForTimeout(700);
  await blocked.bringToFront();
  await blocked.waitForTimeout(1_300);
  assert.match(await blocked.locator("#timer").textContent(), /^(02:00|01:59)$/);
  assert.match(await blocked.locator("#focus-status").textContent(), /focus|Timer/i);

  await blocked.screenshot({
    path: path.join(outputDir, "blocked-desktop.png"),
    fullPage: true,
  });
  await blocked.setViewportSize({ width: 390, height: 844 });
  await blocked.screenshot({
    path: path.join(outputDir, "blocked-mobile.png"),
    fullPage: true,
  });
  await blocked.setViewportSize({ width: 1440, height: 960 });

  for (const categoryCase of categoryCases) {
    const categoryPage = await context.newPage();
    await categoryPage.goto(categoryCase.url);
    await categoryPage.locator("#match-label").waitFor();
    assert.equal(
      await categoryPage.locator("#match-label").textContent(),
      categoryCase.label,
    );
    assert.equal(
      new URL(categoryPage.url()).searchParams.get("category"),
      categoryCase.id,
    );
    await categoryPage.close();
  }

  const popup = await context.newPage();
  await popup.goto(extensionUrl("src/popup/popup.html"));
  assert.equal(await popup.locator("#state-title").textContent(), "Active");
  assert.equal(await popup.locator("#set-count").textContent(), "07");
  await popup.setViewportSize({ width: 340, height: 440 });
  await popup.screenshot({ path: path.join(outputDir, "popup.png") });

  if (runPauseFlow) {
    const releasePage = await context.newPage();
    await releasePage.bringToFront();
    await releasePage.goto(targetUrl);
    await releasePage.locator("#hostname").waitFor();
    await releasePage.reload();
    await waitFor(async () =>
      releasePage.locator("#hostname").textContent().then(
        (text) => text === "example.com",
        () => false,
      ),
    );
    assert.equal(await releasePage.locator("#match-label").textContent(), "Blocked site");
    assert.equal(await releasePage.locator("#pause-button").isDisabled(), true);
    if (fastCooldown) {
      await waitFor(async () =>
        options.evaluate(async () => {
          const [activeTab] = await chrome.tabs.query({ active: true });
          const session = await chrome.storage.session.get(`cooldown:${activeTab.id}`);
          return Boolean(session[`cooldown:${activeTab.id}`]);
        }),
      );
      const cooldown = await options.evaluate(async () => {
        const [activeTab] = await chrome.tabs.query({ active: true });
        const key = `cooldown:${activeTab.id}`;
        const session = await chrome.storage.session.get(null);
        const value = session[key];
        const patched = {
          ...value,
          startedAtMs: Date.now() - 120_001,
          lastHeartbeatAtMs: Date.now(),
        };
        await chrome.storage.session.set({ [key]: patched });
        return patched;
      });
      const fastPauseResponse = await releasePage
        .evaluate(
          (token) => chrome.runtime.sendMessage({ type: "PAUSE_10_MIN", token }),
          cooldown.token,
        )
        .catch((error) => ({ navigationInterruptedResponse: error.message }));
      if (fastPauseResponse?.ok === false) {
        process.stderr.write(`${JSON.stringify({ fastPauseResponse }, null, 2)}\n`);
      }
    } else {
      await releasePage.locator("#pause-button:enabled").waitFor({
        state: "visible",
        timeout: 130_000,
      });
      await releasePage.locator("#pause-button").click();
    }
    try {
      await releasePage.locator("#released").waitFor({ timeout: 10_000 });
    } catch (error) {
      const diagnostics = await options.evaluate(async () => {
        const [runtime, sessionRules, sessionState, tabs, windows] = await Promise.all([
          chrome.storage.local.get("runtimeV1"),
          chrome.declarativeNetRequest.getSessionRules(),
          chrome.storage.session.get(null),
          chrome.tabs.query({}),
          chrome.windows.getAll(),
        ]);
        return {
          runtime,
          sessionRules,
          sessionState,
          tabs: tabs.map((tab) => ({ id: tab.id, active: tab.active, windowId: tab.windowId })),
          windows: windows.map((window) => ({ id: window.id, focused: window.focused })),
        };
      });
      const status = await releasePage.locator("#focus-status").textContent().catch(() => null);
      process.stderr.write(
        `${JSON.stringify({ url: releasePage.url(), status, diagnostics }, null, 2)}\n`,
      );
      throw error;
    }
    assert.equal(releasePage.url(), targetUrl);

    const runtime = await options.evaluate(async () => {
      const result = await chrome.storage.local.get("runtimeV1");
      return result.runtimeV1;
    });
    const pauseDurationMs = runtime.pauseUntilMs - Date.now();
    assert.ok(pauseDurationMs > 590_000 && pauseDurationMs <= 600_000);

    await waitFor(async () =>
      options.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        return rules.length === 0;
      }),
    );

    const pausedNavigationUrls = [];
    const recordPausedNavigation = (frame) => {
      if (frame === releasePage.mainFrame()) {
        pausedNavigationUrls.push(frame.url());
      }
    };
    releasePage.on("framenavigated", recordPausedNavigation);
    await releasePage
      .goto("https://example.com/paused-interstitial")
      .catch(() => undefined);
    await releasePage.locator("#released").waitFor();
    releasePage.off("framenavigated", recordPausedNavigation);
    assert.equal(releasePage.url(), "https://example.com/paused-interstitial");
    assert.ok(
      pausedNavigationUrls.some((url) =>
        url.includes("/src/blocked/blocked.html?category=custom"),
      ),
    );
    await waitFor(async () =>
      options.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        return rules.length === 0;
      }),
    );

    await options.evaluate(async () => {
      await chrome.storage.local.set({ runtimeV1: { pauseUntilMs: Date.now() - 1 } });
    });
    await waitFor(async () =>
      options.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        return rules.length === 0;
      }),
    );

    await releasePage.goto("https://example.com/blocked-again");
    await releasePage.locator("#hostname").waitFor();
    assert.match(releasePage.url(), new RegExp(`^chrome-extension://${extensionId}/`));
  }

  const runLabel = !runPauseFlow
    ? "short flow"
    : fastCooldown
      ? "accelerated cooldown flow"
      : "full 120-second cooldown";
  process.stdout.write(`Extension E2E passed (${runLabel}).\n`);
} finally {
  await context.close();
}
