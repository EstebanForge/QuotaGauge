#!/usr/bin/env bash
# Full local macOS release leg: fresh frontend build, cross-compile, bundle,
# Apple-sign, tar, updater-sign. Usage: release-macos.sh [output-dir]
# Optional: RELEASE_UPLOAD=1 also uploads the tarball + .sig to the GitHub
# release named after the version (repo resolved from origin).
# Every step guards a failure this pipeline actually hit once:
#   - brew's rust shadows rustup's rustc (no darwin std) -> PATH fix below
#   - stale dist/ baked an old version into the UI -> npm run build is mandatory
#   - the rustc linker script is ephemeral -> recreated under the output dir
#   - Apple's timestamp server is unreachable here -> rcodesign --timestamp-url none
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$REPO_ROOT"
PATH="$HOME/.cargo/bin:$PATH"
export PATH

OUT=${1:-${TMPDIR:-/tmp}/quotagauge-macos-release}
SDK=${SDKROOT_OVERRIDE:-$HOME/.local/opt/macos-sdk/MacOSX.sdk}
KEYS_DIR=${RELEASE_SIGN_KEYS:-$HOME/Dev/Sign-Keys-Certs/xyz-actitud}
P12=${P12_FILE:-$KEYS_DIR/developer-id-application.p12}
P12_PASS=${P12_PASSWORD_FILE:-$KEYS_DIR/p12-password}
API_KEY=$KEYS_DIR/asc-api-key.json
ENTITLEMENTS="$REPO_ROOT/scripts/macos-cross/entitlements.plist"
UPDATER_KEY=$HOME/.tauri/quotagauge-updater.key

for cmd in cargo npm node clang llvm-ar rcodesign openssl zip unzip tar gh; do
  command -v "$cmd" >/dev/null || { echo "missing command: $cmd" >&2; exit 1; }
done
command -v ld64.lld >/dev/null || { echo "missing command: ld64.lld" >&2; exit 1; }
for file in "$SDK/System" "$P12" "$P12_PASS" "$API_KEY" "$ENTITLEMENTS" "$UPDATER_KEY" \
  "$REPO_ROOT/src-tauri/icons/icon.icns" "$REPO_ROOT/scripts/macos-cross/bundle-app.sh"; do
  [[ -e $file ]] || { echo "missing: $file" >&2; exit 1; }
done

VERSION=$(grep -oP '(?<="version": ")[^"]+' src-tauri/tauri.conf.json | head -1)
[[ -n $VERSION ]] || { echo "could not read version from src-tauri/tauri.conf.json" >&2; exit 1; }

mkdir -p "$OUT"
LINKER="$OUT/apple-link.sh"
cat > "$LINKER" <<EOF
#!/usr/bin/env bash
exec $(command -v clang) -target arm64-apple-macos11 \\
  -isysroot "$SDK" \\
  -fuse-ld=$(command -v ld64.lld) -Wl,-platform_version,macos,11.0,27.0 "\$@"
EOF
chmod +x "$LINKER"

echo "==> frontend dist (fresh; generate_context! embeds it at compile time)"
npm run build >/dev/null

echo "==> cross-compiling for aarch64-apple-darwin"
(
  cd src-tauri
  SDKROOT="$SDK" \
    CC_aarch64_apple_darwin="$(command -v clang)" \
    AR_aarch64_apple_darwin="$(command -v llvm-ar)" \
    CFLAGS_aarch64_apple_darwin="-isysroot $SDK -mcpu=apple-a14" \
    RUSTFLAGS="-C linker=$LINKER" \
    cargo build --release --target aarch64-apple-darwin --features tauri/custom-protocol
)

echo "==> bundling and signing"
bash scripts/macos-cross/bundle-app.sh \
  src-tauri/target/aarch64-apple-darwin/release/quotagauge "$OUT/app"
APP="$OUT/app/QuotaGauge.app"
# Hardened runtime + entitlements are required for notarization; the
# timestamp server flakes on this host, so every rcodesign call retries.
signed=0
for attempt in 1 2 3 4 5; do
  if rcodesign sign --for-notarization --code-signature-flags runtime \
    --entitlements-xml-file "$ENTITLEMENTS" \
    --p12-file "$P12" --p12-password-file "$P12_PASS" "$APP" >/dev/null 2>&1; then
    signed=1
    break
  fi
  echo "rcodesign sign attempt ${attempt}/5 failed (tsa/network flake); retrying" >&2
  sleep 5
