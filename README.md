# demo-delivery — tích hợp `delivery-quote-service` vào hệ thống có đăng nhập

Demo cho seminar SOA: một hệ thống microservice nhỏ có **đăng nhập**, dùng
[`delivery-quote-service`](https://github.com/ThanhQuy-wolf/delivery-quote-installer) (báo giá
giao hàng, gọi Goong Maps) đúng như một nhóm bên ngoài sẽ dùng: cài bản phát hành **v1.0.0**,
**không sửa một dòng code nào của service**.

Ý chính cần mang về: service báo giá **không có đăng nhập**. Việc chặn người chưa đăng nhập
nằm ở **API gateway**, gateway hỏi **auth-service** trước khi chuyển request đi tiếp. Mỗi
service chỉ làm một việc, gateway ghép chúng lại.

---

## 1. Kiến trúc

```
                         ┌──────────────────────── docker compose (mạng nội bộ) ─────────────────────────┐
                         │                                                                                │
 ┌─────────┐   :8080     │  ┌──────────────────────┐   /auth/...        ┌──────────────────────────────┐   │
 │ Browser │─────────────┼─▶│   gateway (nginx)    │───────────────────▶│ auth-service :8001           │   │
 │         │◀────────────┼──│                      │                    │  POST /login  → JWT HS256    │   │
 └─────────┘  cùng một   │  │  /         → file    │  auth_request      │  GET  /verify → 204 / 401    │   │
      │       origin,    │  │     tĩnh frontend/   │──────────────────▶ │  POST /logout → thu hồi jti  │   │
      │       không cần  │  │                      │  (mọi request      └──────────────────────────────┘   │
      │       CORS       │  │  /delivery/api/...   │   /delivery/api)                                     │
      │                  │  │   1. hỏi /verify     │                    ┌──────────────────────────────┐   │
      │                  │  │   2. 2xx → chuyển    │───────────────────▶│ delivery-quote :8000         │──┼──▶ Goong REST API
      │                  │  │      tiếp, 401 → chặn│   /api/...         │ (bản phát hành v1.0.0,       │   │   (key ở server)
      │                  │  └──────────────────────┘                    │  không sửa, không đăng nhập) │   │
      │                  │                                              └──────────────────────────────┘   │
      │                  └────────────────────────────────────────────────────────────────────────────────┘
      │
      └──────────────── ảnh bản đồ (tile) tải thẳng từ tiles.goong.io bằng Maptiles key ──────────────────▶ Goong Maptiles
```

| Đường dẫn (qua `http://localhost:8080`) | Đi tới | Cần token? |
|---|---|---|
| `/`, `/login/…`, `/dashboard/…`, … | file tĩnh trong `frontend/` | Không (trang tự kiểm và chuyển về login) |
| `/auth/login`, `/auth/logout` | `auth-service:8001/login`, `/logout` | Không |
| `/delivery/api/<x>` | `delivery-quote:8000/api/<x>` | **Có**, gateway kiểm |
| `/delivery/` khác (`/delivery/docs`, trang demo gốc…) | — | Luôn 404 |

**Cổng:** chỉ **8080** mở ra máy. `auth-service` (8001) và `delivery-quote` (8000) chỉ nằm trong
mạng nội bộ của compose, browser không gọi thẳng được.

### Luồng xác thực

```
Browser                       gateway (nginx)                 auth-service            delivery-quote
   │ POST /auth/login {user,pass} │                                │                        │
   │─────────────────────────────▶│ ──── POST /login ─────────────▶│ kiểm PBKDF2            │
   │◀──── 200 {access_token} ─────│ ◀──────────────────────────────│ ký JWT HS256, hạn 1 giờ│
   │  (lưu vào sessionStorage)    │                                │                        │
   │                              │                                │                        │
   │ POST /delivery/api/quote     │                                │                        │
   │ Authorization: Bearer <jwt>  │                                │                        │
   │─────────────────────────────▶│ ── GET /verify (chỉ header) ──▶│ kiểm chữ ký, hạn, jti  │
   │                              │ ◀── 204 + X-Auth-User: demo ───│                        │
   │                              │ ─────────── POST /api/quote (X-User: demo, bỏ token) ──▶│
   │◀────────── 200 {distance_km, duration_min, fee_vnd} ─────────────────────────────────────│
   │                              │                                │                        │
   │ (token sai / hết hạn / thiếu)│ ── GET /verify ───────────────▶│                        │
   │                              │ ◀── 401 + X-Auth-Reason ───────│                        │
   │◀─ 401 application/problem+json (request KHÔNG tới delivery-quote)                       │
```

