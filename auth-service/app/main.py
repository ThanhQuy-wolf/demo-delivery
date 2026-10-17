"""Auth service của demo: phát JWT khi đăng nhập, và trả lời gateway "token này dùng được không".

Gateway (nginx) gọi GET /verify trước MỌI request vào /delivery/api/... (auth_request).
Service này không biết gì về giao hàng; delivery-quote-service cũng không biết gì về đăng
nhập. Mỗi service một việc, gateway ghép chúng lại.

Lỗi trả theo RFC 9457 (application/problem+json), giống delivery-quote-service.
"""

import hmac

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from app import tokens
from app.config import settings
from app.passwords import verify_password

app = FastAPI(
    title="Auth Service (demo-delivery)",
    version="1.0.0",
    # Đứng sau gateway ở /auth/..., không cần trang tài liệu public
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


class ProblemError(Exception):
    def __init__(self, status: int, title: str, detail: str, headers: dict | None = None):
        super().__init__(detail)
        self.status = status
        self.title = title
        self.detail = detail
        self.headers = headers or {}


def problem(request: Request, status: int, title: str, detail, headers: dict | None = None, **extra):
    return JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        headers=headers,
        content={
            "type": "about:blank",
            "title": title,
            "status": status,
            "detail": detail,
            # Path theo góc nhìn của browser: gateway gửi kèm prefix /auth
            "instance": request.headers.get("x-forwarded-prefix", "") + request.url.path,
            **extra,
        },
    )


@app.exception_handler(ProblemError)
async def problem_handler(request: Request, exc: ProblemError) -> JSONResponse:
    return problem(request, exc.status, exc.title, exc.detail, exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [{"loc": list(err["loc"]), "msg": err["msg"]} for err in exc.errors()]
    return problem(request, 422, "Invalid request", "Body không hợp lệ, xem 'errors'.", errors=errors)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "Bearer"
    expires_in: int
    username: str


@app.get("/health")
async def health():
    return {"status": "ok"}


# `def` thường (không async): PBKDF2 tốn CPU ~0,3 s, FastAPI chạy hàm này trong threadpool
# để không chặn event loop đang phục vụ /verify của các request khác.
@app.post("/login", response_model=LoginResponse)
def login(body: LoginRequest):
    # Luôn băm mật khẩu kể cả khi sai username: thời gian phản hồi như nhau, kẻ dò không đoán
    # được username nào tồn tại.
    password_ok = verify_password(body.password, settings.demo_password_hash)
    user_ok = hmac.compare_digest(body.username.encode(), settings.demo_username.encode())
    if not (password_ok and user_ok):
        raise ProblemError(401, "Invalid credentials", "Sai tên đăng nhập hoặc mật khẩu.")
    return LoginResponse(
        access_token=tokens.issue(settings.demo_username),
        expires_in=settings.jwt_ttl_seconds,
        username=settings.demo_username,
    )


def _claims_from(request: Request) -> dict:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if not header:
        raise tokens.TokenError("missing_token")
    if scheme.lower() != "bearer" or not token.strip():
        raise tokens.TokenError("invalid_token")
    return tokens.decode(token.strip())


@app.get("/verify")
async def verify(request: Request):
    """Cho nginx `auth_request`: chỉ mã HTTP là quan trọng (2xx = cho qua, 401 = chặn).

    Header X-Auth-User / X-Auth-Reason được gateway đọc bằng `auth_request_set`: user để
    chuyển tiếp cho service phía sau, reason để viết thông báo lỗi rõ ràng.
    """
    try:
        claims = _claims_from(request)
    except tokens.TokenError as exc:
        return problem(
            request,
            401,
            "Unauthorized",
            exc.reason,
            headers={"X-Auth-Reason": exc.reason, "WWW-Authenticate": "Bearer"},
        )
    return Response(status_code=204, headers={"X-Auth-User": claims["sub"]})


@app.post("/logout", status_code=204)
async def logout(request: Request):
    """Thu hồi token đang dùng. Token đã hỏng/hết hạn thì coi như đã đăng xuất (idempotent)."""
    try:
        tokens.revoke(_claims_from(request))
    except tokens.TokenError:
        pass
    return Response(status_code=204)
