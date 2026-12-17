#!/usr/bin/env bash
set -euo pipefail
: "${TARGETS:?Missing release plan}"
identity=$(.github/previous-beta.sh "$RUNNER_TEMP/previous-beta")
previous=()
published=0
if [[ -n "$identity" ]]; then
  previous=("$RUNNER_TEMP/previous-beta/Luma-beta.apk")
fi
while read -r sha expected; do
  dir="apk/$sha"
  if [[ ! -d "$dir" ]]; then
    echo "::warning::No signed APK for $sha. Check its build job."
    continue
  fi
  (cd "$dir" && sha256sum -c Luma-beta.apk.sha256)
  identity=$(.github/check-update.sh "$dir/Luma-beta.apk" "${previous[@]}")
  [[ "${identity##* }" == "$expected" ]] || { echo 'Unexpected version code' >&2; exit 1; }

  # Preserve the conventional tip tag used by scripts/setup-beta.sh.
  tag="android-beta-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
  if [[ "$sha" != "$GITHUB_SHA" ]]; then tag+="-$sha"; fi
  url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/releases/download/$tag/Luma-beta.apk"
  wallet_status=$(python3 .github/check-project.py "$dir/Luma-beta.apk")
  cat > "$RUNNER_TEMP/notes.md" <<NOTES
[下載 Luma Beta APK]($url) · [SHA-256 校驗檔]($url.sha256)

Android 8.0 以上。已有 Luma Beta 請直接覆蓋更新，保留原有設定與本機資料。請勿先解除安裝。
獨立的 Luma Dev 與舊版 Preview 使用不同套件，資料各自保存。

$wallet_status

僅提供 Gem Wallet、OneKey 熱錢包入口。啟用 WalletConnect 後，可先用空的 Gem Wallet 帳戶驗證 Solana 配對。OneKey 6.8.0 未開放 Solana，兩款錢包均未開放 Osmosis Direct。請參閱[操作及風險說明]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$sha/docs/trading.md)。

版本代碼 ${identity##* } · 簽署憑證 SHA-256 ${identity% *}
來源分支 $GITHUB_REF_NAME · [提交 ${sha:0:7}]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/commit/$sha)
NOTES
  gh release create "$tag" "$dir/Luma-beta.apk" "$dir/Luma-beta.apk.sha256" \
    --repo "$GITHUB_REPOSITORY" --target "$sha" --prerelease --latest=false \
    --title "Luma Beta · $expected" --notes-file "$RUNNER_TEMP/notes.md"
  cat "$RUNNER_TEMP/notes.md" >> "$GITHUB_STEP_SUMMARY"
  previous=("$dir/Luma-beta.apk")
  published=$((published + 1))
done < <(jq -r '.[] | [.sha, .code] | @tsv' <<< "$TARGETS")
if (( published == 0 )); then
  echo '::error::No signed APK matched the release plan.'
  exit 1
fi
