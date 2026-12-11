#!/usr/bin/env bash
# Kiểm nhanh gateway bằng curl (chạy được trong Git Bash trên Windows):
#   bash tests/smoke.sh                 # mặc định http://localhost:8080
#   GATEWAY=http://host:8080 bash tests/smoke.sh
set -u
G="${GATEWAY:-http://localhost:8080}"
QUOTE='{"origin":{"lat":10.7770,"lng":106.6953},"destination":{"lat":10.8700,"lng":106.8030},"vehicle":"bike"}'
MULTI='{"pickup":{"lat":10.77253,"lng":106.69804},"drops":[{"lat":10.795,"lng":106.7218},{"lat":10.7323,"lng":106.6996},{"lat":10.7875,"lng":106.7053}]}'
fail=0

check() { # check <tên> <mã mong đợi> <mã thực tế>
  if [ "$2" = "$3" ]; then echo "PASS  $1 ($3)"; else echo "FAIL  $1: mong đợi $2, nhận $3"; fail=1; fi
}

# 1. Không có token -> gateway chặn, request không tới được delivery-quote-service
code=$(curl -s -o /tmp/smoke-body -w '%{http_code}' -X POST "$G/delivery/api/quote" \
  -H 'Content-Type: application/json' -d "$QUOTE")
check "POST /delivery/api/quote không token -> 401" 401 "$code"
echo "      $(cat /tmp/smoke-body)"

# 2. Login sai -> 401 problem+json
ctype=$(curl -s -o /tmp/smoke-body -w '%{http_code} %{content_type}' -X POST "$G/auth/login" \
  -H 'Content-Type: application/json' -d '{"username":"demo","password":"sai"}')
check "POST /auth/login sai mật khẩu -> 401 problem+json" "401 application/problem+json" "$ctype"
echo "      $(cat /tmp/smoke-body)"

# 3. Login đúng -> lấy access_token
TOKEN=$(curl -s -X POST "$G/auth/login" -H 'Content-Type: application/json' \
  -d '{"username":"demo","password":"demo123"}' | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
if [ -n "$TOKEN" ]; then echo "PASS  POST /auth/login đúng -> có token (${#TOKEN} ký tự)"; else echo "FAIL  login đúng không ra token"; fail=1; fi

# 4. Có token -> gọi được /quote (Goong thật)
code=$(curl -s -o /tmp/smoke-body -w '%{http_code}' -X POST "$G/delivery/api/quote" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$QUOTE")
check "POST /delivery/api/quote có token -> 200" 200 "$code"
echo "      $(cat /tmp/smoke-body)"

# 4b. Báo giá nhiều điểm (v1.2.0), gọi hai lần: lần 2 mọi cặp lấy từ cache -> "requests":0
code=$(curl -s -o /tmp/smoke-body -w '%{http_code}' -X POST "$G/delivery/api/quote/multi" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$MULTI")
check "POST /delivery/api/quote/multi -> 200" 200 "$code"
echo "      $(grep -o '"order":[^]]*]\|"matrix":{[^}]*}' /tmp/smoke-body | tr '\n' ' ')"
curl -s -o /tmp/smoke-body -X POST "$G/delivery/api/quote/multi" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$MULTI"
matrix=$(grep -o '"matrix":{[^}]*}' /tmp/smoke-body)
case "$matrix" in
  *'"requests":0,'*) echo "PASS  gọi lại cùng điểm -> không request nào tới Goong ($matrix)" ;;
  *) echo "FAIL  gọi lại cùng điểm vẫn gọi Goong: $matrix"; fail=1 ;;
esac

# 5. Đăng xuất -> token cũ hết dùng được
curl -s -o /dev/null -X POST "$G/auth/logout" -H "Authorization: Bearer $TOKEN"
code=$(curl -s -o /tmp/smoke-body -w '%{http_code}' "$G/delivery/api/health" -H "Authorization: Bearer $TOKEN")
check "Token sau khi đăng xuất -> 401" 401 "$code"
echo "      $(cat /tmp/smoke-body)"

rm -f /tmp/smoke-body
[ "$fail" = 0 ] && echo "Tất cả PASS" || { echo "CÓ LỖI"; exit 1; }
