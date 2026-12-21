<p align="center">
  <img src="assets/quotagauge-icon.png" alt="QuotaGauge logo" width="140">
</p>

<h1 align="center">QuotaGauge</h1>

<p align="center">
  Track usage and limits across your AI coding tools.
</p>

Every AI coding tool tracks your usage somewhere else. Claude Code in the terminal, Codex in the browser, Copilot in a settings page, and the rest wherever they felt like putting it. QuotaGauge puts all of it in one compact panel that lives in your tray or menu bar: session and weekly limits, reset times, and what you have left.

<p align="center">
  <img src="assets/quotagauge-screenshot.png" alt="QuotaGauge dashboard" width="420">
</p>

## Download

Grab the latest build for your platform from the [releases page](https://github.com/EstebanForge/QuotaGauge/releases/latest).

## Providers

QuotaGauge reads 13 providers out of the box. Most of them use the credentials already sitting on your machine. OpenRouter, Z.ai, Kimi, and MiniMax need an API key you add in Customize, Codex subscription limits need a ChatGPT login, and Fireworks Nexus uses the Nexus CLI sign-in.

- [Claude Code](docs/providers/claude.md)
- [Codex](docs/providers/codex.md)
- [Cursor](docs/providers/cursor.md) (Not tested by main maintainer)
- [Antigravity](docs/providers/antigravity.md)
- [Copilot](docs/providers/copilot.md)
- [Devin](docs/providers/devin.md) (Not tested by main maintainer)
- [Grok](docs/providers/grok.md) (Not tested by main maintainer)
- [OpenCode](docs/providers/opencode.md) (Not tested by main maintainer)
- [OpenRouter](docs/providers/openrouter.md) (Not tested by main maintainer)
- [Z.ai](docs/providers/zai.md)
- [Kimi](docs/providers/kimi.md) (Not tested by main maintainer)
- [MiniMax](docs/providers/minimax.md)
- [Fireworks Nexus](docs/providers/fireworks.md)

Each provider has its own guide with everything it reads and where it reads it from.

## Features

- Tray popup dashboard, with pinned metrics in the tray or macOS menu bar; on Linux without a tray host the dashboard opens as a standalone window
- Show quota used or quota remaining
- Pacing alerts: will your quota last until the next reset?
- Custom layouts: reorder providers, hide rows, choose what stays visible
- Launch at login, global shortcut, system theme
- Cached values show instantly, refreshes happen in the background on a configurable 5, 10, or 30 minute interval (default 10 minutes, previously 5)

Everything runs locally. No account, no cloud backend, no analytics, no telemetry of its own.

## Development

You need Node.js 22 or later and a stable Rust toolchain. [AGENTS.md](AGENTS.md) has the setup, the quality checks, and the build commands.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, and report security problems privately through [SECURITY.md](SECURITY.md).

## Credits

Picked this project up from [OpenUsage](https://github.com/robinebers/openusage) after it went quiet, and I keep it alive as a maintained continuation for Windows, Linux, and macOS. Thanks, robinebers, for the original work.

Thanks to [robinebers](https://github.com/robinebers) ([OpenUsage](https://github.com/robinebers/openusage)) for the original idea this whole project was born from.

Thanks to [deviffyy](https://github.com/deviffyy) ([OpenQuota](https://github.com/deviffyy/OpenQuota)) for forking the original app before it dropped Windows and Linux support to go macOS-only, and for keeping this cross OS compatible version alive.

The app icon is by [improstudio](https://www.flaticon.com/authors/improstudio) on [Flaticon](https://www.flaticon.com), thanks for licensing it for use in projects like this one.

## License

[MIT](LICENSE)
