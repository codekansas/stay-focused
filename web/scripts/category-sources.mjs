import crypto from "node:crypto";

const githubRawUrl = (repository, revision, filePath) =>
  `https://raw.githubusercontent.com/${repository}/${revision}/${filePath}`;

export const SOURCE_REGISTRY = Object.freeze({
  nextdnsPiracy: Object.freeze({
    id: "nextdns-piracy",
    name: "NextDNS Piracy Blocklists",
    homepage: "https://github.com/nextdns/piracy-blocklists",
    license: "MIT",
    licenseUrl:
      "https://github.com/nextdns/piracy-blocklists/blob/ba633781c489f976b330e4f9e16a3eeaa828c210/LICENSE",
    repository: "nextdns/piracy-blocklists",
    revision: "ba633781c489f976b330e4f9e16a3eeaa828c210",
  }),
  nextdnsServices: Object.freeze({
    id: "nextdns-services",
    name: "NextDNS Service Domains",
    homepage: "https://github.com/nextdns/services",
    license: "MIT",
    licenseUrl:
      "https://github.com/nextdns/services/blob/4b73ad9798dc4f75842c9e21c1c45b04be524412/LICENSE",
    repository: "nextdns/services",
    revision: "4b73ad9798dc4f75842c9e21c1c45b04be524412",
  }),
  sinfonietta: Object.freeze({
    id: "sinfonietta-hostfiles",
    name: "Sinfonietta Hostfiles",
    homepage: "https://github.com/Sinfonietta/hostfiles",
    license: "MIT",
    licenseUrl:
      "https://github.com/Sinfonietta/hostfiles/blob/62631ce2ee373595bbc187623aa5bb7f7a1ad534/LICENSE",
    repository: "Sinfonietta/hostfiles",
    revision: "62631ce2ee373595bbc187623aa5bb7f7a1ad534",
  }),
  ut1: Object.freeze({
    id: "ut1-blacklists",
    name: "UT1 Blacklists",
    homepage: "https://github.com/olbat/ut1-blacklists",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    repository: "olbat/ut1-blacklists",
    revision: "0449ec943d7320c50176110f880cc7a02cc3af60",
  }),
});

const source = (registryKey, filePath, format = "domains") => {
  const registry = SOURCE_REGISTRY[registryKey];
  return Object.freeze({
    sourceId: registry.id,
    filePath,
    format,
    url: githubRawUrl(registry.repository, registry.revision, filePath),
  });
};

const nextdnsServiceSources = (serviceIds) =>
  serviceIds.map((serviceId) =>
    source("nextdnsServices", `services/${serviceId}`),
  );

const NEXTDNS_PIRACY_FILES = Object.freeze([
  "dht-bootstrap-nodes",
  "file-hosting",
  "proxies",
  "streaming-audio",
  "streaming-video",
  "torrent-clients",
  "torrent-trackers",
  "torrent-websites",
  "usenet",
  "warez",
]);

const SOCIAL_SERVICES = Object.freeze([
  "9gag",
  "bereal",
  "facebook",
  "instagram",
  "mastodon",
  "pinterest",
  "reddit",
  "snapchat",
  "tiktok",
  "tumblr",
  "twitter",
  "vk",
]);

const GAMING_SERVICES = Object.freeze([
  "blizzard",
  "fortnite",
  "leagueoflegends",
  "minecraft",
  "playstation-network",
  "roblox",
  "steam",
  "xboxlive",
]);

const VIDEO_SERVICES = Object.freeze([
  "dailymotion",
  "disneyplus",
  "hbomax",
  "hulu",
  "netflix",
  "primevideo",
  "tiktok",
  "twitch",
  "vimeo",
  "youtube",
]);

