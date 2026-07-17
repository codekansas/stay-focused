import { CATEGORIES, CATEGORY_BY_ID } from "./categories.js";

const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

export const normalizeDomain = (input) => {
  if (typeof input !== "string") {
    throw new TypeError("Enter a valid domain.");
  }

  const value = input.trim().toLowerCase().replace(/^\*\./, "");
  if (!value) {
    throw new TypeError("Enter a domain.");
  }

  const candidate = /^[a-z][a-z\d+.-]*:\/\//.test(value)
    ? value
    : `https://${value}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new TypeError("Enter a valid domain, such as facebook.com.");
  }

  if (!HTTP_PROTOCOLS.has(url.protocol) || url.username || url.password) {
    throw new TypeError("Only public HTTP or HTTPS domains are supported.");
  }

  const hostname = url.hostname
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  if (!hostname || hostname.startsWith(".") || hostname.includes("..")) {
    throw new TypeError("Enter a valid domain, such as facebook.com.");
  }

  return hostname;
};

export const domainMatches = (hostname, domain) => {
  const normalizedHostname = hostname.toLowerCase().replace(/\.$/, "");
  return normalizedHostname === domain || normalizedHostname.endsWith(`.${domain}`);
};

export const getBlockMatch = (hostname, settings) => {
  if (!settings.blockingEnabled) {
    return null;
  }

  const customDomain = settings.domains.find((domain) =>
    domainMatches(hostname, domain),
  );
  if (customDomain) {
    return {
      type: "custom",
      id: customDomain,
      label: "Blocked site",
    };
  }
  return null;
};

export const getCategoryBlockMatch = (categoryId) => {
  const category = CATEGORY_BY_ID.get(categoryId);
  if (!category) {
    return null;
  }
  return {
    type: "category",
    id: category.id,
    label: category.label,
  };
};

export const countCategoryDomains = (categoryIds) =>
  CATEGORIES.reduce(
    (total, category) =>
      total + (categoryIds.includes(category.id) ? category.domainCount : 0),
    0,
  );