Lỗi ở mọi tầng đều theo **RFC 9457** (`application/problem+json`), giống delivery-quote-service.

### Cấu trúc thư mục

```
demo-delivery/
├─ docker-compose.yml          gateway + auth-service + delivery-quote
├─ .env.example                cấu hình auth-service (copy thành .env)
├─ gateway/nginx.conf          định tuyến + auth_request + lỗi 401/502 dạng problem+json
├─ auth-service/               FastAPI, Python 3.12: /login, /verify, /logout, /health
├─ frontend/                   HTML/CSS/JS thuần, không framework, không CDN
│  ├─ common/                  base.css, api.js (fetch + Bearer + khung "Luồng API"),
│  │                           auth.js (token trong sessionStorage, đăng xuất), place-picker.js
│  ├─ login/  dashboard/
│  ├─ autocomplete/  geocoding/  distance/  map/     mỗi thư mục: .html .css .js
│  └─ vendor/maplibre/         MapLibre GL 4.7.1 (chép sẵn)
├─ tests/smoke.sh              kiểm nhanh bằng curl
├─ tests/e2e/                  Playwright (Chrome có sẵn trên máy)
└─ delivery-quote-service/     do setup.exe cài vào — không commit, không sửa
```

Mỗi file JS của trang tính năng mở đầu bằng phần **"luồng gọi API theo thứ tự"**, và từng
đoạn code có đánh dấu `// Bước 1`, `// Bước 2`… Đọc từ trên xuống là thấy thứ tự gọi API.

---

## 2. Cài đặt

Cần: **Docker Desktop** (đang chạy), **key Goong** (REST key, và Maptiles key nếu muốn có bản
đồ nền). Đăng ký ở <https://account.goong.io>.

### 2.1. Cài `delivery-quote-service` vào thư mục này

