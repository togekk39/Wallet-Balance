#!/usr/bin/env bash
# Use only published Betas. A standalone debug release has a different signing identity.
set -euo pipefail
tags=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
  --jq '.[] | select(.draft == false and (.tag_name | startswith("android-beta-"))) | .tag_name')
previous=$(sed -n '1p' <<< "$tags")
if [[ -n "$previous" ]]; then
  gh release download "$previous" --repo "$GITHUB_REPOSITORY" --pattern Luma-beta.apk --dir "$1"
  .github/check-update.sh "$1/Luma-beta.apk"
fi
