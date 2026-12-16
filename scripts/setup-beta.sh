#!/usr/bin/env bash
# Run once in Termux as the repository owner. Do not use bash -x.
set +x
set -euo pipefail
umask 077
repo=togekk39/Wallet-Balance
branch=codex/luma-android
secret=LUMA_BETA_SIGNING_SEED
folder="$HOME/.luma-beta"
backup="$folder/signing-seed"
export GH_HOST=github.com
if ! command -v gh >/dev/null; then
  pkg install -y gh
fi
if ! gh auth status --hostname github.com >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web
fi
# Fail closed on missing access. Never replace an existing secret.
names=$(gh secret list --repo "$repo" --json name --jq '.[].name')
if grep -Fxq "$secret" <<< "$names"; then
  echo "GitHub 已有簽章設定，保留原值。"
else
  if [[ ! -f "$backup" ]]; then
    releases=$(gh api --paginate "repos/$repo/releases?per_page=100" --jq '.[].tag_name')
    if grep -q '^android-beta-' <<< "$releases"; then
      echo "已有 Beta 發行紀錄，請先恢復原本的簽章備份。未建立新金鑰。" >&2
      exit 1
    fi
    mkdir -p "$folder"
    chmod 700 "$folder"
    (set -C; od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$backup")
  fi
  chmod 600 "$backup"
  grep -Eq '^[a-f0-9]{64}$' "$backup" || { echo "簽章備份格式不符，已停止。" >&2; exit 1; }
  gh secret set "$secret" --repo "$repo" < "$backup"
  echo "簽章備份已存至 $backup。請另存至私人密碼管理器，勿公開或貼到聊天中。"
fi
# On an unmerged PR the workflow is absent from main. Re-run the latest
# trusted push instead of requiring workflow_dispatch on the default branch.
run=$(gh run list --repo "$repo" --branch "$branch" --event push --limit 20 \
  --json databaseId,workflowName --jq '[.[]|select(.workflowName=="Android Preview")][0].databaseId // empty')
[[ "$run" =~ ^[0-9]+$ ]] || { echo "找不到建置紀錄，請等下次推送。"; exit 1; }
url="https://github.com/$repo/actions/runs/$run"
echo "建置進度 $url"
get_build_status() { gh api "repos/$repo/actions/runs/$run" --jq '.status'; }
state=$(get_build_status)
while [[ "$state" != completed ]]; do
  sleep 10
  state=$(get_build_status)
done
attempt=$(gh api "repos/$repo/actions/runs/$run" --jq '.run_attempt')
tag="android-beta-$run-$attempt"
if ! gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then
  gh run rerun "$run" --repo "$repo"
  echo "已啟動建置，完成後可從 https://github.com/$repo/releases 下載 Luma-beta.apk。"
else
  echo "下載 https://github.com/$repo/releases/download/$tag/Luma-beta.apk"
fi
