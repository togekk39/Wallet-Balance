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
  python3 .github/check-direct.py "$dir/Luma-beta.apk"
  cat > "$RUNNER_TEMP/notes.md" <<NOTES
[下載 Luma Beta APK]($url) · [SHA-256 校驗檔]($url.sha256)

Android 8.0 以上。已有 Luma Beta 請直接覆蓋更新，保留原有設定與本機資料。請勿先解除安裝。
獨立的 Luma Dev 與舊版 Preview 使用不同套件，資料各自保存。

請使用支援 Mobile Wallet Adapter 的 Salmon Wallet Android 1.4.0 或更新版本。在 Luma 選「交易 → Solana → 連結錢包 → Salmon Wallet」。先用空帳戶測試，在錢包內核對主網、帳戶及每次授權或簽署請求。Osmosis 可查行情與試算，無法透過 MWA 簽署。

自行簽署 MWA Test 時，請選「Salmon Wallet · MWA Test」。Luma 會直接讀取手機上的簽署憑證 SHA-256。核對套件名稱和指紋後按「確認信任」，不用複製貼上。信任後不會自動連線。請用全新無資產帳戶測試 Devnet 連線，勿匯入現有助記詞或核准主網交易。

請先閱讀[相容性與待驗證項目]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$sha/docs/wallet-compatibility.md)和[交易風險]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$sha/docs/trading.md)。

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
