import {
  BLOCKED_PAGE_PATH,
  CONFIG_SYNC_ALARM,
  CUSTOM_RULE_ID,
  HEARTBEAT_STALE_MS,
  MESSAGE,
  PAUSE_ALARM,
  PAUSE_RULE_ID,
  RUNTIME_KEY,
  SETTINGS_KEY,
  SHARED_CONFIG_KEY,
  TEMPORARY_PAUSE_RULE_ID_BASE,
} from "./shared/constants.js";
import { createCategoryDomainMatcher } from "./shared/category-domain-matcher.js";
import {
  countCategoryDomains,
  getBlockMatch,
  getCategoryBlockMatch,
} from "./shared/domains.js";
import {
  ALL_CATEGORY_RULESET_IDS,
  createCustomRule,
  createGlobalPauseRule,
  createPauseRule,
  getTargetRulesetIds,
} from "./shared/rules.js";
import {
  DEFAULT_SETTINGS,
  invalidateConfigCache,
  invalidateRuntimeCache,
  loadDurations,
  loadRuntime,
  loadSettings,
  refreshRuntime,
  refreshSharedConfig,
  sanitizeSettings,
  saveRuntime,
} from "./shared/storage.js";

const contextKey = (tabId) => `block-context:${tabId}`;
const cooldownKey = (tabId) => `cooldown:${tabId}`;
const COOLDOWN_FOCUS_EPOCH_KEY = "cooldown-focus-epoch";
const navigationQueues = new Map();
const navigationVersions = new Map();
const sameDocumentVersions = new Map();
const matchCategoryDomain = createCategoryDomainMatcher();

const getSessionValue = async (key) => {
  const result = await chrome.storage.session.get(key);
  return result[key] ?? null;
};

const setSessionValue = (key, value) =>
  chrome.storage.session.set({ [key]: value });

let ruleQueue = Promise.resolve();
const enqueueRuleWork = (operation) => {
  ruleQueue = ruleQueue.catch(() => undefined).then(operation);
  return ruleQueue;
};

let cooldownQueue = Promise.resolve();
const enqueueCooldownWork = (operation) => {
  cooldownQueue = cooldownQueue.catch(() => undefined).then(operation);
  return cooldownQueue;
};

const temporaryPauseRuleId = (tabId) =>
  TEMPORARY_PAUSE_RULE_ID_BASE + tabId;

const getPauseRuleIds = async () => {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  return rules
    .map(({ id }) => id)
    .filter(
      (ruleId) =>
        ruleId === PAUSE_RULE_ID || ruleId >= TEMPORARY_PAUSE_RULE_ID_BASE,
    );
};

const removePauseRules = async (ruleIds) => {
  if (ruleIds.length > 0) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: ruleIds,
    });
  }
};

const removeTemporaryPauseRule = (tabId) =>
  enqueueRuleWork(() => removePauseRules([temporaryPauseRuleId(tabId)]));

const clearPauseState = async () => {
  await removePauseRules(await getPauseRuleIds());
  await chrome.alarms.clear(PAUSE_ALARM);
  await saveRuntime({ pauseUntilMs: null });
};

const reconcileBlockingRules = async () => {
  const settings = await loadSettings();
  const targetRulesetIds = getTargetRulesetIds(settings);
  const enabledRulesetIds = await chrome.declarativeNetRequest.getEnabledRulesets();
  const enableRulesetIds = targetRulesetIds.filter(
    (rulesetId) => !enabledRulesetIds.includes(rulesetId),
  );
  const disableRulesetIds = ALL_CATEGORY_RULESET_IDS.filter(
    (rulesetId) =>
      enabledRulesetIds.includes(rulesetId) && !targetRulesetIds.includes(rulesetId),
  );

  if (enableRulesetIds.length > 0 || disableRulesetIds.length > 0) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds,
      disableRulesetIds,
    });
  }

  const customRule = settings.blockingEnabled
    ? createCustomRule(settings.domains)
    : null;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [CUSTOM_RULE_ID],
    addRules: customRule ? [customRule] : [],
  });
};

