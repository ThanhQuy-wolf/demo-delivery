# demo-delivery — hướng dẫn cài đặt

Demo tích hợp [`delivery-quote-service`](https://github.com/ThanhQuy-wolf/delivery-quote-installer)
(bản phát hành **v1.0.0**, dùng nguyên, không sửa code) vào một hệ thống có đăng nhập:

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
[Release v1.0.0](https://github.com/ThanhQuy-wolf/delivery-quote-installer/releases/tag/v1.0.0), mở lên,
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

**Cách 2: giải nén zip.** Tải `delivery-quote-service-v1.0.0.zip` ở cùng Release, giải nén vào
`demo-delivery\delivery-quote-service`, rồi tạo file `.env` từ `.env.example`:

```powershell
Copy-Item delivery-quote-service\.env.example delivery-quote-service\.env
notepad delivery-quote-service\.env    # điền GOONG_API_KEY và GOONG_MAPTILES_KEY
```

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

Muốn kiểm nhanh bằng curl thì chạy `bash tests/smoke.sh` trong Git Bash.

## 5. Tắt

```powershell
docker compose down                 # tắt và xoá container
docker compose down --rmi local     # ...và xoá luôn image đã build
```

## 6. Sự cố thường gặp

| Hiện tượng | Cách sửa |
|---|---|
| `env file … delivery-quote-service/.env not found` | Chưa cài service vào thư mục này (mục 2) |
| `delivery-quote` thoát ngay, log báo `Thiếu GOONG_API_KEY` | Chưa điền key trong `delivery-quote-service\.env` |
| `Bind for 0.0.0.0:8080 failed: port is already allocated` | Cổng 8080 đang bận. Đổi `"8080:80"` trong `docker-compose.yml` thành `"8081:80"`, rồi thêm `http://localhost:8081/*` cho Maptiles key |
| Trang Map báo *Goong từ chối Maptiles key (HTTP 403)* | Chưa làm mục 3, hoặc vừa làm nhưng chưa có hiệu lực |
| API trả 502 | Một container đang khởi động lại hoặc bị lỗi. Xem `docker compose ps` và `docker compose logs <tên service>` |
| API trả 401 sau khi chạy lại compose | Mỗi lần khởi động, auth-service sinh khoá JWT mới nên token cũ hết hiệu lực. Đăng nhập lại là được |
