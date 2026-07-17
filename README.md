# Stay Focused

Stay Focused blocks configured domains and seven maintained content categories.
It has two enforcement clients backed by one policy contract:

```text
~/.stayfocused/config.json
          |
          +-- native messaging --> Chrome extension
          |
          +-- App Group snapshot --> macOS DNS + socket-filter system extension
```

The Chrome extension provides exact navigation interception and a deliberate
block-page pause flow. The macOS menu-bar app combines system-wide DNS blocking
with socket-level HTTP Host and TLS SNI inspection, including applications that
use encrypted DNS.

## Repository layout

| Path | Purpose |
| --- | --- |
| `common/` | Configuration schema, defaults, category metadata, and domain snapshots |
| `web/` | Manifest V3 Chrome extension and browser tests |
| `macos/` | SwiftUI menu-bar app, native bridge, and DNS/content-filter system extension |
| `Makefile` | Shared build, generation, test, and launch commands |

## Configuration

The native app creates `~/.stayfocused/config.json` with mode `0600`. This file
is the policy source of truth:

```json
{
  "version": 1,
  "blockingEnabled": true,
  "blockedSites": ["facebook.com", "linkedin.com"],
  "blockedCategories": ["social-networks"],
  "cooldownSeconds": 120,
  "pauseSeconds": 600,
  "upstreamDNSServers": ["1.1.1.1", "1.0.0.1"]
}
```

Hostnames use suffix semantics: blocking `example.com` also blocks
`www.example.com`. The schema is in `common/config/config.schema.json`.
Ephemeral pause state is stored separately in the App Group container.

The macOS app snapshots validated policy into each sandboxed Network Extension
configuration. The Chrome extension reads and writes the same file through the
`com.stayfocused.bridge` native-messaging host. Without the native app, the
extension retains `chrome.storage` as an explicit development fallback.

## Build and test

```bash
make bootstrap
make check
```

Useful targets:

```bash
make web-build
make web-test-e2e
make macos-test
make macos-build-spm
make macos-generate
make macos-build-unsigned
```

Run `make help` for the complete command list.

### Chrome

Load `web/` as an unpacked extension from `chrome://extensions`. The checked-in
manifest key fixes the development extension identifier so the native host can
authorize it consistently.

### macOS

Building and activating the system network filter requires:

1. macOS 15 or newer and full Xcode selected with `xcode-select`, not only
   Command Line Tools. SwiftPM checks require Swift 6.2 or newer.
2. [XcodeGen](https://github.com/yonaskolb/XcodeGen), installable with
   `brew install xcodegen`.
3. Apple development team `F3RQD5H37A` and provisioning profiles containing the
   Network Extension and System Extension entitlements. The team-derived bundle
   IDs are `com.f3rqd5h37a.stayfocused` and
   `com.f3rqd5h37a.stayfocused.dns-proxy`. The shared macOS application group is
   `F3RQD5H37A.com.stayfocused.shared`.
4. User approval for the system extension and network filters in System Settings.

The host app must be installed in a system Applications directory before macOS
will activate its system extension. Build, install into `/Applications`, and
launch the development-signed app with:

```bash
make macos-run DEVELOPMENT_TEAM=YOUR_TEAM_ID
```

Use `make macos-build-unsigned` for compilation-only validation or
`make macos-archive DEVELOPMENT_TEAM=YOUR_TEAM_ID` to produce a signed archive.
The system-extension configuration is intended for direct development or
Developer ID distribution rather than the Mac App Store.

macOS permits only one active unmanaged system-wide DNS proxy configuration and
one unmanaged content-filter configuration. Stay Focused detects another
provider and leaves it untouched rather than silently replacing it.

## Network behavior

Blocked DNS questions receive a synthetic NXDOMAIN response with no SOA
negative-cache record. Allowed questions are forwarded to the configured IP
literals in order, with failover bounded by one four-second request budget.
TCP and UDP DNS are supported.

Apple documents [`NEDNSProxyProvider`](https://developer.apple.com/documentation/networkextension/nednsproxyprovider)
flows as UDP/TCP port 53 sockets, so encrypted DNS alone would bypass that layer.
Stay Focused also installs an
[`NEFilterDataProvider`](https://developer.apple.com/documentation/networkextension/nefilterdataprovider)
that inspects HTTP Host headers and TLS ClientHello server names. While blocking
is active, UDP port 443 is rejected so browsers retry inspectable TLS over TCP.

Encrypted ClientHello, remote-resolving proxies, and direct IP connections can
hide the destination hostname from a native content filter. The Chrome extension
therefore remains the exact browser-navigation backstop, while the native filter
also covers Chrome Secure DNS and cached-address connections when the hostname is
present in ordinary TLS SNI.

## Category data

The checked-in snapshot contains 120,480 normalized domains across Porn,
Gambling, Dating, Piracy, Social Networks, Online Gaming, and Video Streaming.
The sources and licenses are documented in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Refresh the pinned snapshot and regenerate browser rules with:

```bash
make web-update-categories
make web-build
```

## License

Project code is MIT licensed. Third-party category snapshots and generated rule
artifacts retain the licenses documented in `THIRD_PARTY_NOTICES.md`.
