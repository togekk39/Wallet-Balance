#!/usr/bin/env bash
# Compare the actual APKs, not just their filenames or release metadata.
set -euo pipefail
tools="${ANDROID_HOME:?}/build-tools/35.0.0"
identity() {
  local file="$1" info cert code
  info=$("$tools/aapt2" dump badging "$file" | sed -n '1p')
  [[ "$info" == "package: name='app.luma.wallet.beta' "* ]] || { echo "Wrong application ID" >&2; return 1; }
  code=$(sed -n "s/^.* versionCode='\([0-9]*\)'.*/\1/p" <<< "$info")
  cert=$("$tools/apksigner" verify --print-certs "$file" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')
  [[ "$cert" =~ ^[a-f0-9]{64}$ && "$code" =~ ^[0-9]+$ ]] || return 1
  printf '%s %s\n' "$cert" "$code"
}
new=$(identity "$1")
if [[ -n "${2:-}" ]]; then
  old=$(identity "$2")
  [[ "${old% *}" == "${new% *}" ]] || { echo "Signing certificate changed. Restore the original signing secret." >&2; exit 1; }
  (( ${new##* } > ${old##* } )) || { echo "Refusing duplicate or older build" >&2; exit 1; }
fi
echo "$new"
