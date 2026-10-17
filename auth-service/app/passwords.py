"""Kiểm tra mật khẩu bằng PBKDF2-HMAC-SHA256 (thư viện chuẩn, không cần cài thêm).

Chuỗi băm có dạng  pbkdf2_sha256:<số vòng>:<salt>:<digest>  (salt, digest là base64url).
"""

import base64
import hashlib
import hmac

ALGORITHM = "pbkdf2_sha256"


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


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
