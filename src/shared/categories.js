import { CATEGORY_DOMAIN_COUNTS } from "./category-counts.js";

export const CATEGORIES = Object.freeze([
  Object.freeze({
    id: "porn",
    label: "Porn",
    description:
      "Blocks adult and pornographic content, including escort sites, Pornhub, and similar domains.",
    rulesetId: "category_porn",
    priority: 70,
    domainCount: CATEGORY_DOMAIN_COUNTS.porn,
  }),
  Object.freeze({
    id: "gambling",
    label: "Gambling",
    description: "Blocks gambling content.",
    rulesetId: "category_gambling",
    priority: 60,
    domainCount: CATEGORY_DOMAIN_COUNTS.gambling,
  }),
  Object.freeze({
    id: "dating",
    label: "Dating",
    description: "Blocks browser access to dating websites and web apps.",
    rulesetId: "category_dating",
    priority: 50,
    domainCount: CATEGORY_DOMAIN_COUNTS.dating,
  }),
  Object.freeze({
    id: "piracy",
    label: "Piracy",
    description:
      "Blocks domains associated with P2P services, copyright-infringing streams, and video hosts used mainly for illegal distribution.",
    rulesetId: "category_piracy",
    priority: 40,
    domainCount: CATEGORY_DOMAIN_COUNTS.piracy,
  }),
  Object.freeze({
    id: "social-networks",
    label: "Social Networks",
    description:
      "Blocks social networks such as Facebook, Instagram, TikTok, and Reddit. Messaging apps remain available.",
    rulesetId: "category_social_networks",
    priority: 30,
    domainCount: CATEGORY_DOMAIN_COUNTS["social-networks"],
  }),
  Object.freeze({
    id: "gaming",
    label: "Online Gaming",
    description:
      "Blocks online gaming websites, including Xbox and PlayStation network portals.",
    rulesetId: "category_gaming",
    priority: 20,
    domainCount: CATEGORY_DOMAIN_COUNTS.gaming,
  }),
  Object.freeze({
    id: "video-streaming",
    label: "Video Streaming",
    description:
      "Blocks video services, illegal streams, adult video sites, and video-based social networks such as TikTok.",
    rulesetId: "category_video_streaming",
    priority: 10,
    domainCount: CATEGORY_DOMAIN_COUNTS["video-streaming"],
  }),
]);

export const CATEGORY_BY_ID = new Map(
  CATEGORIES.map((category) => [category.id, category]),
);

export const LEGACY_CATEGORY_ID_ALIASES = Object.freeze({
  pornography: "porn",
  "social-media": "social-networks",
});
