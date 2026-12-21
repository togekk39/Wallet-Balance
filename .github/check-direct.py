"""Guard the packaged Android assets, including the signed release."""
import sys
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as apk:
    for name in apk.namelist():
        if not name.startswith("assets/") or not name.endswith((".js", ".html")):
            continue
        data = apk.read(name).lower()
        if "walletconnect" in name.lower() or any(value in data for value in (
            b"onekey", b"relay.walletconnect", b"@walletconnect/", b"@reown/", b"wc_project", b"wss://"
        )):
            raise SystemExit(f"Unexpected wallet relay reference in {name}")
    if b"connect-src 'none'" not in apk.read("assets/index.html"):
        raise SystemExit("Android requires a bridge-only connection policy")
print("Verified direct-only Android assets")
