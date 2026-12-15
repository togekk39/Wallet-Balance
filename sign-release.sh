#!/usr/bin/env bash
# Sign only with a key stored outside this source tree. Both files are read by apksigner.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory.}"
: "${LUMA_KEYSTORE:?Set LUMA_KEYSTORE to an absolute path to a PKCS#12 keystore.}"
: "${LUMA_PASSWORD_FILE:?Set LUMA_PASSWORD_FILE to an absolute path to a protected, single-line password file.}"
tools="$ANDROID_HOME/build-tools/35.0.0"
dir=build/outputs/apk/release
apk="$dir/Luma.apk"
./gradlew assembleRelease "$@"
"$tools/apksigner" sign --ks "$LUMA_KEYSTORE" --ks-key-alias luma \
  --ks-pass "file:$LUMA_PASSWORD_FILE" --v4-signing-enabled false \
  --out "$apk" "$dir/Luma-release-unsigned.apk"
"$tools/zipalign" -c -p 4 "$apk"
"$tools/apksigner" verify --verbose --print-certs "$apk"
echo "$apk"