done
if [[ $signed -ne 1 ]]; then
  echo "✗ signing failed for $APP" >&2
  exit 1
fi
rcodesign verify "$APP/Contents/MacOS/quotagauge"

echo "==> notary submission"
ZIP="$OUT/QuotaGauge-$VERSION-macos-arm64.zip"
(cd "$OUT/app" && zip -q -rX "$ZIP" QuotaGauge.app)
submitted=0
for attempt in 1 2 3 4 5; do
  if submit_out="$(rcodesign notary-submit --api-key-file "$API_KEY" "$ZIP" 2>&1)"; then
    submitted=1
    break
  fi
  echo "notary submit attempt ${attempt}/5 failed (network flake); retrying" >&2
  sleep 8
done
if [[ $submitted -ne 1 ]]; then
  echo "${submit_out}" >&2
  echo "✗ notary submit failed" >&2
  exit 1
fi
submission_id="$(grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' <<<"$submit_out" | head -1)"
[[ -n $submission_id ]] || { echo "${submit_out}" >&2; echo "✗ could not read submission id" >&2; exit 1; }
echo "submission id: $submission_id"

wait_ok=0
for attempt in $(seq 1 20); do
  if rcodesign notary-wait --api-key-file "$API_KEY" --max-wait-seconds 60 "$submission_id" >/dev/null 2>&1; then
    wait_ok=1
    break
  fi
  sleep 10
done
if [[ $wait_ok -ne 1 ]]; then
  echo "✗ notary polling kept failing (network); resume later with:" >&2
  echo "  rcodesign notary-wait --api-key-file $API_KEY $submission_id" >&2
  exit 1
fi
# rcodesign prints verdicts lowercase; notary-list flakes on the same
# network path as the submit call, so fall back to the notary-log verdict.
final_state="$(rcodesign notary-list --api-key-file "$API_KEY" 2>/dev/null | grep "$submission_id" | awk '{print $NF}' || true)"
if [[ -z "$final_state" ]]; then
  final_state="$(rcodesign notary-log --api-key-file "$API_KEY" "$submission_id" 2>/dev/null | grep -o '"status": *"[^"]*"' | head -1 | sed 's/.*"status": *"\([^"]*\)".*/\1/' || true)"
fi
if [[ "${final_state,,}" != "accepted" ]]; then
  rcodesign notary-log --api-key-file "$API_KEY" "$submission_id" 2>&1 | tail -40 >&2 || true
  echo "✗ notarization verdict: ${final_state:-unknown}" >&2
  exit 1
fi
echo "✓ notarization Accepted: $submission_id"

# The ticket rides inside the stapled bundle; the updater tarball is built
# from the stapled app so offline Gatekeeper checks work too.
# Ticket delivery flakes on the same network path as everything else Apple.
stapled=0
for attempt in 1 2 3 4 5; do
  if rcodesign staple "$APP" >/dev/null 2>&1; then
    stapled=1
    break
  fi
  echo "rcodesign staple attempt ${attempt}/5 failed (ticket-delivery flake); retrying" >&2
  sleep 10
done
if [[ $stapled -ne 1 ]]; then
  echo "✗ stapling failed for $APP" >&2
  exit 1
fi
rm -f "$ZIP"

TARBALL="$OUT/QuotaGauge-$VERSION-macos-arm64.tar.gz"
tar -czf "$TARBALL" -C "$OUT/app" QuotaGauge.app

echo "==> updater signature"
TAURI_SIGNING_PRIVATE_KEY="$(cat "$UPDATER_KEY")" \
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
  node_modules/.bin/tauri signer sign "$TARBALL" >/dev/null

if [[ ${RELEASE_UPLOAD:-0} == 1 ]]; then
  echo "==> uploading to release $VERSION"
  gh release upload "$VERSION" --clobber "$TARBALL" "$TARBALL.sig"
fi

echo "==> done (v$VERSION)"ls -la "$TARBALL" "$TARBALL.sig"
sha256sum "$TARBALL"
echo "upload: RELEASE_UPLOAD=1 $0, or: gh release upload $VERSION $TARBALL $TARBALL.sig --clobber"
