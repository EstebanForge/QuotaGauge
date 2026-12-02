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

QuotaGauge never reads a credential and never calls a service endpoint. It uses the two interfaces
that the Antigravity service offers for this:

1. **The local runtime.** When the Antigravity app runs, its language server serves the quota of the
   account the app is signed in to. QuotaGauge calls that server on the loopback interface. From app
   version 2.37.0 the server publishes its ports and CSRF token in daemon descriptor files under
   `~/.gemini/antigravity/daemon/`; older builds pass them on the command line, and both shapes are
   discovered.
2. **The Antigravity CLI in headless mode.** When the app is not running, QuotaGauge runs
   `agy -p /quota --output-format json` and reads the quota from its answer. The CLI must be signed
   in.

The first source that answers wins. No API key needs to be added to QuotaGauge, and no sign-in
credential is stored or copied by QuotaGauge.

## Sign-in

Sign in through Antigravity or run `agy`. The CLI sign-in is what the fallback path uses, so keep
`agy` signed in for quota to work while the app is closed.

## Troubleshooting

- **Not signed in** — open Antigravity or run `agy`, complete sign-in, then refresh QuotaGauge.
- **Usage temporarily unavailable** — wait briefly and refresh again.
- **Values never move while the app shows different numbers** — start the Antigravity app so
  QuotaGauge can read its language server, or sign `agy` in so the CLI fallback answers.
- **The app shows a plan, QuotaGauge does not** — the plan comes from the language server, so it is
  only known while the app runs.