const reconcilePauseRule = async () => {
  const { pauseUntilMs } = await loadRuntime();
  const nowMs = Date.now();
  const active = pauseUntilMs !== null && pauseUntilMs > nowMs;
  const pauseRuleIds = await getPauseRuleIds();
  if (!active && pauseRuleIds.includes(PAUSE_RULE_ID)) {
    // Preserve block context before removing the global allow rule. Otherwise
    // DNR may redirect an existing tab before open-tab enforcement can bind it.
    await enforceOpenTabs();
  }
  await removePauseRules(
    active
      ? pauseRuleIds.filter((ruleId) => ruleId !== PAUSE_RULE_ID)
      : pauseRuleIds,
  );

  await chrome.alarms.clear(PAUSE_ALARM);
  if (active) {
    if (!pauseRuleIds.includes(PAUSE_RULE_ID)) {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [PAUSE_RULE_ID],
        addRules: [createGlobalPauseRule()],
      });
    }
    await chrome.alarms.create(PAUSE_ALARM, { when: pauseUntilMs });
  } else if (pauseUntilMs !== null) {
    await saveRuntime({ pauseUntilMs: null });
  }
};

const initializePauseState = async () => {
  await removePauseRules(await getPauseRuleIds());
  await reconcilePauseRule();
};

const pauseBlocking = async () => {
  const { pauseDurationMs } = await loadDurations();
  const pauseUntilMs = Date.now() + pauseDurationMs;
  await saveRuntime({ pauseUntilMs });
  await enqueueRuleWork(reconcilePauseRule);
  return pauseUntilMs;
};

const clearPause = () =>
  enqueueRuleWork(clearPauseState);

const releasePausedNavigation = async (
  tabId,
  targetUrl,
  { waitForNavigation = true } = {},
) => {
  const url = new URL(targetUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("The blocked destination is not a web URL.");
  }

  const ruleId = temporaryPauseRuleId(tabId);
  const pauseUntilMs = await enqueueRuleWork(async () => {
    const runtime = await loadRuntime();
    if (runtime.pauseUntilMs === null || runtime.pauseUntilMs <= Date.now()) {
      await clearPauseState();
      return null;
    }

    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        createPauseRule({ domain: url.hostname, ruleId, tabId }),
      ],
    });
    return runtime.pauseUntilMs;
  });
  if (pauseUntilMs === null) {
    await enforceOpenTabs();
    return { pauseUntilMs: null, released: false };
  }

  const navigation = chrome.tabs.update(tabId, { url: url.href });
  if (waitForNavigation) {
    try {
      await navigation;
    } catch (error) {
      await removeTemporaryPauseRule(tabId);
      throw error;
    }
  } else {
    void navigation.catch(() => removeTemporaryPauseRule(tabId));
  }
  return { pauseUntilMs, released: true };
};

const isLatestNavigation = (tabId, version) =>
  navigationVersions.get(tabId) === version;

const waitForLatestNavigation = async (tabId) => {
  while (navigationQueues.has(tabId)) {
    const pending = navigationQueues.get(tabId);
    await pending.catch(() => undefined);
    if (navigationQueues.get(tabId) === pending) {
      return;
    }
  }
};

const parseWebUrl = (rawUrl) => {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

const getBlockedCategoryId = async (url, settings) => {
  const customMatch = getBlockMatch(url.hostname, settings);
  if (customMatch) {
    return { categoryId: "custom", customMatch };
  }

  if (!settings.blockingEnabled) {
    return null;
  }
  const category = await matchCategoryDomain(url.hostname, settings.categoryIds);
  return category ? { categoryId: category.id, customMatch: null } : null;
};

const tabStillTargetsUrl = async (tabId, targetUrl) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    return (tab.pendingUrl ?? tab.url) === targetUrl;
  } catch {
    return false;
  }
};

