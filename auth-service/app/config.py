from pydantic_settings import BaseSettings, SettingsConfigDict

from app.passwords import is_valid_hash

# Băm sẵn của "demo123", dùng khi .env không đặt DEMO_PASSWORD_HASH.
# Đổi mật khẩu: python -m app.hash_password "mat-khau-moi", dán kết quả vào .env.
DEFAULT_PASSWORD_HASH = (
    "pbkdf2_sha256:600000:JVQThQz8Ow-xxrq5tyL_9g:TX8BpRHWpGoxRR1b9OuOyr3UlR4f-L_YoQLrF9fSmJY"
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    demo_username: str = "demo"
    demo_password_hash: str = DEFAULT_PASSWORD_HASH

    # Khoá ký JWT. Ai có khoá này là tự ký được token hợp lệ, nên không có giá trị mặc định.
    jwt_secret: str = ""
    jwt_ttl_seconds: int = 3600


settings = Settings()

# Fail-fast: cấu hình sai thì container không lên, thay vì chạy với khoá yếu
if len(settings.jwt_secret) < 32:
    raise RuntimeError(
        "JWT_SECRET trong .env phải dài ít nhất 32 ký tự. Tạo bằng: "
        "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
    )
if not is_valid_hash(settings.demo_password_hash):
    raise RuntimeError("DEMO_PASSWORD_HASH sai định dạng. Tạo bằng: python -m app.hash_password <mật khẩu>")
