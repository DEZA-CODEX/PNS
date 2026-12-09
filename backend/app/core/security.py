from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import secrets

import bcrypt

MAX_PASSWORD_BYTES = 1024
MAX_SCRYPT_N = 1 << 20
MAX_SCRYPT_MEM = 128 * 1024 * 1024
_BCRYPT_SHA256_PREFIX = "bcrypt-sha256$"
_DUMMY_BCRYPT_HASH = bcrypt.hashpw(b"pns-constant-time-dummy", bcrypt.gensalt(rounds=12)).decode(
    "ascii"
)


def _prehash_sha256_b64(encoded: bytes) -> bytes:
    return base64.b64encode(hashlib.sha256(encoded).digest())


def hash_password(password: str) -> str:
    encoded = password.encode("utf-8")
    if len(encoded) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password must not exceed {MAX_PASSWORD_BYTES} bytes.")
    if len(encoded) > 72:
        hashed = bcrypt.hashpw(_prehash_sha256_b64(encoded), bcrypt.gensalt(rounds=12)).decode(
            "ascii"
        )
        return f"{_BCRYPT_SHA256_PREFIX}{hashed}"
    return bcrypt.hashpw(encoded, bcrypt.gensalt(rounds=12)).decode("ascii")


async def hash_password_async(password: str) -> str:
    return await asyncio.to_thread(hash_password, password)


def _decode_urlsafe(value: str) -> bytes:
    padded = value + "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or not isinstance(password, str):
        return False
    encoded = password.encode("utf-8")
    if len(encoded) > MAX_PASSWORD_BYTES:
        return False
    if stored_hash.startswith(_BCRYPT_SHA256_PREFIX):
        inner_hash = stored_hash[len(_BCRYPT_SHA256_PREFIX) :]
        if not inner_hash.startswith(("$2a$", "$2b$", "$2y$")):
            return False
        try:
            compatible_hash = inner_hash.replace("$2y$", "$2b$", 1)
            return bcrypt.checkpw(_prehash_sha256_b64(encoded), compatible_hash.encode("ascii"))
        except (ValueError, TypeError):
            return False
    if stored_hash.startswith(("$2a$", "$2b$", "$2y$")):
        try:
            compatible_hash = stored_hash.replace("$2y$", "$2b$", 1)
            return bcrypt.checkpw(encoded[:72], compatible_hash.encode("ascii"))
        except (ValueError, TypeError):
            return False
    if not stored_hash.startswith("scrypt$"):
        return False
    try:
        _, n_value, r_value, p_value, salt_value, expected_value = stored_hash.split("$")
        n = int(n_value)
        r = int(r_value)
        p = int(p_value)
        salt = _decode_urlsafe(salt_value)
        expected = _decode_urlsafe(expected_value)
        if (
            n < 2
            or n > MAX_SCRYPT_N
            or n & (n - 1)
            or not 1 <= r <= 32
            or not 1 <= p <= 16
            or not 16 <= len(expected) <= 128
            or len(salt) > 128
        ):
            return False
        required_mem = 256 * n * r
        if required_mem > MAX_SCRYPT_MEM:
            return False
        actual = hashlib.scrypt(
            encoded,
            salt=salt,
            n=n,
            r=r,
            p=p,
            dklen=len(expected),
            maxmem=max(32 * 1024 * 1024, required_mem),
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError, MemoryError, OverflowError):
        return False


async def verify_password_async(password: str, stored_hash: str) -> bool:
    return await asyncio.to_thread(verify_password, password, stored_hash)


async def verify_dummy_password_async(password: str) -> None:
    await asyncio.to_thread(verify_password, password[:72], _DUMMY_BCRYPT_HASH)


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
