"""Băm và kiểm tra mật khẩu bằng PBKDF2-HMAC-SHA256 (thư viện chuẩn, không cần cài thêm).

Chuỗi băm có dạng  pbkdf2_sha256:<số vòng>:<salt>:<digest>  (salt, digest là base64url).
Dùng dấu ':' thay vì '$' như Django vì docker compose coi '$' trong .env là biến cần thay thế.
"""

import base64
import hashlib
import hmac
import os

ALGORITHM = "pbkdf2_sha256"
# Mức OWASP khuyến nghị cho PBKDF2-HMAC-SHA256 (2023). Mỗi lần login tốn ~0,3 giây CPU.
ITERATIONS = 600_000


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def hash_password(password: str, *, iterations: int = ITERATIONS) -> str:
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return f"{ALGORITHM}:{iterations}:{_b64(salt)}:{_b64(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, iterations, salt, expected = encoded.split(":")
        if algorithm != ALGORITHM:
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), _unb64(salt), int(iterations))
    except ValueError:
        return False
    # So sánh thời gian hằng: không để lộ "đúng được bao nhiêu byte" qua thời gian phản hồi
    return hmac.compare_digest(digest, _unb64(expected))


def is_valid_hash(encoded: str) -> bool:
    parts = encoded.split(":")
    return len(parts) == 4 and parts[0] == ALGORITHM and parts[1].isdigit()
