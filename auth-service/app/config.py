"""Cấu hình auth-service: cố định trong code, không cần .env.

Auth ở demo này chỉ là lớp vỏ để minh hoạ gateway chặn người chưa đăng nhập; thứ được test
là delivery-quote-service. Nên ở đây một tài khoản cố định, khoá JWT tự sinh mỗi lần khởi động.
"""

import secrets

USERNAME = "demo"
# Băm PBKDF2 của "demo123"
PASSWORD_HASH = "pbkdf2_sha256:600000:JVQThQz8Ow-xxrq5tyL_9g:TX8BpRHWpGoxRR1b9OuOyr3UlR4f-L_YoQLrF9fSmJY"

# Sinh ngẫu nhiên lúc khởi động: restart auth-service thì mọi token cũ hết hiệu lực, đăng nhập lại.
JWT_SECRET = secrets.token_urlsafe(48)
JWT_TTL_SECONDS = 3600
