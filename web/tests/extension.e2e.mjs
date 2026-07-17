import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(rootDir, "output", "playwright");
const profileDir = path.join(outputDir, "profile");
const extensionDir = path.join(os.tmpdir(), `stay-focused-extension-${process.pid}`);
const installedExtensionId = "koihkdibnjfhgjdenpbmpbfjejfmedhk";
const headlessNew = process.env.HEADLESS_NEW === "1";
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
const socialNetworkCases = Object.freeze([
  "https://x.com/category-check",
  "https://www.x.com/category-check",
  "https://twitter.com/category-check",
  "https://mobile.twitter.com/category-check",
]);

await fs.rm(profileDir, { recursive: true, force: true });
await fs.rm(extensionDir, { recursive: true, force: true });
await fs.mkdir(outputDir, { recursive: true });
await fs.cp(rootDir, extensionDir, {
  recursive: true,
  filter: (sourcePath) => {
    const relativePath = path.relative(rootDir, sourcePath);
    return ![
      "node_modules",
      `node_modules${path.sep}`,
      "output",
      `output${path.sep}`,
    ].some((excludedPath) => relativePath.startsWith(excludedPath));
  },
});
const testManifestPath = path.join(extensionDir, "manifest.json");
const testManifest = JSON.parse(await fs.readFile(testManifestPath, "utf8"));
delete testManifest.key;
await fs.writeFile(testManifestPath, `${JSON.stringify(testManifest, null, 2)}\n`);