const getEffectiveBlock = async (url) => {
  const [settings, runtime] = await Promise.all([loadSettings(), loadRuntime()]);
  if (
    !settings.blockingEnabled ||
    (runtime.pauseUntilMs !== null && runtime.pauseUntilMs > Date.now())
  ) {
    return null;
  }
  return getBlockedCategoryId(url, settings);
};

const enforceBlockedNavigation = async (
  tabId,
  rawUrl,
  navigationIsCurrent = () => true,
) => {
  const url = parseWebUrl(rawUrl);
  if (!url || tabId < 0 || !navigationIsCurrent()) {
    return false;
  }

  const block = await getEffectiveBlock(url);
  if (
    !block ||
    !navigationIsCurrent() ||
    !(await tabStillTargetsUrl(tabId, url.href)) ||
    !navigationIsCurrent()
  ) {
    return false;
  }

  await setSessionValue(contextKey(tabId), {
    targetUrl: url.href,
    hostname: url.hostname,
    customMatch: block.customMatch,
    blockedCategoryId: block.categoryId,
    capturedAtMs: Date.now(),
  });

  const targetIsCurrent = await tabStillTargetsUrl(tabId, url.href);
  if (!targetIsCurrent || !navigationIsCurrent()) {
    await chrome.storage.session.remove(contextKey(tabId));
    return false;
  }

  const finalBlock = await getEffectiveBlock(url);
  if (
    !finalBlock ||
    finalBlock.categoryId !== block.categoryId ||
    !navigationIsCurrent()
  ) {
    await chrome.storage.session.remove(contextKey(tabId));
    return false;
  }

  try {
    await chrome.tabs.update(tabId, {
      url: chrome.runtime.getURL(
        `${BLOCKED_PAGE_PATH}?category=${encodeURIComponent(finalBlock.categoryId)}`,
      ),
    });
    return true;
  } catch {
    await chrome.storage.session.remove(contextKey(tabId));
    return false;
  }
};

const enforceOpenTabs = async () => {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter(
        (tab) =>
          tab.id !== undefined &&
          parseWebUrl(tab.url) &&
          (!tab.pendingUrl || tab.pendingUrl === tab.url),
      )
      .map((tab) => enqueueOpenTabEnforcement(tab)),
  );
};

const clearPauseAndEnforceOpenTabs = async () => {
  await clearPause();
  await enforceOpenTabs();
};

const captureNavigation = async (details, version) => {
  if (details.frameId !== 0 || details.tabId < 0) {
    return;
  }

  let url;
  try {
    url = new URL(details.url);
  } catch {
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }

  const [settings, runtime] = await Promise.all([loadSettings(), loadRuntime()]);
  const contextStorageKey = contextKey(details.tabId);
  const nowMs = Date.now();
  const pauseHasExpired =
    runtime.pauseUntilMs !== null && runtime.pauseUntilMs <= nowMs;
  if (pauseHasExpired) {
    const currentRuntime = await refreshRuntime();
    if (
      currentRuntime.pauseUntilMs !== null &&
      currentRuntime.pauseUntilMs <= Date.now()
    ) {
      await clearPause();
      void enforceOpenTabs().catch(() => undefined);
    }
  }

  if (!isLatestNavigation(details.tabId, version)) {
    return;
  }
  if (!settings.blockingEnabled) {
    await chrome.storage.session.remove(contextStorageKey);
    return;
  }

  await setSessionValue(contextStorageKey, {
    targetUrl: url.href,
    hostname: url.hostname,
    customMatch: getBlockMatch(url.hostname, settings),
    capturedAtMs: Date.now(),
  });
};

const isBlockedPageSender = (sender) => {
  if (sender.frameId !== 0 || !sender.url || sender.tab?.id === undefined) {
    return false;
  }
  try {
    const senderUrl = new URL(sender.url);
    const blockedUrl = new URL(chrome.runtime.getURL(BLOCKED_PAGE_PATH));
    return senderUrl.origin === blockedUrl.origin && senderUrl.pathname === blockedUrl.pathname;
  } catch {
    return false;
  }
};

