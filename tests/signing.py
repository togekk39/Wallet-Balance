"""Detect any change to the signer before using a real secret."""
import hashlib
import runpy
from pathlib import Path

from cryptography.hazmat.primitives import hashes

identity = runpy.run_path(str(Path(__file__).parents[1] / ".github/beta-key.py"))["identity"]
# Public test vector, strictly for testing. Never use this to sign an APK.
test_seed = hashlib.sha256(b"public-test-vector").hexdigest()
expected = "6c6c201e132db31e320af033478b58f843399f8930cf085768225b59214ce365"
for _ in range(2):
    key, cert = identity(test_seed)
    assert cert.public_key() == key.public_key()
    assert cert.fingerprint(hashes.SHA256()).hex() == expected
assert identity(test_seed[::-1])[1].fingerprint(hashes.SHA256()).hex() != expected
for bad in ["", "short", "a" * 48, test_seed + "\n"]:
    try:
        identity(bad)
    except ValueError:
        continue
    raise AssertionError("Bad seed accepted")
print("Signing certificate regression checks passed")
