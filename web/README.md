# Stay Focused

A runtime-dependency-free Manifest V3 Chrome extension for blocking exact domains and seven maintained category lists. A blocked destination can be released for ten minutes only after its block page remains focused continuously for two minutes.

## Install

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the repository's `web/` directory.
4. Add domains or enable categories in the rules page that opens.

No build step is required. Category rules and browser icons are checked into the repository.

## Verify

```bash
npm install
npm run check
npm run test:e2e
```

The E2E run loads the unpacked extension into an isolated Chromium profile and exercises custom-domain blocking, all seven category rulesets, tab-focus reset, the complete 120-second cooldown, the 10-minute pause deadline, exact URL continuation, and re-blocking after expiry. Set `FULL_COOLDOWN=0` to omit the literal-duration portion while iterating.

The extension run is headed by default because Chromium's headless shell does not load unpacked MV3 service workers. Keep the launched browser window in the foreground during the full cooldown.

Generated screenshots are written to `output/playwright/`.

## Rule data

The checked-in snapshot contains 120,480 normalized domains across Porn, Gambling, Dating, Piracy, Social Networks, Online Gaming, and Video Streaming. Category metadata stays small at runtime; domain data is compiled into chunked static declarative rules.

The build combines pinned snapshots from [UT1 Blacklists](https://github.com/olbat/ut1-blacklists), [Sinfonietta Hostfiles](https://github.com/Sinfonietta/hostfiles), [NextDNS Piracy Blocklists](https://github.com/nextdns/piracy-blocklists), and [NextDNS Service Domains](https://github.com/nextdns/services). See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) for revisions, transformations, attribution, and licenses.

Refresh the pinned source data after changing revisions in `scripts/category-sources.mjs`:

```bash
npm run update:categories
```

After editing an existing snapshot, regenerate and verify the static rules:

```bash
npm run build:rules
npm run check:rules
```

Blocking applies to top-level HTTP and HTTPS browser navigation. It does not filter native application traffic or peer-to-peer protocols outside Chrome.

## License

Project code is MIT licensed. Third-party category snapshots and generated rule artifacts retain the licenses documented in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); four UT1-derived combined databases are CC BY-SA 4.0.