const getBlockContext = async (tabId) => {
  await waitForLatestNavigation(tabId);
  return getSessionValue(contextKey(tabId));
};

const getBlockContextForSender = async (sender) => {
  const [context, settings] = await Promise.all([
    getBlockContext(sender.tab.id),
    loadSettings(),
  ]);
  if (!context) {
    return null;
  }

  if (
    typeof sender.documentId !== "string" ||
    (sender.documentLifecycle !== undefined && sender.documentLifecycle !== "active")
  ) {
    return null;
  }

  const documentId = sender.documentId;
  const categoryId = new URL(sender.url).searchParams.get("category");
  if (
    context.blockedCategoryId !== undefined &&
    context.blockedCategoryId !== categoryId
  ) {
    return null;
  }
  const match =
    categoryId === "custom"
      ? context.customMatch
      : settings.categoryIds.includes(categoryId)
        ? getCategoryBlockMatch(categoryId)
        : null;
  const boundContext = {
    ...context,
    blockedCategoryId: categoryId,
    blockedDocumentId: documentId,
    match: match ?? { type: "category", id: "unknown", label: "Focus rule" },
  };
  await setSessionValue(contextKey(sender.tab.id), boundContext);
  return boundContext;
};

const enqueueNavigationCapture = (details) => {
  const tabId = details.tabId;
  const version = (navigationVersions.get(tabId) ?? 0) + 1;
  navigationVersions.set(tabId, version);
  const previous = navigationQueues.get(tabId) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(() => captureNavigation(details, version))
    .catch(() => undefined);
  navigationQueues.set(tabId, current);
  void current.finally(() => {
    if (navigationQueues.get(tabId) === current) {
      navigationQueues.delete(tabId);
    }
  });
};

const enqueueNavigationCommit = (details) => {
  const tabId = details.tabId;
  const version = (navigationVersions.get(tabId) ?? 0) + 1;
  navigationVersions.set(tabId, version);
  const previous = navigationQueues.get(tabId) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(async () => {
      if (!isLatestNavigation(tabId, version)) {
        return;
      }
      if (
        await enforceBlockedNavigation(
          tabId,
          details.url,
          () => isLatestNavigation(tabId, version),
        )
      ) {
        await removeTemporaryPauseRule(tabId);
        return;
      }
      await Promise.all([
        chrome.storage.session.remove(contextKey(tabId)),
        removeTemporaryPauseRule(tabId),
      ]);
    })
    .catch(() => undefined);
  navigationQueues.set(tabId, current);
  void current.finally(() => {
    if (navigationQueues.get(tabId) === current) {
      navigationQueues.delete(tabId);
    }
  });
};

const enqueueSameDocumentEnforcement = (details) => {
  if (details.frameId !== 0 || details.tabId < 0) {
    return Promise.resolve(false);
  }

  const tabId = details.tabId;
  const navigationVersion = navigationVersions.get(tabId) ?? 0;
  const sameDocumentVersion = (sameDocumentVersions.get(tabId) ?? 0) + 1;
  sameDocumentVersions.set(tabId, sameDocumentVersion);
  const versionIsCurrent = () =>
    (navigationVersions.get(tabId) ?? 0) === navigationVersion &&
    sameDocumentVersions.get(tabId) === sameDocumentVersion;
  const previous = navigationQueues.get(tabId) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(() =>
      versionIsCurrent()
        ? enforceBlockedNavigation(tabId, details.url, versionIsCurrent)
        : false,
    )
    .catch(() => false);
  navigationQueues.set(tabId, current);
  void current.finally(() => {
    if (navigationQueues.get(tabId) === current) {
      navigationQueues.delete(tabId);
    }
  });
  return current;
};

