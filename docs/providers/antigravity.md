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

## Sign-in and local data

Sign in through Antigravity or run `agy`. QuotaGauge reuses Antigravity's locally stored credentials
and can also discover a compatible running Antigravity language server. No API key needs to be added
to QuotaGauge.

The language server path is preferred: it reads the quota of the account the Antigravity app itself
is signed in to. From app version 2.37.0 the server publishes its ports and CSRF token in daemon
descriptor files under `~/.gemini/antigravity/daemon/`; older builds pass them on the command line,
and both shapes are discovered. When the app is closed, QuotaGauge falls back to the cloud API with
local credentials — those may belong to a different Google account than the app (for example after
an account switch), and the pools of that other account can look permanently untouched.

When the local token files are absent, QuotaGauge reads the `gemini` login keychain item that the
Antigravity stack owns. macOS can raise one access prompt for that foreign item; after it, the
refresh credential is mirrored into QuotaGauge's own keychain item (`xyz.actitud.quotagauge.antigravity`),
so later reads stay silent even when the owning app rotates its credentials. Deleting that mirror
item (or signing out in Antigravity) makes QuotaGauge fall back to the live sources on the next
refresh.

## Troubleshooting

- **Not signed in** — open Antigravity or run `agy`, complete sign-in, then refresh QuotaGauge.
- **Sign-in expired** — authenticate again in Antigravity or with `agy`.
- **Credentials could not be read** — reopen Antigravity so its local sign-in state can be restored.
- **Usage temporarily unavailable** — wait briefly and refresh again.
- **Values never move while the app shows different numbers** — QuotaGauge is reading cloud data for
  another Google account (usually a stale keychain mirror while the app is not running). Start the
  Antigravity app so QuotaGauge can read its language server, or delete the mirror item in Keychain
  Access (`xyz.actitud.quotagauge.antigravity`) and refresh once to re-read the live login.
