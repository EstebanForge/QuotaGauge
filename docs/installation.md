# Installation

## Download

| Platform | Available builds                           | Download                                                                           |
| -------- | ------------------------------------------ | ---------------------------------------------------------------------------------- |
| Windows  | x64 and ARM64 installers                   | [Download for Windows](https://github.com/EstebanForge/QuotaGauge/releases/latest) |
| macOS    | Universal DMG for Apple Silicon and Intel  | [Download for macOS](https://github.com/EstebanForge/QuotaGauge/releases/latest)   |
| Linux    | x64 and ARM64 AppImage and Debian packages | [Download for Linux](https://github.com/EstebanForge/QuotaGauge/releases/latest)   |

Open the latest release and pick the file for your platform:

- **Windows:** `_x64-setup.exe` or `_arm64-setup.exe`
- **macOS:** `_universal.dmg` (requires macOS 11 or later)
- **Linux:** `.AppImage` or `.deb`

QuotaGauge checks for updates automatically. Update payloads are cryptographically signed with the project's updater key, independent of operating-system package signing.

## Package signing

With native signing, Windows installers are Authenticode-signed and macOS builds are Developer ID signed and notarized. Without native signing, Windows installers are unsigned, so SmartScreen may ask for confirmation on first run, and macOS builds are only ad-hoc signed, so Gatekeeper may block the first open. For an unsigned Windows installer:

> More info → Run anyway (on Windows SmartScreen alert)

For an unsigned macOS build:

> Right-click the app → Open (first launch only)

Download QuotaGauge only from this repository's official release page. Each release's notes state its exact native-signing status.

## Coming from OpenQuota

On first launch, QuotaGauge imports your existing OpenQuota settings database and saved API keys automatically. Your OpenQuota installation and its data stay untouched.

## Refresh interval

QuotaGauge refreshes provider data in the background every 10 minutes by default. You can change this in Settings under Refresh Interval to 5, 10, or 30 minutes. Existing installations that update from a version before this setting also use 10 minutes until changed; select 5 minutes to keep the old cadence. Data older than twice the selected interval is marked stale.

## API keys

Most providers use credentials already available on your computer. OpenRouter, Z.ai, Kimi, and MiniMax need an API key, which you add in Customize. QuotaGauge stores it in your operating system's credential store.

Codex subscription limits require a ChatGPT login and are not available in API-key-only sessions.
