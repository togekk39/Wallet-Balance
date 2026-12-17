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

在 OneKey 內建瀏覽器開啟 [Luma 交易頁](https://togekk39.github.io/Wallet-Balance/) 後，點右下角「⋯」加入書籤或釘選分頁。之後在 Luma 點「交易 → OneKey ↗」即可切回錢包。OneKey Android 6.8.0 無法指定分頁，若沒有回到原分頁，請從書籤開啟。首次可用「連結錢包 → OneKey → 複製網址並開啟 OneKey」。

已移除 Reown 與 WalletConnect。APK 僅檢查 OneKey 和 Gem Wallet 的 Solana 原生直連能力。已查核的 Android 版本都未提供這項協定，安裝 APK 不能直接簽署。請先在 OneKey 交易頁用空帳戶測試。授權留在該頁，不會傳回 APK。請先閱讀[相容性與待驗證項目]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$sha/docs/wallet-compatibility.md)和[交易風險]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$sha/docs/trading.md)。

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
