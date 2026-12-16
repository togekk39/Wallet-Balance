"""Recover the same private key AND byte-identical Android signing certificate.
All parameters, including certificate encoding, are part of the update identity.
"""
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt


def identity(seed):
    if not (32 <= len(seed) <= 256 and seed.isascii() and seed.isprintable()
            and len(set(seed)) >= 12 and seed.strip() == seed):
        raise ValueError("Use a new random secret with at least 32 printable ASCII characters")
    # Uniform scalar reduction with 128 extra bits. Use only a random signing
    # secret, never an account password, wallet key or mnemonic.
    material = Scrypt(salt=b"app.luma.wallet.beta/signing/v1", length=48,
                      n=2**17, r=8, p=1).derive(seed.encode("ascii"))
    curve = ec.SECP256R1()
    key = ec.derive_private_key(1 + int.from_bytes(material, "big") % (curve.group_order - 1), curve)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "Luma Beta")])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(1)
            .not_valid_before(datetime(2025, 1, 1, tzinfo=timezone.utc))
            .not_valid_after(datetime(2125, 1, 1, tzinfo=timezone.utc))
            .sign(key, hashes.SHA256(), ecdsa_deterministic=True))
    return key, cert


if __name__ == "__main__":
    os.umask(0o077)
    directory = Path(sys.argv[1])
    key, cert = identity(os.environ.pop("LUMA_BETA_SIGNING_SEED"))
    (directory / "key.pk8").write_bytes(key.private_bytes(
        serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    (directory / "cert.der").write_bytes(cert.public_bytes(serialization.Encoding.DER))
