"""Inspect the packaged resource without writing the ID to CI logs."""
import os
import re
import subprocess
import sys
from pathlib import Path

aapt = Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0/aapt2"
dump = subprocess.check_output([aapt, "dump", "resources", sys.argv[1]], text=True)
row = re.search(r' string/wc_project\s+\(\) "([a-f0-9]*)"', dump)
if "--verify-build" in sys.argv:
    if not row or row[1] != os.getenv("LUMA_WC_PROJECT_ID", ""):
        sys.exit("Packaged WalletConnect configuration does not match the build")
if row and len(row[1]) == 32:
    print("已內建 WalletConnect 專案 ID。可用鏈和簽署方式由錢包授權決定。")
else:
    print("本 APK 未內建 WalletConnect 專案 ID。唯讀功能可用，WalletConnect 需另外設定。")
