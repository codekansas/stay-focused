# Common policy data

`common/` contains the language-neutral policy contract shared by the Chrome
extension and macOS application.

- `config/config.schema.json` defines configuration version 1.
- `config/default-config.json` seeds `~/.stayfocused/config.json` when the first
  browser migration or native save initializes it.
- `config/categories.json` defines category identity and presentation metadata.
- `categories/` contains the normalized domain snapshots used by both blockers.

The native application and Chrome bridge make locked, field-level writes to
`~/.stayfocused/config.json`. They mirror validated configuration into the App
Group container used by the DNS proxy; ephemeral pause state lives separately
in that container. Chrome reads and writes the source file through the
`com.stayfocused.bridge` native-messaging host; `chrome.storage` is only a cache
and a development fallback when the native application is not installed.
