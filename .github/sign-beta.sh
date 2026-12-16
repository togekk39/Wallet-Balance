#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${LUMA_BETA_SIGNING_SEED:?No signing secret. Refusing to publish an incompatible APK.}"
tools="${ANDROID_HOME:?}/build-tools/35.0.0"
temp="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/luma.XXXXXXXX")"
trap 'rm -f "$temp/key.pk8" "$temp/cert.der"; rmdir "$temp"' EXIT
python3 .github/beta-key.py "$temp"
unset LUMA_BETA_SIGNING_SEED
out=build/beta
mkdir -p "$out"
"$tools/apksigner" sign --key "$temp/key.pk8" --cert "$temp/cert.der" \
  --v4-signing-enabled false --out "$out/Luma-beta.apk" build/outputs/apk/release/Luma-release-unsigned.apk
cd "$out"
"$tools/zipalign" -c -p 4 Luma-beta.apk
"$tools/apksigner" verify --verbose --print-certs Luma-beta.apk
sha256sum Luma-beta.apk > Luma-beta.apk.sha256