**Cách 1 — `setup.exe` (Windows).** Tải `setup.exe` ở
[Release v1.0.0](https://github.com/ThanhQuy-wolf/delivery-quote-installer/releases/tag/v1.0.0),
mở lên, **chọn thư mục project là thư mục `demo-delivery` này**, dán `GOONG_API_KEY` (và
`GOONG_MAPTILES_KEY`), bấm **Cài đặt**. Service được tạo ở `demo-delivery\delivery-quote-service`.

Không cần giao diện thì chạy headless trong PowerShell. Key đưa qua biến môi trường để không
nằm trong lịch sử lệnh:

```powershell
$env:GOONG_API_KEY = "<REST key>"
$env:GOONG_MAPTILES_KEY = "<Maptiles key>"
.\setup.exe --headless --target "C:\VS code\SOA\demo-delivery" --mode docker --log install.log
Get-Content install.log -Tail 3     # dòng cuối phải là "XONG. ..."
```

> ⚠️ setup.exe cài xong sẽ **tự chạy service ở cổng 8000** (một container riêng, hoặc một cửa
> sổ uvicorn nếu Docker chưa bật). Ở demo này compose mới là nơi chạy service, nên tắt bản
> đó đi: **`delivery-quote-service\stop.bat`** (hoặc đóng cửa sổ uvicorn).
>
> SmartScreen có thể chặn `setup.exe` chưa ký số: **More info → Run anyway**.

**Cách 2 — giải nén zip.** Tải `delivery-quote-service-v1.0.0.zip` ở cùng Release, giải nén
vào `demo-delivery\delivery-quote-service`, rồi tạo `delivery-quote-service\.env` từ
`.env.example` trong đó, điền `GOONG_API_KEY` và `GOONG_MAPTILES_KEY`.

Hai cách cho ra cùng một thư mục; compose build image từ đó.

### 2.2. Cho phép Maptiles key chạy ở `localhost:8080`

Maptiles key bị **khoá theo URL** trong dashboard Goong (key này đi tới browser nên được bảo vệ
bằng cách đó). Vào <https://account.goong.io> → Maptiles key → phần giới hạn URL, **thêm
`http://localhost:8080/*`**. Thay đổi có thể mất vài phút mới có hiệu lực.

Chưa thêm thì trang **Map** vẫn chạy: hiện thông báo đỏ giải thích cách sửa, bản đồ nền là
nền xám, vẫn cắm A/B và vẽ tuyến được. Các trang khác không cần Maptiles key.

### 2.3. Tạo `.env` cho auth-service

```powershell
Copy-Item .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"   # dán kết quả vào JWT_SECRET=
```

Mặc định tài khoản là `demo` / `demo123`. `.env` chỉ lưu **băm PBKDF2** của mật khẩu. Đổi
mật khẩu:

```powershell
docker compose run --rm auth-service python -m app.hash_password "mat-khau-moi"
# dán chuỗi pbkdf2_sha256:... vào DEMO_PASSWORD_HASH= trong .env, rồi docker compose up -d
```

Key Goong **không** nằm trong `.env` này: auth-service không cần, và không nên thấy, key của
service khác.

### 2.4. Chạy

```powershell
docker compose up --build
```

Mở <http://localhost:8080>. Ở terminal khác, kiểm tra cả 3 container đều `healthy`:

```powershell
docker compose ps
```

---

## 3. Kịch bản demo trên lớp

Mở Chrome, bật **DevTools (F12)**, để sẵn tab **Network** (tích *Preserve log*) và **Console**.

| # | Làm gì | Cho người xem thấy |
|---|---|---|
| 1 | Mở thẳng <http://localhost:8080/map/map.html> khi chưa đăng nhập | Bị chuyển về `/login/login.html?reason=login_required&next=/map/map.html`. Đăng nhập xong sẽ quay lại đúng trang Map |
| 2 | Ở Console gõ `await (await fetch('/delivery/api/health')).json()` | Gateway trả **401** problem+json: *"Thiếu header Authorization…"*. Request không hề tới delivery-quote-service |
| 3 | Đăng nhập với mật khẩu sai | Khung đỏ *"Sai tên đăng nhập hoặc mật khẩu."*; khung **Luồng API** ghi `POST /auth/login 401`; Network → Response là `application/problem+json` |
| 4 | Đăng nhập `demo` / `demo123` | DevTools → **Application → Session Storage** → khoá `demo-delivery.token` là JWT. Xem nội dung: `JSON.parse(atob(sessionStorage['demo-delivery.token'].split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))` → `sub`, `exp` (1 giờ), `jti` |
| 5 | Dashboard → **Autocomplete**, gõ `cho ben thanh` | Gõ liền tay chỉ sinh **1** request (debounce 300 ms). Chọn gợi ý → `GET /places/detail`. Khung Luồng API: hai URL có **cùng `session=`**, rồi session token đổi sang cái mới. Network → bấm một request → **Headers** có `Authorization: Bearer …` |
| 6 | **Geocoding**: bấm *Tìm toạ độ*, rồi *Dùng toạ độ này cho chiều ngược lại* | Một endpoint, hai chiều (`?address=` / `?latlng=`). Nhập `abc` vào ô toạ độ → **400** problem+json do chính service trả, gateway chuyển nguyên |
| 7 | **Distance Matrix**: chọn A, B, phương tiện → *Báo giá* | Luồng: 2× (autocomplete → detail) rồi `POST /quote`. Mở *Request và response* để thấy `/quote` nhận **toạ độ**, không nhận chuỗi địa chỉ. Đổi phương tiện là báo giá lại |
| 8 | **Map**: bấm 2 điểm lên bản đồ | `GET /map/config` rồi `POST /route`, vẽ tuyến. Network lọc `goong`: tile đi **thẳng** tới `tiles.goong.io` bằng Maptiles key (không qua gateway); REST key thì không bao giờ xuất hiện ở browser |
| 9 | Terminal: `docker compose logs -f gateway` | Mỗi request có `user=demo`: gateway lấy tên từ JWT và chuyển cho service phía sau qua header `X-User` |
| 10 | Trước khi đăng xuất, chép token (bước 4). Bấm **Đăng xuất**, rồi chạy `curl.exe -i http://localhost:8080/delivery/api/health -H "Authorization: Bearer <token vừa chép>"` | **401** *"Token đã bị thu hồi vì người dùng đã đăng xuất."* Token bị chép ra ngoài cũng hết dùng được. Vào lại trang tính năng thì bị đưa về login |
| 11 | `curl.exe http://localhost:8000/api/health` | Không kết nối được: service báo giá không mở ra ngoài, muốn gọi phải qua gateway |

Gợi ý nói thêm khi demo:
- JWT là *stateless*: gateway không cần hỏi database, nhưng muốn "đăng xuất thật" thì phải
  nhớ `jti` đã thu hồi (ở đây giữ trong bộ nhớ của auth-service).
- Nhóm nào cũng tích hợp được theo cùng cách: thêm khối `delivery-quote` vào compose, và một
  `location` có `auth_request` trên gateway của mình. Xem `gateway/nginx.conf`, phần
  `location /delivery/api/`.

---

## 4. Kiểm thử

```bash
# Kiểm nhanh bằng curl (Git Bash)
bash tests/smoke.sh

# E2E bằng Playwright, dùng Google Chrome có sẵn (channel="chrome", headless)
cd tests/e2e
npm install
npx playwright test
```

Bộ E2E gồm 17 test:
- gateway: 401 khi thiếu token / token giả / token đã thu hồi; login sai trả 401 problem+json;
  không lộ trang gốc và các cổng nội bộ;
- giao diện: chưa đăng nhập thì bị đưa về login; login → dashboard → cả 4 trang chạy với
  Goong thật, khung Luồng API ghi đúng request; đăng xuất xong không gọi API được nữa;
  không tràn ngang ở 1366px và 390px.

Cần compose đang chạy.

---

## 5. Tắt

```powershell
docker compose down                 # tắt và xoá container + mạng
docker compose down --rmi local     # ...và xoá luôn image đã build
```

Container của setup.exe (nếu còn chạy): `delivery-quote-service\stop.bat`.

---

## 6. Sự cố thường gặp

| Hiện tượng | Nguyên nhân / cách sửa |
|---|---|
| `auth-service` thoát ngay, log báo `JWT_SECRET … ít nhất 32 ký tự` | Chưa điền `JWT_SECRET` trong `.env` (mục 2.3) |
| `delivery-quote` thoát ngay, log báo `Thiếu GOONG_API_KEY` | Chưa có `delivery-quote-service/.env` hoặc thiếu key (mục 2.1) |
| `env file … delivery-quote-service/.env not found` | Chưa cài service vào thư mục này |
| `Bind for 0.0.0.0:8080 failed: port is already allocated` | Cổng 8080 bận. Đổi `"8080:80"` trong compose thành `"8081:80"`, và nhớ thêm `http://localhost:8081/*` cho Maptiles key |
| Trang Map báo *Goong từ chối Maptiles key (HTTP 403)* | Chưa thêm `http://localhost:8080/*` vào khoá URL của Maptiles key (mục 2.2), hoặc vừa thêm và chưa có hiệu lực |
| API trả 502 *Gateway không gọi được service phía sau* | Một service đang khởi động lại hoặc bị lỗi: `docker compose ps`, `docker compose logs <service>` |
| Gọi API bị 401 *Token đã hết hạn* | Token sống 1 giờ (`JWT_TTL_SECONDS`). Đăng nhập lại |

## 7. Giới hạn (cố ý giữ đơn giản cho demo)

- Một tài khoản, cấu hình trong `.env`; chưa giới hạn số lần đăng nhập sai.
- Danh sách token đã thu hồi nằm trong bộ nhớ của auth-service: restart là mất, chạy nhiều
  bản sao thì cần chỗ lưu chung (Redis…).
- Chạy HTTP trên localhost. Triển khai thật phải dùng HTTPS.
- Token để trong `sessionStorage`, nên trang có lỗ hổng XSS là token bị đọc được. Frontend chỉ
  hiển thị dữ liệu bằng `textContent`, không dùng `innerHTML`.