const enqueueOpenTabEnforcement = (tab) => {
  const tabId = tab.id;
  const navigationVersion = navigationVersions.get(tabId) ?? 0;
  const sameDocumentVersion = sameDocumentVersions.get(tabId) ?? 0;
  const versionIsCurrent = () =>
    (navigationVersions.get(tabId) ?? 0) === navigationVersion &&
    (sameDocumentVersions.get(tabId) ?? 0) === sameDocumentVersion;
  const previous = navigationQueues.get(tabId) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(async () => {
      if (!versionIsCurrent()) {
        return false;
      }

      let currentTab;
      try {
        currentTab = await chrome.tabs.get(tabId);
      } catch {
        return false;
      }
      if (
        currentTab.url !== tab.url ||
        (currentTab.pendingUrl && currentTab.pendingUrl !== currentTab.url)
      ) {
        return false;
      }

      return enforceBlockedNavigation(
        tabId,
        tab.url,
        versionIsCurrent,
      );
    })
    .catch(() => false);
  navigationQueues.set(tabId, current);
  void current.finally(() => {
    if (navigationQueues.get(tabId) === current) {
      navigationQueues.delete(tabId);
    }
  });
  return current;
};

const getFocusEpoch = async () => {
  const stored = await getSessionValue(COOLDOWN_FOCUS_EPOCH_KEY);
  return Number.isSafeInteger(stored) && stored >= 0 ? stored : 0;
};

const invalidateAllCooldowns = async () => {
  const sessionState = await chrome.storage.session.get(null);
  const storedEpoch = sessionState[COOLDOWN_FOCUS_EPOCH_KEY];
  const nextEpoch =
    (Number.isSafeInteger(storedEpoch) && storedEpoch >= 0 ? storedEpoch : 0) + 1;
  const cooldownKeys = Object.keys(sessionState).filter((key) =>
    key.startsWith("cooldown:"),
  );
  await setSessionValue(COOLDOWN_FOCUS_EPOCH_KEY, nextEpoch);
  if (cooldownKeys.length > 0) {
    await chrome.storage.session.remove(cooldownKeys);
  }
};

const getSenderForegroundState = async (sender) => {
  if (
    !isBlockedPageSender(sender) ||
    typeof sender.documentId !== "string" ||
    (sender.documentLifecycle !== undefined && sender.documentLifecycle !== "active")
  ) {
    return null;
  }

  try {
    const tab = await chrome.tabs.get(sender.tab.id);
    const browserWindow = await chrome.windows.get(tab.windowId);
    if (!tab.active || !browserWindow.focused) {
      return null;
    }
    return { browserWindow, tab };
  } catch {
    return null;
  }
};

const startCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender) || typeof token !== "string" || token.length > 100) {
    throw new Error("Invalid cooldown request.");
  }

  if (!(await getSenderForegroundState(sender))) {
    throw new Error("Keep this page focused to start the cooldown.");
  }

  const tabId = sender.tab.id;
  const key = cooldownKey(tabId);
  const [existing, focusEpoch, durations] = await Promise.all([
    getSessionValue(key),
    getFocusEpoch(),
    loadDurations(),
  ]);
  const { cooldownDurationMs } = durations;
  if (
    existing?.token === token &&
    existing?.documentId === sender.documentId &&
    existing?.focusEpoch === focusEpoch
  ) {
    return {
      durationMs: cooldownDurationMs,
      startedAtMs: existing.startedAtMs,
      remainingMs: Math.max(
        0,
        cooldownDurationMs - (Date.now() - existing.startedAtMs),
      ),
    };
  }

  const nowMs = Date.now();
  await setSessionValue(key, {
    documentId: sender.documentId ?? null,
    focusEpoch,
    token,
    startedAtMs: nowMs,
    lastHeartbeatAtMs: nowMs,
  });
  return {
    durationMs: cooldownDurationMs,
    startedAtMs: nowMs,
    remainingMs: cooldownDurationMs,
  };
};

const heartbeatCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender) || typeof token !== "string") {
    throw new Error("Invalid cooldown request.");
  }

  const key = cooldownKey(sender.tab.id);
  const [cooldown, focusEpoch, foregroundState, durations] = await Promise.all([
    getSessionValue(key),
    getFocusEpoch(),
    getSenderForegroundState(sender),
    loadDurations(),
  ]);
  const { cooldownDurationMs, pauseDurationMs } = durations;
  if (
    !cooldown ||
    cooldown.token !== token ||
    cooldown.documentId !== (sender.documentId ?? null) ||
    cooldown.focusEpoch !== focusEpoch ||
    !foregroundState
  ) {
    if (
      cooldown?.token === token &&
      cooldown?.documentId === (sender.documentId ?? null)
    ) {
      await chrome.storage.session.remove(key);
    }
    return {
      durationMs: cooldownDurationMs,
      pauseDurationMs,
      eligible: false,
      remainingMs: cooldownDurationMs,
      reset: true,
    };
  }

  const nowMs = Date.now();
  if (nowMs - cooldown.lastHeartbeatAtMs > HEARTBEAT_STALE_MS) {
    await chrome.storage.session.remove(key);
    return {
      durationMs: cooldownDurationMs,
      pauseDurationMs,
      eligible: false,
      remainingMs: cooldownDurationMs,
      reset: true,
    };
  }
  const remainingMs = Math.max(
    0,
    cooldownDurationMs - (nowMs - cooldown.startedAtMs),
  );
  await setSessionValue(key, { ...cooldown, lastHeartbeatAtMs: nowMs });
  return {
    durationMs: cooldownDurationMs,
    pauseDurationMs,
    eligible: remainingMs === 0,
    remainingMs,
    reset: false,
  };
};

const resetCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender)) {
    return { reset: false };
  }

  const key = cooldownKey(sender.tab.id);
  const [cooldown, focusEpoch] = await Promise.all([
    getSessionValue(key),
    getFocusEpoch(),
  ]);
  if (
    cooldown?.token === token &&
    cooldown?.documentId === (sender.documentId ?? null) &&
    cooldown?.focusEpoch === focusEpoch
  ) {
    await chrome.storage.session.remove(key);
    return { reset: true };
  }
  return { reset: false };
};

const getActivePauseUntil = async () => {
  const { pauseUntilMs } = await refreshRuntime();
  if (pauseUntilMs !== null && pauseUntilMs > Date.now()) {
    await enqueueRuleWork(reconcilePauseRule);
    return pauseUntilMs;
  }
  if (pauseUntilMs !== null) {
    await clearPauseAndEnforceOpenTabs();
  }
  return null;
};

const resumePausedNavigation = async (sender) => {
  if (!isBlockedPageSender(sender)) {
    throw new Error("Pause continuation is only available from the block page.");
  }

  const context = await getBlockContext(sender.tab.id);
  if (
    !context?.targetUrl ||
    context.blockedDocumentId !== (sender.documentId ?? null)
  ) {
    throw new Error("The blocked destination is no longer available.");
  }

  const release = await releasePausedNavigation(sender.tab.id, context.targetUrl, {
    waitForNavigation: false,
  });
  return { resumed: release.released, pauseUntilMs: release.pauseUntilMs };
};

