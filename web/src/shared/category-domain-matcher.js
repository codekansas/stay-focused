import { CATEGORIES } from "./categories.js";

const loadPackagedRules = async (category) => {
  const response = await fetch(
    chrome.runtime.getURL(`rules/${category.id}.json`),
  );
  if (!response.ok) {
    throw new Error(`Unable to load rules for ${category.id}.`);
  }
  return response.json();
};

const collectRequestDomains = (rules) => {
  const domains = new Set();
  if (!Array.isArray(rules)) {
    return domains;
  }

  for (const rule of rules) {
    const requestDomains = rule?.condition?.requestDomains;
    if (!Array.isArray(requestDomains)) {
      continue;
    }
    for (const domain of requestDomains) {
      if (typeof domain === "string") {
        domains.add(domain);
      }
    }
  }
  return domains;
};

const matchesDomainSet = (hostname, domains) => {
  let candidate = hostname.toLowerCase().replace(/\.$/, "");
  while (candidate.includes(".")) {
    if (domains.has(candidate)) {
      return true;
    }
    candidate = candidate.slice(candidate.indexOf(".") + 1);
  }
  return false;
};

export const createCategoryDomainMatcher = ({
  loadRules = loadPackagedRules,
} = {}) => {
  const domainSetPromises = new Map();

  const getDomainSet = (category) => {
    const cached = domainSetPromises.get(category.id);
    if (cached) {
      return cached;
    }

    const pending = Promise.resolve()
      .then(() => loadRules(category))
      .then(collectRequestDomains)
      .catch((error) => {
        if (domainSetPromises.get(category.id) === pending) {
          domainSetPromises.delete(category.id);
        }
        throw error;
      });
    domainSetPromises.set(category.id, pending);
    return pending;
  };

  return async (hostname, categoryIds) => {
    if (typeof hostname !== "string" || !Array.isArray(categoryIds)) {
      return null;
    }

    const enabledCategoryIds = new Set(categoryIds);
    for (const category of CATEGORIES) {
      if (!enabledCategoryIds.has(category.id)) {
        continue;
      }
      const domains = await getDomainSet(category);
      if (matchesDomainSet(hostname, domains)) {
        return category;
      }
    }
    return null;
  };
};
