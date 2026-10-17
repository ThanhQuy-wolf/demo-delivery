// Trang đăng nhập.
//
// Luồng:
//   1. Người dùng nhập tài khoản -> POST /auth/login  (gateway -> auth-service:8001/login)
//   2. Đúng: nhận { access_token, expires_in } -> lưu token vào sessionStorage
//      -> chuyển về trang đã định mở (?next=) hoặc dashboard.
//   3. Sai: auth-service trả 401 application/problem+json -> hiện "detail" của lỗi.

import { request } from '/common/api.js';
import { isLoggedIn, safeNext, saveToken } from '/common/auth.js';

const params = new URLSearchParams(location.search);
const next = safeNext(params.get('next'));

// Đã đăng nhập rồi thì không cần ở trang này
if (isLoggedIn()) location.replace(next);

const form = document.getElementById('login-form');
const submit = document.getElementById('submit');
const errorBox = document.getElementById('error');
const notice = document.getElementById('notice');

// Vì sao người dùng bị đưa về đây (do auth.js / api.js gắn ?reason=)
const REASONS = {
  login_required: 'Bạn cần đăng nhập để mở trang này.',
  session_expired: 'Phiên đăng nhập đã hết hạn hoặc không còn hợp lệ. Hãy đăng nhập lại.',
  logged_out: 'Bạn đã đăng xuất.',
};
if (REASONS[params.get('reason')]) {
  notice.textContent = REASONS[params.get('reason')];
  notice.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;

  const username = form.username.value.trim();
  const password = form.password.value;
  if (!username || !password) {
    showError('Nhập cả tên đăng nhập và mật khẩu.');
    return;
  }

  submit.disabled = true;
  submit.textContent = 'Đang đăng nhập...';
  try {
    // Bước 1: gửi tài khoản. auth: false vì lúc này chưa có token để gắn.
    const result = await request('/auth/login', {
      method: 'POST',
      body: { username, password },
      auth: false,
    });
    // Bước 2: giữ token; từ giờ api.js tự gắn "Authorization: Bearer <token>"
    saveToken(result.access_token);
    location.replace(next);
  } catch (error) {
    // Bước 3: 401 = sai tài khoản; còn lại (502, lỗi mạng...) hiện nguyên thông báo
    showError(error.status === 401 ? `${error.message} Kiểm tra lại rồi thử lần nữa.` : error.message);
    form.password.select();
  } finally {
    submit.disabled = false;
    submit.textContent = 'Đăng nhập';
  }
});

function showError(message) {
  notice.hidden = true;
  errorBox.textContent = message;
  errorBox.hidden = false;
}