const grantPause = async (sender, token) => {
  if (!isBlockedPageSender(sender)) {
    throw new Error("Pause is only available from the block page.");
  }

  const tabId = sender.tab.id;
  const [cooldown, context, foregroundState, focusEpoch, durations] = await Promise.all([
    getSessionValue(cooldownKey(tabId)),
    getBlockContext(tabId),
    getSenderForegroundState(sender),
    getFocusEpoch(),
    loadDurations(),
  ]);
  const { cooldownDurationMs } = durations;
  const nowMs = Date.now();
  const cooldownIsValid =
    cooldown?.token === token &&
    cooldown?.documentId === (sender.documentId ?? null) &&
    cooldown?.focusEpoch === focusEpoch &&
    nowMs - cooldown.startedAtMs >= cooldownDurationMs &&
    nowMs - cooldown.lastHeartbeatAtMs <= HEARTBEAT_STALE_MS;

  if (!cooldownIsValid || !foregroundState) {
    if (
      cooldown?.token === token &&
      cooldown?.documentId === (sender.documentId ?? null)
    ) {
      await chrome.storage.session.remove(cooldownKey(tabId));
    }
    throw new Error("Keep this page focused for the full cooldown.");
  }
  if (
    !context?.targetUrl ||
    context.blockedDocumentId !== (sender.documentId ?? null)
  ) {
    throw new Error("The blocked destination is no longer available.");
  }

  await pauseBlocking();
  await chrome.storage.session.remove([cooldownKey(tabId), contextKey(tabId)]);
  const release = await releasePausedNavigation(tabId, context.targetUrl);
  if (!release.released) {
    throw new Error("The pause expired before the destination could open.");
  }
  return { pauseUntilMs: release.pauseUntilMs, targetUrl: context.targetUrl };
};

const getRuntimeStatus = async () => {
  const [settings, runtime, durations] = await Promise.all([
    loadSettings(),
    refreshRuntime(),
    loadDurations(),
  ]);
  const pauseUntilMs =
    runtime.pauseUntilMs !== null && runtime.pauseUntilMs > Date.now()
      ? runtime.pauseUntilMs
      : null;
  if (runtime.pauseUntilMs !== null && pauseUntilMs === null) {
    await clearPauseAndEnforceOpenTabs();
  } else if (pauseUntilMs !== null) {
    await enqueueRuleWork(reconcilePauseRule);
  }

  return {
    settings,
    ...durations,
    pauseUntilMs,
    totalDomainCount:
      settings.domains.length + countCategoryDomains(settings.categoryIds),
    categoryCount: settings.categoryIds.length,
  };
};

