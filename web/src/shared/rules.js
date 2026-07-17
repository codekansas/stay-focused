import { CATEGORIES } from "./categories.js";
import {
  BLOCKED_PAGE_PATH,
  CUSTOM_RULE_ID,
  PAUSE_RULE_ID,
} from "./constants.js";

export const createCustomRule = (domains) => {
  if (domains.length === 0) {
    return null;
  }

  return {
    id: CUSTOM_RULE_ID,
    priority: 90,
    action: {
      type: "redirect",
      redirect: { extensionPath: `/${BLOCKED_PAGE_PATH}?category=custom` },
    },
    condition: {
      requestDomains: [...domains],
      resourceTypes: ["main_frame"],
    },
  };
};

export const createPauseRule = ({ domain, ruleId, tabId }) => ({
  id: ruleId,
  priority: 100,
  action: { type: "allow" },
  condition: {
    requestDomains: [domain],
    resourceTypes: ["main_frame"],
    tabIds: [tabId],
  },
});

export const createGlobalPauseRule = () => ({
  id: PAUSE_RULE_ID,
  priority: 100,
  action: { type: "allow" },
  condition: {
    resourceTypes: ["main_frame"],
  },
});

export const getTargetRulesetIds = (settings) => {
  if (!settings.blockingEnabled) {
    return [];
  }

  return CATEGORIES.filter((category) =>
    settings.categoryIds.includes(category.id),
  ).map((category) => category.rulesetId);
};

export const ALL_CATEGORY_RULESET_IDS = CATEGORIES.map(
  (category) => category.rulesetId,
);