const context = await chromium.launchPersistentContext(profileDir, {
  headless: process.env.HEADLESS === "1",
  args: [
    ...(headlessNew ? ["--headless=new"] : []),
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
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
  assert.notEqual(extensionId, installedExtensionId);
  const extensionUrl = (relativePath) =>
    `chrome-extension://${extensionId}/${relativePath}`;

  await context.route("https://example.com/**", async (route) => {
    await route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Released</title><h1 id='released'>Released destination</h1>",
    });
  });
  await context.route("https://x.com/**", async (route) => {
    const replaceStateScript =
      new URL(route.request().url()).pathname === "/pause-expiry"
        ? '<script>history.replaceState({}, "", "/pause-expiry?boot=history")</script>'
        : "";
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>X shell</title><h1 id="x-shell">X shell</h1>${replaceStateScript}`,
    });
  });

  const options = await context.newPage();
  await options.goto(extensionUrl("src/options/options.html"));
  const primaryWindowId = await options.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    return tab.windowId;
  });
  const focusChromeWindow = async (windowId) => {
    await options.evaluate(
      (targetWindowId) =>
        chrome.windows.update(targetWindowId, { focused: true }),
      windowId,
    );
    await waitFor(() =>
      options.evaluate(
        async (targetWindowId) =>
          (await chrome.windows.get(targetWindowId)).focused,
        windowId,
      ),
    );
  };
  await focusChromeWindow(primaryWindowId);
  await options.locator("#domain-input").fill("https://www.example.com/distraction");
  await options.locator("#domain-form button").click();
  await options.locator("#site-count").waitFor({ state: "visible" });
  assert.equal(await options.locator("#site-count").textContent(), "01");

  const xSpaPage = await context.newPage();
  await xSpaPage.goto("https://x.com/home");
  await xSpaPage.locator("#x-shell").waitFor();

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
  const socialNetworkOutcomes = await options.evaluate(async (urls) => {
    const outcomes = [];
    for (const url of urls) {
      const result = await chrome.declarativeNetRequest.testMatchOutcome({
        type: "main_frame",
        url,
      });
      outcomes.push(result.matchedRules.map(({ rulesetId }) => rulesetId));
    }
    return outcomes;
  }, socialNetworkCases);
  socialNetworkOutcomes.forEach((rulesetIds) => {
    assert.ok(rulesetIds.includes("category_social_networks"));
  });
  const messagingOutcome = await options.evaluate(() =>
    chrome.declarativeNetRequest.testMatchOutcome({
      type: "main_frame",
      url: "https://whatsapp.com/",
    }),
  );
  assert.equal(messagingOutcome.matchedRules.length, 0);

  if (!xSpaPage.url().startsWith(`chrome-extension://${extensionId}/`)) {
    await xSpaPage
      .evaluate(() => window.history.pushState({}, "", "/explore"))
      .catch(() => undefined);
  }
  await xSpaPage.locator("#match-label").waitFor({ timeout: 10_000 });
  assert.equal(
    await xSpaPage.locator("#match-label").textContent(),
    "Social Networks",
  );
  assert.equal(
    new URL(xSpaPage.url()).searchParams.get("category"),
    "social-networks",
  );
  await xSpaPage.close();

  const historyRuleId = 900_001;
  const xHistoryPage = await context.newPage();
  await xHistoryPage.goto(extensionUrl("src/popup/popup.html"));
  const xHistoryTabId = await xHistoryPage.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    return tab.id;
  });
  await options.evaluate(
    async ({ ruleId, tabId }) => {
      await Promise.all([
        chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [ruleId],
          addRules: [
            {
              id: ruleId,
              priority: 1_000,
              action: { type: "allow" },
              condition: {
                requestDomains: ["x.com"],
                resourceTypes: ["main_frame"],
                tabIds: [tabId],
              },
            },
          ],
        }),
        chrome.storage.local.set({
          runtimeV1: { pauseUntilMs: Date.now() + 60_000 },
        }),
      ]);
    },
    { ruleId: historyRuleId, tabId: xHistoryTabId },
  );
  await xHistoryPage.goto("https://x.com/home");
  await xHistoryPage.locator("#x-shell").waitFor();
  await options.evaluate(async (ruleId) => {
    await Promise.all([
      chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
      }),
      chrome.storage.local.set({ runtimeV1: { pauseUntilMs: null } }),
    ]);
  }, historyRuleId);
  await xHistoryPage.evaluate(() =>
    window.history.pushState({}, "", "/explore"),
  );
  await xHistoryPage.locator("#match-label").waitFor({ timeout: 10_000 });
  assert.equal(
    await xHistoryPage.locator("#match-label").textContent(),
    "Social Networks",
  );
  assert.equal(
    new URL(xHistoryPage.url()).searchParams.get("category"),
    "social-networks",
  );
  await xHistoryPage.close();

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
  await focusChromeWindow(primaryWindowId);
  const targetUrl = "https://example.com/focus-check?case=custom#original";
  await blocked.goto(targetUrl);
  await blocked.locator("#hostname").waitFor();
  assert.match(blocked.url(), new RegExp(`^chrome-extension://${extensionId}/`));
  assert.equal(await blocked.locator("#hostname").textContent(), "example.com");
  assert.equal(await blocked.locator("#match-label").textContent(), "Blocked site");
  assert.equal(await blocked.locator("#pause-button").isDisabled(), true);

  try {
    await waitFor(async () =>
      blocked.locator("#timer").textContent().then(
        (timer) => timer !== "02:00",
        () => false,
      ),
    );
  } catch (error) {
    const diagnostics = await blocked.evaluate(async () => {
      const tab = await chrome.tabs.getCurrent();
      return {
        documentHasFocus: document.hasFocus(),
        focusStatus: document.querySelector("#focus-status")?.textContent,
        tab,
        timer: document.querySelector("#timer")?.textContent,
        visibilityState: document.visibilityState,
        window: await chrome.windows.get(tab.windowId),
      };
    });
    process.stderr.write(`${JSON.stringify({ diagnostics }, null, 2)}\n`);
    throw error;
  }

  const blockedTab = await blocked.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    return { id: tab.id, windowId: tab.windowId };
  });
  const getBlockedCooldown = () =>
    options.evaluate(async (tabId) => {
      const key = `cooldown:${tabId}`;
      const session = await chrome.storage.session.get(key);
      return session[key] ?? null;
    }, blockedTab.id);
  await waitFor(async () => Boolean(await getBlockedCooldown()));
  const initialCooldown = await getBlockedCooldown();

  const inFlightHeartbeat = blocked.evaluate(
    (cooldownToken) =>
      chrome.runtime.sendMessage({
        type: "COOLDOWN_HEARTBEAT",
        token: cooldownToken,
    }),
    initialCooldown.token,
  );
  const focusLoss = options.bringToFront();
  await Promise.allSettled([inFlightHeartbeat, focusLoss]);
  await waitFor(async () => (await getBlockedCooldown()) === null);
  await options.waitForTimeout(400);
  assert.equal(await getBlockedCooldown(), null);

  const tabFocusReturnedAtMs = Date.now();
  await blocked.bringToFront();
  await waitFor(async () => {
    const cooldown = await getBlockedCooldown();
    return Boolean(
      cooldown &&
        cooldown.token !== initialCooldown.token &&
        cooldown.startedAtMs >= tabFocusReturnedAtMs - 250,
    );
  });
  const tabResetCooldown = await getBlockedCooldown();
  assert.notEqual(tabResetCooldown.token, initialCooldown.token);
  assert.match(await blocked.locator("#timer").textContent(), /^(02:00|01:59)$/);
  assert.match(await blocked.locator("#focus-status").textContent(), /focus|Timer/i);

  const secondaryWindow = await options.evaluate(async (url) => {
    const secondary = await chrome.windows.create({ focused: false, url });
    const inactiveTab = await chrome.tabs.create({
      active: false,
      url,
      windowId: secondary.id,
    });
    return { id: secondary.id, inactiveTabId: inactiveTab.id };
  }, extensionUrl("src/popup/popup.html"));
  await options.evaluate(
    (secondaryTabId) => chrome.tabs.update(secondaryTabId, { active: true }),
    secondaryWindow.inactiveTabId,
  );
  await blocked.bringToFront();
  await focusChromeWindow(blockedTab.windowId);
  await options.evaluate(
    async ({ blockedWindowId, secondaryWindowId }) => {
      const [blockedWindow, secondary] = await Promise.all([
        chrome.windows.get(blockedWindowId),
        chrome.windows.get(secondaryWindowId),
      ]);
      if (!blockedWindow.focused || secondary.focused) {
        throw new Error("Chrome window focus did not converge.");
      }
    },
    {
      blockedWindowId: blockedTab.windowId,
      secondaryWindowId: secondaryWindow.id,
    },
  );
  await blocked.waitForTimeout(500);
  const windowFocusState = await options.evaluate(
    async ({ blockedWindowId, secondaryWindowId }) => {
      const [blockedWindow, secondary] = await Promise.all([
        chrome.windows.get(blockedWindowId),
        chrome.windows.get(secondaryWindowId),
      ]);
      return {
        blockedWindowFocused: blockedWindow.focused,
        secondaryWindowFocused: secondary.focused,
      };
    },
    {
      blockedWindowId: blockedTab.windowId,
      secondaryWindowId: secondaryWindow.id,
    },
  );
  assert.deepEqual(windowFocusState, {
    blockedWindowFocused: true,
    secondaryWindowFocused: false,
  });
  const cooldownAfterBackgroundActivation = await getBlockedCooldown();
  assert.ok(cooldownAfterBackgroundActivation);
  assert.equal(cooldownAfterBackgroundActivation.token, tabResetCooldown.token);
  assert.equal(
    cooldownAfterBackgroundActivation.startedAtMs,
    tabResetCooldown.startedAtMs,
  );

  await options.evaluate(
    (secondaryWindowId) =>
      chrome.windows.update(secondaryWindowId, { focused: true }),
    secondaryWindow.id,
  );
  await waitFor(async () => (await getBlockedCooldown()) === null);
  if (!headlessNew) {
    const eligibleUnfocusedCooldown = await options.evaluate(
      async ({ key, value }) => {
        const focusState = await chrome.storage.session.get("cooldown-focus-epoch");
        const eligible = {
          ...value,
          focusEpoch: focusState["cooldown-focus-epoch"] ?? 0,
          startedAtMs: Date.now() - 120_001,
          lastHeartbeatAtMs: Date.now(),
        };
        await chrome.storage.session.set({ [key]: eligible });
        return eligible;
      },
      {
        key: `cooldown:${blockedTab.id}`,
        value: tabResetCooldown,
      },
    );
    const unfocusedPauseResponse = await blocked.evaluate(
      (cooldownToken) =>
        chrome.runtime.sendMessage({
          type: "PAUSE_10_MIN",
          token: cooldownToken,
        }),
      eligibleUnfocusedCooldown.token,
    );
    assert.equal(unfocusedPauseResponse.ok, false);
    assert.match(unfocusedPauseResponse.error, /focus/i);
  }
  await options.evaluate(
    async ({ blockedWindowId, secondaryWindowId, key }) => {
      await chrome.storage.session.remove(key);
      await chrome.windows.remove(secondaryWindowId);
      await chrome.windows.update(blockedWindowId, { focused: true });
    },
    {
      blockedWindowId: blockedTab.windowId,
      secondaryWindowId: secondaryWindow.id,
      key: `cooldown:${blockedTab.id}`,
    },
  );
  await blocked.bringToFront();
  await waitFor(async () => Boolean(await getBlockedCooldown()));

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
  for (const socialNetworkUrl of socialNetworkCases.filter(
    (url) => new URL(url).hostname === "x.com" || new URL(url).hostname === "twitter.com",
  )) {
    const socialNetworkPage = await context.newPage();
    await socialNetworkPage.goto(socialNetworkUrl);
    await socialNetworkPage.locator("#match-label").waitFor();
    assert.equal(
      await socialNetworkPage.locator("#match-label").textContent(),
      "Social Networks",
    );
    assert.equal(
      new URL(socialNetworkPage.url()).searchParams.get("category"),
      "social-networks",
    );
    await socialNetworkPage.close();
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
    await focusChromeWindow(primaryWindowId);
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
        return rules.length === 1 && rules[0].id === 300_001;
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
    assert.equal(
      pausedNavigationUrls.some((url) =>
        url.includes("/src/blocked/blocked.html?category=custom"),
      ),
      false,
    );
    await waitFor(async () =>
      options.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        return rules.length === 1 && rules[0].id === 300_001;
      }),
    );

    const pausedXPage = await context.newPage();
    await pausedXPage.goto("https://x.com/pause-expiry").catch(() => undefined);
    await pausedXPage.locator("#x-shell").waitFor({ timeout: 10_000 });
    await waitFor(async () =>
      options.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        return rules.length === 1 && rules[0].id === 300_001;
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
    await pausedXPage.locator("#match-label").waitFor({ timeout: 10_000 });
    const resumedMatchLabel = await pausedXPage.locator("#match-label").textContent();
    if (resumedMatchLabel !== "Social Networks") {
      const diagnostics = await pausedXPage.evaluate(async () => {
        const tab = await chrome.tabs.getCurrent();
        return {
          context: (await chrome.storage.session.get(`block-context:${tab.id}`))[
            `block-context:${tab.id}`
          ],
          settings: (await chrome.storage.local.get("settingsV1")).settingsV1,
          sharedConfig: (await chrome.storage.local.get("sharedConfigV1")).sharedConfigV1,
        };
      });
      process.stderr.write(
        `${JSON.stringify({ url: pausedXPage.url(), resumedMatchLabel, diagnostics }, null, 2)}\n`,
      );
    }
    assert.equal(resumedMatchLabel, "Social Networks");
    await pausedXPage.close();

    await releasePage.goto("https://example.com/blocked-again");
    await releasePage.locator("#hostname").waitFor();
    assert.match(releasePage.url(), new RegExp(`^chrome-extension://${extensionId}/`));
  }

  await context.unroute("https://x.com/**");

  const runLabel = !runPauseFlow
    ? "short flow"
    : fastCooldown
      ? "accelerated cooldown flow"
      : "full 120-second cooldown";
  process.stdout.write(`Extension E2E passed (${runLabel}).\n`);
} finally {
  await context.close();
  await fs.rm(extensionDir, { recursive: true, force: true });
}
