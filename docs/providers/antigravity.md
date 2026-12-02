# Antigravity

QuotaGauge tracks the shared Gemini and Claude quota pools reported by Antigravity.

## What it tracks

| Metric        | Meaning                                             |
| ------------- | --------------------------------------------------- |
| Five Hour     | Shared Gemini pool in the rolling 5-hour window     |
| Weekly        | Shared Gemini pool in the weekly window             |
| Claude        | Shared non-Gemini pool in the rolling 5-hour window |
| Claude Weekly | Shared non-Gemini pool in the weekly window         |

Only the pools available to the signed-in account are shown.

## How it reads the quota

QuotaGauge never reads a credential and never calls a service endpoint. It uses the interfaces that
the Antigravity service offers for this, in this order:

1. **The Antigravity CLI in headless mode.** QuotaGauge runs `agy -p /quota --output-format json`
   and reads the quota from its answer. The CLI prints a table of the remaining share of each pool,
   and QuotaGauge reads that table. The CLI must be installed and signed in.
2. **The Antigravity app runtime.** While the Antigravity app runs, its language server serves the
   quota of the account the app is signed in to. QuotaGauge calls that server on the loopback
   interface. From app version 2.37.0 the server publishes its ports and CSRF token in daemon
   descriptor files under `~/.gemini/antigravity/daemon/`; older builds pass them on the command
   line, and both shapes are discovered.
3. **Any other local runtime.** The other apps of the same family start a runtime of their own
   (`~/.gemini/bin/agy --hub`). It answers the same quota call and is used when nothing above
   answered.

The first source that answers the quota wins. A source that fails does not stop the next one. No
API key needs to be added to QuotaGauge, and no sign-in credential is stored or copied by
QuotaGauge.

Only a runtime reports the plan of the account, so the plan shows while a runtime runs and stays
empty when the CLI answers alone.

## Sign-in

Sign in through Antigravity or run `agy`. The CLI sign-in is what the first source needs, so keep
`agy` signed in for the quota to work while the app is closed. The CLI reads its credential from
the macOS keychain, so the first run may ask for permission.

## Troubleshooting

- **Not signed in** — open Antigravity or run `agy`, complete sign-in, then refresh QuotaGauge.
- **Usage temporarily unavailable** — wait briefly and refresh again.
- **Values never move while the app shows different numbers** — sign `agy` in so the first source
  answers, or start the Antigravity app so its runtime can be read.
- **The app shows a plan, QuotaGauge does not** — only a runtime reports the plan, so it shows
  while the Antigravity app or another runtime of the family is running.