const handleMessage = async (message, sender) => {
  switch (message?.type) {
    case MESSAGE.getBlockContext:
      if (!isBlockedPageSender(sender)) {
        throw new Error("Invalid block context request.");
      }
      {
        const [context, pauseUntilMs, durations] = await Promise.all([
          getBlockContextForSender(sender),
          getActivePauseUntil(),
          loadDurations(),
        ]);
        return { context, pauseUntilMs, ...durations };
      }
    case MESSAGE.cooldownStart:
      return enqueueCooldownWork(() => startCooldown(sender, message.token));
    case MESSAGE.cooldownHeartbeat:
      return enqueueCooldownWork(() => heartbeatCooldown(sender, message.token));
    case MESSAGE.cooldownReset:
      return enqueueCooldownWork(() => resetCooldown(sender, message.token));
    case MESSAGE.pause:
      return enqueueCooldownWork(() => grantPause(sender, message.token));
    case MESSAGE.resumePaused:
      return resumePausedNavigation(sender);
    case MESSAGE.getRuntimeStatus:
      return getRuntimeStatus();
    default:
      throw new Error("Unknown request.");
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.webNavigation.onBeforeNavigate.addListener(
  (details) => {
    enqueueNavigationCapture(details);
  },
  { url: [{ schemes: ["http", "https"] }] },
);

chrome.webNavigation.onCommitted.addListener(
  (details) => {
    if (details.frameId === 0 && details.tabId >= 0) {
      enqueueNavigationCommit(details);
    }
  },
  { url: [{ schemes: ["http", "https"] }] },
);

chrome.webNavigation.onHistoryStateUpdated.addListener(
  enqueueSameDocumentEnforcement,
  { url: [{ schemes: ["http", "https"] }] },
);

chrome.webNavigation.onReferenceFragmentUpdated.addListener(
  enqueueSameDocumentEnforcement,
  { url: [{ schemes: ["http", "https"] }] },
);

chrome.webNavigation.onErrorOccurred.addListener(
  (details) => {
    if (details.frameId === 0 && details.tabId >= 0) {
      void removeTemporaryPauseRule(details.tabId);
    }
  },
  { url: [{ schemes: ["http", "https"] }] },
);

chrome.tabs.onRemoved.addListener((tabId) => {
  navigationQueues.delete(tabId);
  navigationVersions.delete(tabId);
  sameDocumentVersions.delete(tabId);
  void chrome.storage.session.remove(contextKey(tabId));
  void enqueueCooldownWork(() => chrome.storage.session.remove(cooldownKey(tabId)));
  void removeTemporaryPauseRule(tabId);
});

chrome.tabs.onActivated.addListener(({ windowId }) => {
  void enqueueCooldownWork(async () => {
    try {
      const browserWindow = await chrome.windows.get(windowId);
      if (browserWindow.focused) {
        await invalidateAllCooldowns();
      }
    } catch {
      // The window may close before its activation event is handled.
    }
  });
});

chrome.windows.onFocusChanged.addListener(() => {
  void enqueueCooldownWork(invalidateAllCooldowns);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === PAUSE_ALARM) {
    void refreshRuntime()
      .then(() => enqueueRuleWork(reconcilePauseRule))
      .then(() => enforceOpenTabs())
      .catch(() => undefined);
    return;
  }
  if (alarm.name === CONFIG_SYNC_ALARM) {
    void Promise.all([refreshSharedConfig(), refreshRuntime()])
      .then(() => enqueueRuleWork(reconcileBlockingRules))
      .then(() => enqueueRuleWork(reconcilePauseRule))
      .then(() => enforceOpenTabs())
      .catch(() => undefined);
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }
  if (changes[SETTINGS_KEY] || changes[SHARED_CONFIG_KEY]) {
    invalidateConfigCache();
    void enqueueRuleWork(reconcileBlockingRules)
      .then(() => enforceOpenTabs())
      .catch(() => undefined);
  }
  if (changes[RUNTIME_KEY]) {
    invalidateRuntimeCache();
    const previousPauseUntilMs = changes[RUNTIME_KEY].oldValue?.pauseUntilMs ?? null;
    const pauseUntilMs = changes[RUNTIME_KEY].newValue?.pauseUntilMs ?? null;
    void enqueueRuleWork(reconcilePauseRule)
      .then(() =>
        previousPauseUntilMs !== null &&
        (pauseUntilMs === null || pauseUntilMs <= Date.now())
          ? enforceOpenTabs()
          : undefined,
      )
      .catch(() => undefined);
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    await chrome.alarms.create(CONFIG_SYNC_ALARM, { periodInMinutes: 1 });
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    const persistedSettings = stored[SETTINGS_KEY];
    const migratedSettings = persistedSettings
      ? sanitizeSettings(persistedSettings)
      : DEFAULT_SETTINGS;
    if (JSON.stringify(persistedSettings) !== JSON.stringify(migratedSettings)) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: migratedSettings });
    }
    await Promise.all([refreshSharedConfig(), refreshRuntime()]);
    await enqueueRuleWork(reconcileBlockingRules);
    await enforceOpenTabs();
    await enqueueRuleWork(initializePauseState);
    if (details.reason === "install") {
      await chrome.runtime.openOptionsPage();
    }
  })();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(CONFIG_SYNC_ALARM, { periodInMinutes: 1 });
  void Promise.all([refreshSharedConfig(), refreshRuntime()])
    .then(() => enqueueRuleWork(reconcileBlockingRules))
    .then(() => enqueueRuleWork(reconcilePauseRule))
    .then(() => enforceOpenTabs())
    .catch(() => undefined);
  void enqueueRuleWork(initializePauseState);
});

void chrome.alarms.create(CONFIG_SYNC_ALARM, { periodInMinutes: 1 });
void enqueueRuleWork(reconcileBlockingRules)
  .then(() => enforceOpenTabs())
  .catch(() => undefined);
void enqueueRuleWork(initializePauseState);
