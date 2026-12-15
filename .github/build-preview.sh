#!/usr/bin/env bash
# Build a non-debuggable, independently signed APK for phone testing.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
temp="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/luma.XXXXXXXX")"
export LUMA_KEYSTORE="$temp/preview.p12"
export LUMA_PASSWORD_FILE="$temp/password"
trap 'rm -f "$LUMA_KEYSTORE" "$LUMA_PASSWORD_FILE"; rmdir "$temp"' EXIT

if [[ -n "${PREVIEW_KEYSTORE_B64:-}" ]]; then
  : "${PREVIEW_KEYSTORE_PASSWORD:?Missing preview keystore password}"
  printf '%s' "$PREVIEW_KEYSTORE_B64" | base64 --decode > "$LUMA_KEYSTORE"
  printf '%s\n' "$PREVIEW_KEYSTORE_PASSWORD" > "$LUMA_PASSWORD_FILE"
  unset PREVIEW_KEYSTORE_B64 PREVIEW_KEYSTORE_PASSWORD
else
  echo "Using a one-time test key. Reinstall the preview when the signature changes."
  openssl rand -hex 32 > "$LUMA_PASSWORD_FILE"
  keytool -genkeypair -alias luma -storetype PKCS12 -keyalg RSA -keysize 3072 \
    -keystore "$LUMA_KEYSTORE" -storepass:file "$LUMA_PASSWORD_FILE" \
    -dname "CN=Luma Preview" -validity 3650
fi

./sign-release.sh -PlumaPreview lintRelease "$@"
mkdir -p build/preview
cp build/outputs/apk/release/Luma.apk build/preview/Luma-preview.apk
cd build/preview
sha256sum Luma-preview.apk > Luma-preview.apk.sha256
