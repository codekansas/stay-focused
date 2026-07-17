import { CATEGORY_DOMAIN_COUNTS } from "./category-counts.js";
import { CATEGORY_DEFINITIONS } from "./common-data.js";

export const CATEGORIES = Object.freeze(
  CATEGORY_DEFINITIONS.map((category) =>
    Object.freeze({
      ...category,
      rulesetId: `category_${category.id.replaceAll("-", "_")}`,
      domainCount: CATEGORY_DOMAIN_COUNTS[category.id],
    }),
  ),
);

export const CATEGORY_BY_ID = new Map(
  CATEGORIES.map((category) => [category.id, category]),
);

export const LEGACY_CATEGORY_ID_ALIASES = Object.freeze({
  pornography: "porn",
  "social-media": "social-networks",
});
