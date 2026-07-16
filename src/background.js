import {
  BLOCKED_PAGE_PATH,
  COOLDOWN_MS,
  CUSTOM_RULE_ID,
  HEARTBEAT_STALE_MS,
  MESSAGE,
  PAUSE_ALARM,
  PAUSE_MS,
  PAUSE_RULE_ID,
  RUNTIME_KEY,
  SETTINGS_KEY,
  TEMPORARY_PAUSE_RULE_ID_BASE,
} from "./shared/constants.js";
import {
  countCategoryDomains,
  getBlockMatch,
  getCategoryBlockMatch,
} from "./shared/domains.js";
import {
  ALL_CATEGORY_RULESET_IDS,
  createCustomRule,
  createPauseRule,
  getTargetRulesetIds,
} from "./shared/rules.js";
import {
  DEFAULT_SETTINGS,
  loadRuntime,
  loadSettings,
  sanitizeSettings,
  saveRuntime,
} from "./shared/storage.js";

const contextKey = (tabId) => `block-context:${tabId}`;
const cooldownKey = (tabId) => `cooldown:${tabId}`;
const navigationQueues = new Map();
const navigationVersions = new Map();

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
  await removePauseRules(
    active
      ? pauseRuleIds.filter((ruleId) => ruleId === PAUSE_RULE_ID)
      : pauseRuleIds,
  );

  await chrome.alarms.clear(PAUSE_ALARM);
  if (active) {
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
  const pauseUntilMs = Date.now() + PAUSE_MS;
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
    await clearPause();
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

const clearAllCooldowns = async () => {
  const sessionState = await chrome.storage.session.get(null);
  const cooldownKeys = Object.keys(sessionState).filter((key) =>
    key.startsWith("cooldown:"),
  );
  if (cooldownKeys.length > 0) {
    await chrome.storage.session.remove(cooldownKeys);
  }
};

const startCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender) || typeof token !== "string" || token.length > 100) {
    throw new Error("Invalid cooldown request.");
  }

  const tabId = sender.tab.id;
  const key = cooldownKey(tabId);
  const existing = await getSessionValue(key);
  if (existing?.token === token && existing?.documentId === sender.documentId) {
    return {
      startedAtMs: existing.startedAtMs,
      remainingMs: Math.max(0, COOLDOWN_MS - (Date.now() - existing.startedAtMs)),
    };
  }

  const nowMs = Date.now();
  await setSessionValue(key, {
    documentId: sender.documentId ?? null,
    token,
    startedAtMs: nowMs,
    lastHeartbeatAtMs: nowMs,
  });
  return { startedAtMs: nowMs, remainingMs: COOLDOWN_MS };
};

const heartbeatCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender)) {
    throw new Error("Invalid cooldown request.");
  }

  const key = cooldownKey(sender.tab.id);
  const cooldown = await getSessionValue(key);
  if (
    !cooldown ||
    cooldown.token !== token ||
    cooldown.documentId !== (sender.documentId ?? null)
  ) {
    return { eligible: false, remainingMs: COOLDOWN_MS, reset: true };
  }

  const nowMs = Date.now();
  if (nowMs - cooldown.lastHeartbeatAtMs > HEARTBEAT_STALE_MS) {
    await chrome.storage.session.remove(key);
    return { eligible: false, remainingMs: COOLDOWN_MS, reset: true };
  }
  const remainingMs = Math.max(0, COOLDOWN_MS - (nowMs - cooldown.startedAtMs));
  await setSessionValue(key, { ...cooldown, lastHeartbeatAtMs: nowMs });
  return { eligible: remainingMs === 0, remainingMs, reset: false };
};

const resetCooldown = async (sender, token) => {
  if (!isBlockedPageSender(sender)) {
    return { reset: false };
  }

  const key = cooldownKey(sender.tab.id);
  const cooldown = await getSessionValue(key);
  if (cooldown?.token === token) {
    await chrome.storage.session.remove(key);
    return { reset: true };
  }
  return { reset: false };
};

const getActivePauseUntil = async () => {
  const { pauseUntilMs } = await loadRuntime();
  if (pauseUntilMs !== null && pauseUntilMs > Date.now()) {
    return pauseUntilMs;
  }
  if (pauseUntilMs !== null) {
    await clearPause();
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
  const [cooldown, context, tab] = await Promise.all([
    getSessionValue(cooldownKey(tabId)),
    getBlockContext(tabId),
    chrome.tabs.get(tabId),
  ]);
  const nowMs = Date.now();
  const cooldownIsValid =
    cooldown?.token === token &&
    cooldown?.documentId === (sender.documentId ?? null) &&
    nowMs - cooldown.startedAtMs >= COOLDOWN_MS &&
    nowMs - cooldown.lastHeartbeatAtMs <= HEARTBEAT_STALE_MS;

  if (!cooldownIsValid || !tab.active) {
    throw new Error("Keep this page focused for the full two-minute cooldown.");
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
  const [settings, runtime] = await Promise.all([loadSettings(), loadRuntime()]);
  const pauseUntilMs =
    runtime.pauseUntilMs !== null && runtime.pauseUntilMs > Date.now()
      ? runtime.pauseUntilMs
      : null;
  if (runtime.pauseUntilMs !== null && pauseUntilMs === null) {
    void clearPause();
  }

  return {
    settings,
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
      return {
        context: await getBlockContextForSender(sender),
        pauseUntilMs: await getActivePauseUntil(),
      };
    case MESSAGE.cooldownStart:
      return startCooldown(sender, message.token);
    case MESSAGE.cooldownHeartbeat:
      return heartbeatCooldown(sender, message.token);
    case MESSAGE.cooldownReset:
      return resetCooldown(sender, message.token);
    case MESSAGE.pause:
      return grantPause(sender, message.token);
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
  void chrome.storage.session.remove([contextKey(tabId), cooldownKey(tabId)]);
  void removeTemporaryPauseRule(tabId);
});

chrome.tabs.onActivated.addListener(() => {
  void clearAllCooldowns();
});

chrome.windows.onFocusChanged.addListener(() => {
  void clearAllCooldowns();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === PAUSE_ALARM) {
    void clearPause();
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }
  if (changes[SETTINGS_KEY]) {
    void enqueueRuleWork(reconcileBlockingRules);
  }
  if (changes[RUNTIME_KEY]) {
    void enqueueRuleWork(reconcilePauseRule);
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    const persistedSettings = stored[SETTINGS_KEY];
    const migratedSettings = persistedSettings
      ? sanitizeSettings(persistedSettings)
      : DEFAULT_SETTINGS;
    if (JSON.stringify(persistedSettings) !== JSON.stringify(migratedSettings)) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: migratedSettings });
    }
    await enqueueRuleWork(reconcileBlockingRules);
    await enqueueRuleWork(initializePauseState);
    if (details.reason === "install") {
      await chrome.runtime.openOptionsPage();
    }
  })();
});

chrome.runtime.onStartup.addListener(() => {
  void enqueueRuleWork(reconcileBlockingRules);
  void enqueueRuleWork(initializePauseState);
});

void enqueueRuleWork(reconcileBlockingRules);
void enqueueRuleWork(initializePauseState);
