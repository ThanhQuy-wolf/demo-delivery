// Quản lý phiên đăng nhập phía trình duyệt.
//
// Token lưu trong sessionStorage: đóng tab là mất, mỗi tab một phiên riêng. Token chỉ được
// gửi đi khi code chủ động gắn header Authorization (xem api.js), không tự đi theo mọi
// request như cookie.
//
// Lưu ý: kiểm tra ở đây chỉ để giao diện phản ứng nhanh (chưa đăng nhập thì về trang login).
// Người quyết định thật sự là gateway — nó kiểm JWT ở mọi request /delivery/api/...

const TOKEN_KEY = 'demo-delivery.token';

export const LOGIN_PAGE = '/login/login.html';
export const DASHBOARD_PAGE = '/dashboard/dashboard.html';

export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // trình duyệt chặn storage: coi như chưa đăng nhập
  }
}

export function saveToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* không có gì để xoá */
  }
}

// Đọc phần payload của JWT (base64url) để biết tên người dùng và hạn token.
// KHÔNG kiểm chữ ký — trình duyệt không có secret; việc đó là của gateway + auth-service.
export function readClaims(token = getToken()) {
  if (!token) return null;
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function isLoggedIn() {
  const claims = readClaims();
  return Boolean(claims && claims.exp * 1000 > Date.now());
}

// Chỉ nhận đường dẫn trong cùng site ("/map/map.html"), chặn open redirect kiểu
// ?next=https://trang-xau.com hoặc ?next=//trang-xau.com
export function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : DASHBOARD_PAGE;
}

export function redirectToLogin(reason) {
  const params = new URLSearchParams({ reason, next: location.pathname + location.search });
  location.replace(`${LOGIN_PAGE}?${params}`);
}

// Đăng xuất: báo auth-service thu hồi token (để token bị chép ra ngoài cũng hết dùng được),
// rồi xoá token ở trình duyệt. Không chờ được auth-service thì vẫn xoá token phía mình.
export async function logout() {
  const token = getToken();
  if (token) {
    try {
      await fetch('/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    } catch {
      /* mạng lỗi: vẫn đăng xuất phía trình duyệt */
    }
  }
  clearToken();
  location.replace(`${LOGIN_PAGE}?reason=logged_out`);
}

// Gọi ở dòng đầu của mọi trang cần đăng nhập:  await initProtectedPage();
// Chưa đăng nhập (hoặc token hết hạn) thì chuyển về login, kèm ?next= để đăng nhập xong quay
// lại đúng trang này. Đã đăng nhập: trả về tên người dùng, gắn nút đăng xuất và chỗ hiện tên.
export async function initProtectedPage() {
  if (!isLoggedIn()) {
    const hadToken = Boolean(getToken());
    clearToken();
    redirectToLogin(hadToken ? 'session_expired' : 'login_required');
    // Promise không bao giờ xong: phần còn lại của script trang (đang `await` ở đây) không
    // chạy, nên không có request nào gửi đi trong lúc trình duyệt chuyển trang.
    return new Promise(() => {});
  }
  const username = readClaims().sub;
  document.querySelectorAll('[data-username]').forEach((el) => {
    el.textContent = username;
  });
  document.querySelectorAll('[data-logout]').forEach((button) => {
    button.addEventListener('click', () => {
      button.disabled = true;
      logout();
    });
  });
  document.body.hidden = false;
  return username;
}
