# demo-delivery — hướng dẫn cài đặt

Demo tích hợp [`delivery-quote-service`](https://github.com/ThanhQuy-wolf/delivery-quote-installer)
(bản phát hành **v1.2.0**, dùng nguyên, không sửa code) vào một hệ thống có đăng nhập:

- `gateway` (nginx, cổng **8080**): phục vụ giao diện, kiểm token trước khi chuyển request vào service báo giá.
- `auth-service`: lớp đăng nhập tối giản, **không cần cấu hình**. Tài khoản cố định `demo` / `demo123`.
- `delivery-quote`: service báo giá giao hàng, gọi Goong Maps. Đây là phần được test chính.

Chỉ có **một file cấu hình** cần quan tâm: `delivery-quote-service\.env` chứa key Goong.

## 1. Chuẩn bị

- **Docker Desktop**, đang chạy.
- **Key Goong** (đăng ký ở <https://account.goong.io>):
  - `GOONG_API_KEY`: REST key, bắt buộc.
  - `GOONG_MAPTILES_KEY`: Maptiles key, cần cho bản đồ nền ở trang Map.

## 2. Cài `delivery-quote-service` vào thư mục này

Service phải nằm ở `demo-delivery\delivery-quote-service`. Chọn một trong hai cách.

**Cách 1: `setup.exe` (Windows).** Tải `setup.exe` ở
[Release v1.2.0](https://github.com/ThanhQuy-wolf/delivery-quote-installer/releases/tag/v1.2.0), mở lên,
chọn thư mục project là thư mục `demo-delivery` này, dán hai key rồi bấm **Cài đặt**.

Không cần giao diện thì chạy headless trong PowerShell (key đưa qua biến môi trường để không nằm
trong lịch sử lệnh):

```powershell
$env:GOONG_API_KEY = "<REST key>"
$env:GOONG_MAPTILES_KEY = "<Maptiles key>"
.\setup.exe --headless --target "C:\VS code\SOA\demo-delivery" --mode docker --log install.log
Get-Content install.log -Tail 3     # dòng cuối phải là "XONG. ..."
```

> ⚠️ Cài xong, setup.exe **tự chạy service ở cổng 8000**. Demo này chạy service qua compose nên
> hãy tắt bản đó: chạy `delivery-quote-service\stop.bat` (hoặc đóng cửa sổ uvicorn).
>
> SmartScreen có thể chặn `setup.exe` vì chưa ký số: bấm **More info → Run anyway**.

**Cách 2: giải nén zip.** Tải `delivery-quote-service-v1.2.0.zip` ở cùng Release, giải nén vào
`demo-delivery\delivery-quote-service`, rồi tạo file `.env` từ `.env.example`:

```powershell
Copy-Item delivery-quote-service\.env.example delivery-quote-service\.env
notepad delivery-quote-service\.env    # điền GOONG_API_KEY và GOONG_MAPTILES_KEY
```

**Đã cài bản cũ (v1.0.0 / v1.1.x)?** Chạy lại `setup.exe` của v1.2.0 vào cùng thư mục, hoặc giải
nén zip v1.2.0 đè lên `delivery-quote-service` (giữ file `.env`). Rồi build lại container:

```powershell
docker compose up --build -d delivery-quote
```

Từ v1.2.0, bảng giá đặt theo từng xe (`BIKE_BASE_FEE_VND`, `CAR_FEE_PER_KM_VND`...). Nếu `.env` còn
`BASE_FEE_VND` hoặc `FEE_PER_KM_VND` của bản cũ thì service không khởi động: xoá hai dòng đó (xem
`.env.example` của service).

## 3. Cho phép Maptiles key chạy ở `localhost:8080`

Maptiles key bị khoá theo URL. Vào <https://account.goong.io>, mở Maptiles key và **thêm
`http://localhost:8080/*`** vào phần giới hạn URL. Có thể phải chờ vài phút mới có hiệu lực.

Bỏ qua bước này thì trang Map vẫn chạy nhưng bản đồ nền chỉ là nền xám. Các trang khác không
cần Maptiles key.

## 4. Chạy

```powershell
docker compose up --build -d
docker compose ps        # chờ cả 3 container báo (healthy)
```

Mở <http://localhost:8080>, đăng nhập bằng **`demo` / `demo123`**.

### Các trang

| Trang | API của service (qua `/delivery/api`) |
|---|---|
| Autocomplete | `GET /places/autocomplete` → `GET /places/detail` |
| Geocoding | `GET /geocode?address=` / `?latlng=` |
| Distance Matrix | `POST /quote` (hai điểm, một xe) |
| Map | `GET /map/config`, `POST /route` |
| **Giao nhiều điểm** (mới, v1.2.0) | `GET /provider`, `POST /quote/multi`, `POST /route` với `stops` |

### Demo giao nhiều điểm và gom request

Trang **Giao nhiều điểm** (<http://localhost:8080/multi/>):

1. Bấm **Điền 5 điểm mẫu** (toạ độ có sẵn, không tốn lượt Autocomplete), hoặc gõ địa chỉ / bấm lên
   bản đồ: lần đầu là điểm lấy hàng A, các lần sau là điểm giao (tối đa 8).
2. Bấm **Báo giá**. Một lần `POST /quote/multi` trả về:
   - **thứ tự giao ngắn nhất** (`order`) và số km tiết kiệm so với thứ tự đã nhập (`saved_km`);
   - **giá của cả 4 loại xe**, tách phí mở cửa / theo km / phụ phí mỗi điểm giao thêm. Xe nhà cung cấp
     không hỗ trợ thì hiện lý do thay vì giá;
   - số liệu **gom request Distance Matrix** (`matrix`): số request service đã gửi Goong, số ô ma trận
     Goong tính tiền, số cặp điểm lấy từ cache.
3. Trang gọi tiếp `POST /route` với `stops` (A rồi các điểm giao theo `order`) và vẽ tuyến. Chọn xe khác
   trong bảng giá thì chỉ vẽ lại tuyến, không báo giá lại.

Khung **Gom request** ghi lại mọi lần gọi để so sánh:

| Thử | Thấy gì |
|---|---|
| Báo giá lần đầu | Vài request, mỗi request gom nhiều cặp điểm (ma trận sắp thứ tự thường chỉ 1 request) |
| **Gọi lại cùng điểm** | `0` request, `0` ô: mọi cặp lấy từ cache (giữ 10 phút), không tốn tiền Goong |
| Thêm một điểm giao rồi báo giá | Chỉ hỏi các cặp có điểm mới, phần còn lại lấy từ cache |
| Bỏ chọn *Tự sắp thứ tự* | Không cần ma trận đầy đủ, chỉ hỏi các chặng của tuyến |

Gom request diễn ra giữa service và Goong nên không hiện trong khung *Luồng API* của trình duyệt
(ở đó chỉ có một `POST /quote/multi`); con số lấy từ response của service.

## 5. Kiểm thử

```powershell
bash tests/smoke.sh                                 # curl: gateway, đăng nhập, /quote, /quote/multi + cache
cd tests/e2e; npm install; npx playwright test      # Playwright trên Chrome có sẵn, gọi Goong thật
```

## 6. Tắt

```powershell
docker compose down                 # tắt và xoá container
docker compose down --rmi local     # ...và xoá luôn image đã build
```

## 7. Sự cố thường gặp

| Hiện tượng | Cách sửa |
|---|---|
| `env file … delivery-quote-service/.env not found` | Chưa cài service vào thư mục này (mục 2) |
| `delivery-quote` thoát ngay, log báo `Thiếu GOONG_API_KEY` | Chưa điền key trong `delivery-quote-service\.env` |
| `delivery-quote` thoát ngay sau khi lên v1.2.0, log nhắc `BASE_FEE_VND` | Xoá `BASE_FEE_VND` / `FEE_PER_KM_VND` khỏi `.env` (mục 2) |
| Trang Giao nhiều điểm báo 404 ở `/quote/multi` | Service vẫn là bản cũ. Cài v1.2.0 rồi `docker compose up --build -d delivery-quote` |
| `Bind for 0.0.0.0:8080 failed: port is already allocated` | Cổng 8080 đang bận. Đổi `"8080:80"` trong `docker-compose.yml` thành `"8081:80"`, rồi thêm `http://localhost:8081/*` cho Maptiles key |
| Trang Map báo *Goong từ chối Maptiles key (HTTP 403)* | Chưa làm mục 3, hoặc vừa làm nhưng chưa có hiệu lực |
| API trả 502 | Một container đang khởi động lại hoặc bị lỗi. Xem `docker compose ps` và `docker compose logs <tên service>` |
| API trả 401 sau khi chạy lại compose | Mỗi lần khởi động, auth-service sinh khoá JWT mới nên token cũ hết hiệu lực. Đăng nhập lại là được |
