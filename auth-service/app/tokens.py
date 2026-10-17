"""Phát hành và kiểm tra JWT (HS256), cộng một danh sách thu hồi cho đăng xuất.

JWT là stateless: server không nhớ đã phát token nào, nên "đăng xuất" theo nghĩa thật chỉ có
thể làm bằng cách ghi lại `jti` của token bị thu hồi cho tới khi nó tự hết hạn. Danh sách này
nằm trong bộ nhớ của process: đủ cho demo một container. Hệ thống thật chạy nhiều bản sao thì
cần chỗ lưu chung (Redis...), hoặc dùng token sống ngắn + refresh token.
"""

import time
import uuid

import jwt

from app.config import settings

ALGORITHM = "HS256"
ISSUER = "demo-delivery-auth"


class TokenError(Exception):
    """`reason` là mã ngắn, gateway chuyển thành thông báo trong body 401."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# jti -> exp (epoch giây). Hết hạn thì tự bỏ đi, token đó cũng đã vô dụng.
_revoked: dict[str, int] = {}


def issue(username: str) -> str:
    now = int(time.time())
    claims = {
        "sub": username,
        "iss": ISSUER,
        "iat": now,
        "exp": now + settings.jwt_ttl_seconds,
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(claims, settings.jwt_secret, algorithm=ALGORITHM)


def decode(token: str) -> dict:
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[ALGORITHM],  # chốt thuật toán: không nhận "alg": "none" hay RS256 giả
            issuer=ISSUER,
            options={"require": ["sub", "exp", "iat", "jti"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("token_expired") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenError("invalid_token") from exc
    if claims["jti"] in _revoked:
        raise TokenError("token_revoked")
    return claims


def revoke(claims: dict) -> None:
    now = int(time.time())
    for jti in [jti for jti, exp in _revoked.items() if exp <= now]:
        del _revoked[jti]
    _revoked[claims["jti"]] = int(claims["exp"])