export const CATEGORY_SOURCE_CONFIG = Object.freeze({
  porn: Object.freeze({
    sources: Object.freeze([
      source("sinfonietta", "pornography-hosts", "hosts"),
    ]),
    includeDomains: Object.freeze([
      "adultsearch.com",
      "beeg.com",
      "chaturbate.com",
      "eporner.com",
      "eros.com",
      "fansly.com",
      "fapello.com",
      "livejasmin.com",
      "megapersonals.eu",
      "motherless.com",
      "nhentai.net",
      "onlyfans.com",
      "pornhub.com",
      "redgifs.com",
      "redtube.com",
      "rule34.xxx",
      "skipthegames.com",
      "spankbang.com",
      "stripchat.com",
      "tryst.link",
      "tube8.com",
      "xhamster.com",
      "xnxx.com",
      "xvideos.com",
      "youporn.com",
    ]),
  }),
  gambling: Object.freeze({
    sources: Object.freeze([
      source("ut1", "blacklists/gambling/domains"),
      source("sinfonietta", "gambling-hosts", "hosts"),
    ]),
    includeDomains: Object.freeze([
      "betmgm.com",
      "bovada.lv",
      "chumbacasino.com",
      "draftkings.com",
      "fanduel.com",
      "fliff.com",
      "hardrock.bet",
      "kalshi.com",
      "polymarket.com",
      "roobet.com",
      "stake.com",
    ]),
  }),
  dating: Object.freeze({
    sources: Object.freeze([
      source("ut1", "blacklists/dating/domains"),
      ...nextdnsServiceSources(["tinder"]),
    ]),
    includeDomains: Object.freeze([
      "bumble.com",
      "coffee-meets-bagel.com",
      "eharmony.com",
      "feeld.co",
      "grindr.com",
      "happn.com",
      "her.app",
      "hinge.co",
      "match.com",
      "okcupid.com",
      "plentyoffish.com",
      "theleague.com",
      "tinder.com",
    ]),
  }),
  piracy: Object.freeze({
    sources: Object.freeze(
      NEXTDNS_PIRACY_FILES.map((filePath) =>
        source("nextdnsPiracy", filePath),
      ),
    ),
    includeDomains: Object.freeze([]),
  }),
  "social-networks": Object.freeze({
    sources: Object.freeze([
      source("ut1", "blacklists/social_networks/domains"),
      ...nextdnsServiceSources(SOCIAL_SERVICES),
    ]),
    includeDomains: Object.freeze([
      "bsky.app",
      "facebook.com",
      "instagram.com",
      "linkedin.com",
      "mastodon.social",
      "pinterest.com",
      "quora.com",
      "reddit.com",
      "snapchat.com",
      "threads.net",
      "tiktok.com",
      "tumblr.com",
      "twitter.com",
      "x.com",
    ]),
    excludeDomains: Object.freeze([
      "discord.com",
      "discord.gg",
      "messenger.com",
      "signal.org",
      "skype.com",
      "slack.com",
      "telegram.org",
      "teams.microsoft.com",
      "whatsapp.com",
      "zoom.us",
    ]),
  }),
  gaming: Object.freeze({
    sources: Object.freeze([
      source("ut1", "blacklists/games/domains"),
      ...nextdnsServiceSources(GAMING_SERVICES),
    ]),
    includeDomains: Object.freeze([
      "battle.net",
      "ea.com",
      "epicgames.com",
      "nintendo.com",
      "nintendo.net",
      "playstation.com",
      "riotgames.com",
      "steampowered.com",
      "valorant.com",
      "xbox.com",
    ]),
  }),
  "video-streaming": Object.freeze({
    sources: Object.freeze([
      source("nextdnsPiracy", "streaming-video"),
      ...nextdnsServiceSources(VIDEO_SERVICES),
    ]),
    includeDomains: Object.freeze([
      "beeg.com",
      "crunchyroll.com",
      "dailymotion.com",
      "disneyplus.com",
      "eporner.com",
      "hulu.com",
      "kick.com",
      "max.com",
      "netflix.com",
      "peacocktv.com",
      "pornhub.com",
      "primevideo.com",
      "redtube.com",
      "rumble.com",
      "spankbang.com",
      "tiktok.com",
      "twitch.tv",
      "vimeo.com",
      "xhamster.com",
      "xnxx.com",
      "xvideos.com",
      "youku.com",
      "youporn.com",
      "youtube.com",
    ]),
  }),
});

const compareStrings = (left, right) => {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
};

export const getCategoryConfigSha256 = (config) => {
  const sources = config.sources
    .map(({ filePath, format, sourceId, url }) => ({
      filePath,
      format,
      sourceId,
      url,
    }))
    .sort((left, right) =>
      compareStrings(JSON.stringify(left), JSON.stringify(right)),
    );
  const canonicalConfig = {
    excludeDomains: [...(config.excludeDomains ?? [])].sort(compareStrings),
    includeDomains: [...(config.includeDomains ?? [])].sort(compareStrings),
    sources,
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonicalConfig))
    .digest("hex");
};
