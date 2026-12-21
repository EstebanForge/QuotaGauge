# Fireworks Nexus

QuotaGauge tracks the Session and Monthly included-usage windows of a Fireworks Nexus Pro or Team plan.

## What it tracks

| Metric  | Meaning                                    |
| ------- | ------------------------------------------ |
| Session | Usage in the 5-hour rolling window         |
| Monthly | Usage in the current monthly plan period   |

QuotaGauge shows the included-usage percentages. Values above 100% are clamped to 100%; overage is not shown.

## Setup

Install the Nexus CLI and sign in:

```sh
nexus login
```

QuotaGauge reads the stored key with `nexus key export --stored-only` and reads the account path from `~/.nexus/minted-key.json`. It does not copy or store the key.

On macOS, the first refresh may show a keychain prompt for the Nexus CLI. Allow it. Choose "Always Allow" to avoid prompts on later refreshes.

The Nexus CLI key expires after 7 days. When it expires, run `nexus login` again.

The provider calls the same Nexus endpoints as the Nexus app:

- `GET https://api.fireworks.ai/v1/accounts/{account}/nexusPlans?pageSize=10`
- `GET https://api.fireworks.ai/v1/accounts/{account}/users/{user}/nexusPlanUsage`

These endpoints are not part of Fireworks' public API documentation. Nexus accounts are separate from Fireworks platform accounts; a platform API key does not carry a Nexus plan.

## Plans

- **Pro** and **Team** show both windows.
- **Enterprise** shows the plan name and a notice. Fireworks does not return the included-usage windows for Enterprise through this endpoint.

## Troubleshooting

- **Fireworks Nexus CLI was not found** - install the Nexus CLI so `nexus` is on `PATH` or in `~/.local/bin`.
- **Sign in to Fireworks Nexus** or **Your Fireworks Nexus sign-in expired** - run `nexus login`, then refresh.
- **Fireworks Nexus could not access the system keychain** - allow the Nexus CLI access to the keychain, then retry.
- **Fireworks Nexus rejected the stored key or account** - run `nexus login` again.
- **The Fireworks Nexus CLI returned an unexpected key** - update the Nexus CLI, then run `nexus login` again.
- **No active Fireworks Nexus plan** - subscribe to a Nexus plan at [nexus.fireworks.ai](https://nexus.fireworks.ai/).
