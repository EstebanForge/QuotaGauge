# AGENTS.md

## Project overview

QuotaGauge is a Tauri 2 desktop app (Rust backend, SolidJS 2 frontend) that shows AI coding
subscription usage and quota limits in a menu-bar panel. It is a maintained continuation of
OpenUsage/OpenQuota and supports 13 providers (claude, codex, copilot, cursor, antigravity, devin,
fireworks, grok, kimi, minimax, opencode, openrouter, zai). Targets Windows, macOS, Linux.

## Setup

Prereqs: Node 22+ (npm included), stable Rust, Tauri 2 platform
prereqs (https://v2.tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev
```

## Commands (`just` recipes)

```sh
just dev                  # tauri dev
just check                # tsc -b
just lint                 # eslint + prettier --check
just test                 # vitest run
just test-rust            # cargo test in src-tauri
just verify               # full gate: versions + contracts + frontend + rust
just build                # vite build -> dist/
just build-linux          # tauri build --bundles deb,appimage,rpm
just ci                   # verify + build locally
```

Or via direct npm commands:

```sh
npm run verify            # full gate: versions + contracts + frontend + rust
npm run lint              # eslint + prettier --check
npm run check             # tsc -b
npm run test              # vitest run
npm run test:watch
npm run build             # vite build -> dist/
npm run build:linux       # tauri build --bundles deb,appimage,rpm
npm run build:installer   # tauri build --bundles nsis (Windows)\nnpm run tauri -- build --bundles dmg   # macOS
```

Rust gates (what `verify:rust` runs, useful singly):

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets        # filter: cargo test <name>
```

Single frontend test file: `npm run test -- src/lib/metrics.test.ts`.

Headless e2e smoke (Linux): `scripts/e2e/smoke.sh <binary> <artifact-dir>` — always pass the
artifact dir; the binary must be built with `--features tauri/custom-protocol` (see gotchas).

## Architecture

- `src/` — SolidJS 2 frontend. `App.tsx` owns the `AppScreen` union ('dashboard' | 'customize' |
  'settings' | `provider:<id>`) and panel chrome; `lib/` holds TSX components, reactive controllers,
  and pure TS modules (backend.ts invoke wrappers, types.ts backend-type mirror, pacing, metricFormat,
  pageTransition, windowController) each with a colocated `*.test.ts`.
- `src-tauri/src/` — Rust backend. `lib.rs` wires setup: `providers::build_registry()` (ALL provider
  construction lives there — contract-pinned), refresh loop, tray, single instance.
  - `providers/<name>/` — one module per provider: `client.rs` (HTTP, via shared
    `providers/http.rs`), `mapper.rs` (payload -> `QuotaWindow`/`Metric`), `mod.rs` (provider impl +
    `definition()` MetricDefinition table + tests). Auth for subscription providers reads the
    vendor CLI's local state; API-key providers use `providers/api_key.rs` + OS credential store.
  - `service.rs` — UsageService: refresh orchestration, state machine, event publication.
  - `commands/` — the Tauri IPC surface; returns `Result<T, String>` at this boundary only.
  - `storage.rs` (SQLite at app_data_dir/quotagauge.db), `settings.rs` (settings domain),
    `models.rs` (shared types mirrored in `src/lib/types.ts`).
  - `window.rs`, `tray_presentation.rs`, `menu_bar.rs`, `tray_icon.rs` (non-macOS renderer),
    `desktop_integration.rs` (tray vs floating-window fallback per platform).
  - `legacy.rs` + `providers/api_key.rs` — one-time import of OpenQuota data (`io.github.deviffyy.openquota`).
- `scripts/verify/` — source-inspection contract verifiers (see gotchas). `scripts/e2e/`,
  `scripts/macos-cross/` — smoke harness, .app bundler.
- `docs/` — installation.md, providers/*.md (per-provider user docs). The full release process
  lives in this file (bump mechanics, Desktop bundles dispatch, local macOS leg, updater
  signature verification); there is no separate releasing guide.
- `src-tauri/gen/` — generated. Never hand-edit.

Data flow: providers -> UsageService refresh (events `usage-state`, `open-screen`,
`main-window-hidden`) -> frontend listeners via lib/backend.ts; commands for user actions.

## Conventions & gotchas

- Versions must stay identical in `package.json`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.toml` — bump all three together; `verify:versions` enforces it.
- Bump mechanics: `npm version <v> --no-git-tag-version` also repairs package-lock.json's root
  version fields; set `tauri.conf.json` and `Cargo.toml` by hand, then `cargo update -p quotagauge`
  syncs Cargo.lock. Prettier reformats `tauri.conf.json`'s dmg block on every write — revert that
  drive-by reformat so the bump commit contains the version line only.
- `scripts/verify/*.js` are NOT in `npm run verify` except `verify:contracts`' five. Run them
  after touching: Tauri commands (`verify-command-contract`), `models.rs` (`verify-model-contract`),
  provider wiring (`verify-provider-registry-contract` regex-asserts the exact
  `Arc::new(XProvider::new)` shape inside `build_registry` in `providers/mod.rs`), single-instance
  setup, and `docs/installation.md` (`verify-platform-smoke` asserts five exact phrases verbatim).
- Any binary meant to run outside `tauri dev` needs `--features tauri/custom-protocol`, or the
  webview serves the vite devUrl and ships a blank window (Linux smoke AND macOS builds).
- macOS hand-delivery: after copying `QuotaGauge.app` into `/Applications`, re-sign it with
  `codesign --force --sign "Apple Development" /Applications/QuotaGauge.app`. The keychain ACLs
  for the single combined API-key item key off the identity's team-anchored designated
  requirement, so this one step is what keeps a new build from re-prompting for keychain access
  (verified 2026-10-26: 0 prompts across builds vs 1 per build ad-hoc). The Apple Development
  cert renews yearly without changing the team ID, so the ACLs survive renewal.
- macOS releases have two wired paths: LOCAL (the proven default, ATTD-Zenless cross-compile +
  rcodesign sign/notarize/staple via `./scripts/macos-cross/release-macos.sh`) and REMOTE
  (dispatch `Release` with a bare-version tag (no `v` prefix) and `ENABLE_MACOS_NATIVE_SIGNING=true`: the tauri
  bundler imports the APPLE_CERTIFICATE p12 into a temp keychain, signs app + dmg with hardened
  runtime, entitlements come from `bundle.macOS.entitlements` (../scripts/macos-cross/entitlements.plist,
  shared with the local leg), notarizes app + dmg via the APPLE_API_KEY trio, and staples by
  default; the platform-smoke action then enforces Developer ID + team + hardened runtime +
  timestamp + stapler on both artifacts before publish). Fresh `npm run build`, then in `src-tauri` the cross recipe
  (SDKROOT=~/.local/opt/macos-sdk/MacOSX.sdk, brew clang CC, llvm-ar AR,
  CFLAGS '-isysroot $SDK -mcpu=apple-a14', RUSTFLAGS linker=/tmp/apple-link.sh — recreate it:
  brew clang -target arm64-apple-macos11 -isysroot $SDK -fuse-ld=/usr/bin/ld64.lld
  -Wl,-platform_version,macos,11.0,27.0 — and run cargo via PATH="$HOME/.cargo/bin:$PATH"
  because brew's rust shadows rustup's and lacks the darwin std; the SDK's tbd files needed a
  2026-11-20 patch adding arm64-macos to their targets lines (backups
  `libSystem*.tbd.bak.*` and `*.tbd.bak.20261120-*` beside them) — older linker/clang combinations tolerated the missing
  arm64 declarations, current clang 23.1.5 does not, so if the SDK is ever re-downloaded the
  patch must be reapplied),
  `scripts/macos-cross/bundle-app.sh`, Developer ID sign the .app for notarization with
  `rcodesign sign --for-notarization --code-signature-flags runtime --entitlements-xml-file
scripts/macos-cross/entitlements.plist --p12-file ~/Dev/Sign-Keys-Certs/xyz-actitud/developer-id-application.p12
--p12-password-file ~/Dev/Sign-Keys-Certs/xyz-actitud/p12-password` (the shared team cert; the old
  apple-dev.p12 was an Apple Development cert, which Gatekeeper rejects for downloads), zip the
  app, notary submit/wait/verdict via the shared `asc-api-key.json` (verdicts print lowercase and
  `notary-list` flakes, so the script falls back to the notary-log verdict), staple with
  `rcodesign staple` (bundles staple; the ticket rides in the bundle so offline Gatekeeper checks
  pass), then re-tar with
  `QuotaGauge.app/` as the only root, updater-sign with `tauri signer sign`, then upload the
  tarball + .sig + a fresh latest.json (three platform keys) to the release. Never rebuild
  dist after the version bump without rebuilding the binary: vite used to bake package.json's
  version into the UI; the app version now comes from the binary at runtime via getVersion().
- Updater manifest: `.sig` files from `tauri signer sign` are ALREADY base64 of minisign text, and
  `latest.json`'s `signature` field must carry that content verbatim (trimmed only). Base64-encoding
  it a second time made every 0.6.2 download fail the updater's security check. Verify
  cryptographically — the tauri CLI has no `verify` subcommand; build a tiny `minisign-verify`
  binary (the same crate the plugin uses) against `plugins.updater.pubkey` in `tauri.conf.json` —
  for all three platforms BEFORE upload, then re-verify the published manifest bytes from the
  release URL. Signature-nonempty + HTTP 200 is not verification. CI updater signatures can ship
  broken (2026-11-24: the workflow's exe.sig did not match its own exe; the identical rerun was
  valid, so it was a runner flake) — verify every platform's pair with the minisign tool before
  publish and fix by re-running the workflow, not by skipping the check.
- Release flow: push the bump commit to main, then dispatch the only active workflow, `Desktop
bundles` (dispatch-only, id 397210994), for the Linux (deb/rpm/AppImage) and Windows (NSIS)
  legs; the macOS arm64 leg is `./scripts/macos-cross/release-macos.sh` locally. Create the GitHub
  release as a draft named after the bare version (no `v` prefix), upload `latest.json` under
  exactly that filename (`gh release upload` has no rename syntax), publish, then re-download the
  published updater assets and re-verify every signature. Draft assets 404 via the REST asset
  endpoint, so pre-publish verification uses the local files only. The `minisign-verify` scratch
  binary must base64-decode-or-pass-through the pubkey and `.sig` files (both wrap minisign text),
  then `PublicKey::verify(whole_file_bytes, sig, true)`; validate it once against the previous
  release's published AppImage + `.sig` pair.
- `cargo test` accepts ONE positional filter — additional filters go after `--`. The rtk output
  wrapper misreports cargo test summaries; write the run to a file and grep it instead.
- `generate_context!` embeds `dist/` at compile time: rebuild the frontend (`npm run build`)
  before any cargo build that should carry current assets, or you ship stale UI silently.
- Rust style: no `unwrap`/`expect` outside `#[cfg(test)]`; typed errors internally, `String` only
  at the command boundary; early returns; tests colocated in `mod tests` plus `src-tauri/tests/`.
  Provider tests mock HTTP with `test_http::serve_once` (fixed connection budget per mock).
- Frontend: SolidJS 2 (`createSignal`/`createMemo`/`createEffect`), discriminated unions over
  boolean flags, behavioral tests in `App.test.ts`. Solid 2 quirks: `<For>` is keyed by reference by
  default (pass primitive IDs when object identity changes across updates), signal writes defer until
  microtask (use `flush()` before synchronous DOM focus, and keep controller authoritative state in
  plain fields paired with a version-tick signal so imperative reads never lag). Reuse the refresh
  epilogue helpers (`publish_refresh*` in notifications.rs), the shared HTTP client
  (`providers/http.rs`), and `apply_api_key_mutation` instead of re-inlining them.
- Frontend test mocks must honor the real invoke contract: a catch-all resolving `undefined` for
  `save_app_settings` poisons the settings mutation queue (a failed mutation bumps the generation,
  so later saves cancel as stale and never invoke). Return
  `{...dismissed, settings: args?.settings ?? dismissed.settings}`.
- Update flow: `updates.check()` returns the fresh `UpdateStatus` or undefined (skipped/failed).
  A manual check that finds the dismissed version clears the dismissal and installs when
  installable; overrides must act only on the returned status, never on previously cached state.
- `windowMode` is a REMOVED setting: floating is purely the no-tray fallback (`floats()` =
  `!tray_available()`), popup chrome comes from `tauri.conf.json` at build time, and persisted
  payloads still carrying `windowMode` must keep loading (serde default; schema_version stays 7).
- Provider credentials are read-only reuse with a fixed precedence; never refresh on QuotaGauge's
  side. Kimi: saved key/env (`KIMI_API_KEY`, `KIMI_CODE_API_KEY`) >
  `~/.kimi-code/credentials/kimi-code.json` (`expires_at` unix seconds) > `~/.pi/agent/auth.json`
  `kimi-coding` entry (`expires` unix millis) — refreshing would rotate the refresh token and break
  the owning client's grant. Antigravity reads NO credential at all. It tries three sources in
  order: the headless CLI (`agy -p /quota --output-format json`), the Antigravity app runtime over
  loopback (the account the app is signed in to), and any other local runtime (the Gemini family
  apps start `~/.gemini/bin/agy --hub`). The first source that answers the quota wins; a source that
  fails does not stop the next one. The CLI answers with a TABLE of the remaining share per pool
  (`Gemini Models  Five Hour Limit Remaining  91%  2026-12-02 17:28 -03`), not with the structured
  groups a runtime returns, so `parse_agy_quota_text` reads it; an untouched pool carries the epoch
  as its reset sentinel and means "no reset". The CLI reads its credential from the macOS keychain,
  so it only answers from a GUI session (an ssh shell gets "authentication failed or timed out"), and
  a signed-out CLI tries to open a login browser, which the opener guard in `cli.rs` blocks. The plan
  comes from a runtime (`GetUserStatus`), so it stays empty when the CLI answers alone. The service
  terms
  (https://antigravity.google/terms, section 6) forbid using service credentials such as OAuth
  tokens inside third-party software and forbid calling service endpoints directly, so the former
  keychain mirror, the token cache and the cloudcode calls are gone for good.
  `scripts/verify/verify-antigravity-local-runtime-contract.js` enforces that: it fails if the
  antigravity provider ever mentions a token, a keychain read or a service endpoint. Do not
  reintroduce them.
  LS 2.37.0+ stopped passing `--csrf_token`/`--extension_server_port` on argv; it publishes ports
  and the CSRF token in `~/.gemini/antigravity/daemon/hub_<port>.json` descriptors, which discovery
  reads before the argv scan. Every descriptor is kept, not only the newest: each runtime is
  classified by the executable it runs from (`/Antigravity...` is the app runtime, anything else is
  another runtime) and the app runtime is tried first. The CLI lookup checks the usual install
  locations too, because on the Mac `agy` lives in `~/.local/bin` and is not on a non-interactive
  shell PATH.
  `~/.gemini/oauth_creds.json` belongs to Google's Gemini CLI (can be a different Google account)
  and is deliberately NOT a source. The agy CLI's non-interactive reports are `-p /quota` and
  `-p /usage`; a bare word like `quota` is answered as a chat prompt (slow, token-burning, no
  groups) and must never be spawned. Kimi
  newer plans return ratio pools (`limit_5h`, `limit_month_total`); the weekly window is gone from
  Kimi entirely (no `limit_7d`; the legacy `usage` weekly section is gone while the `limits`
  array still feeds the session window) and QuotaGauge maps session + monthly only.
- Fireworks Nexus is a separate account system from the Fireworks platform: the provider reads the stored Nexus key via `nexus key export --stored-only`, takes `accounts/{account}/users/{user}` from `~/.nexus/minted-key.json`, and calls the private `nexusPlans` and `nexusPlanUsage` endpoints on `api.fireworks.ai`. Pro/Team return monthly and 5-hour windows; Enterprise returns no windows (the provider shows a notice). A platform API key does not carry a Nexus plan. The stored key expires after 7 days; the provider checks `expiresAt` and asks for `nexus login`.
- `openquota` strings that remain are intentional (legacy migration in legacy.rs, api_key.rs
  LEGACY_SERVICE, README/installation.md migration notes, one log line). Do not "clean them up".
- Repo is currently PRIVATE with CI + Release workflows disabled and Dependabot at 0 (stand-down);
  pushes trigger no runs. Re-enable: `gh workflow enable CI` + `gh workflow enable Release` and
  raise `.github/dependabot.yml`'s `open-pull-requests-limit`. Exception: `Release`
  (`.github/workflows/release.yml`) and `Desktop bundles` are dispatch-only by design — Release's
  macOS leg signs and notarizes natively when the repo variable `ENABLE_MACOS_NATIVE_SIGNING` is
  `true`, using the APPLE_* secrets cut from the shared `~/Dev/Sign-Keys-Certs/xyz-actitud/`
  key folder (Developer ID p12; the old Apple Development p12 in MACOS_SIGNING_P12 is retained but
  unused — Gatekeeper rejects Apple Development signatures for downloads).
- Platform: macOS is an accessory app (LSUIElement, tray-driven); Linux falls back to a floating
  window when no tray host exists (`desktop_integration.rs`, `OPENQUOTA_LINUX_TRAY_HOST` test
  override). Keep platform-specific behavior working on all three OSes.
- Run quality gates as separate invocations (or confirm each tool's output appeared) — chained
  `&&` scripts can short-circuit early and mask failures.
- Run `scripts/e2e/smoke.sh <binary> <artifact-dir>` before tagging ANY release: unit tests cannot
  see the setup hook, and 0.6.3 shipped a boot panic (kimi definition with 3 default pins) that a
  10-second smoke would have caught.
- `builtin_provider_catalog_keeps_the_product_defaults` (providers/registry.rs tests) validates ONLY
  the providers listed in it — every new provider and every `definition()` change must be reflected
  there, or registry invariants (max 2 default pins, visible metric, tray labels) go unchecked.
  Max 2 default pins per provider is a hard registry invariant; Kimi's two pins are Session and
  Monthly.

## Commit & PR guidelines

- Conventional Commits: `type(scope): summary` — scopes seen: providers, zai, antigravity, tray,
  ui, ci, deps, release; `docs:`, `chore:`, `test:`, `refactor:` unscoped. Imperative subject
  <=72 chars. No AI attribution or sign-offs.
- PRs (CONTRIBUTING.md): one change per PR, explain problem + solution, add/update tests when
  behavior changes, screenshots for visible UI changes, run `npm run verify` first.
- Never commit credentials, tokens, or local config. Security issues go through SECURITY.md.
