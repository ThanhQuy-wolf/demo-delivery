// Mọi request của frontend đi qua file này, để:
//   1. gắn header  Authorization: Bearer <token>  cho các API cần đăng nhập;
//   2. gặp 401 thì xoá token và đưa về trang login;
//   3. đọc lỗi theo RFC 9457 (application/problem+json) thành một Error dễ hiển thị;
//   4. ghi từng request vào khung "Luồng API" trên trang (method, URL, mã HTTP, thời gian).
//
// Browser chỉ nói chuyện với gateway (cùng origin http://localhost:8080). Nó không biết
// delivery-quote-service ở đâu, cũng không có key Goong nào.

import { clearToken, getToken, redirectToLogin } from './auth.js';

// Gateway map /delivery/api/...  ->  delivery-quote-service:8000/api/...
export const DELIVERY_API = '/delivery/api';

export class ApiError extends Error {
  constructor(status, problem) {
    super(describeProblem(status, problem));
    this.status = status;
    this.problem = problem;
  }
}

function describeProblem(status, problem) {
  if (!problem || typeof problem !== 'object') return `HTTP ${status}`;
  // 422 của FastAPI: detail là mảng lỗi validate
  if (Array.isArray(problem.detail)) {
    return problem.detail.map((err) => err.msg).join('; ') || `HTTP ${status}`;
  }
  return problem.detail || problem.title || `HTTP ${status}`;
}

// Session token cho Autocomplete. crypto.randomUUID chỉ có trong "secure context"
// (https hoặc localhost); mở demo qua IP LAN (http://192.168...) thì tự sinh UUID v4.
export function newSessionToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Gửi request tới gateway và trả về body JSON.
 * @param {string} url      đường dẫn qua gateway, vd '/delivery/api/quote'
 * @param {object} options  { method, body (object -> JSON), auth (mặc định true) }
 */
export async function request(url, { method = 'GET', body, auth = true } = {}) {
  const headers = { Accept: 'application/json, application/problem+json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const started = performance.now();
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    recordFlow({ method, url, status: null, ms: Math.round(performance.now() - started) });
    throw new ApiError(0, { title: 'Network error', detail: 'Không kết nối được gateway. Compose còn chạy không?' });
  }
  const ms = Math.round(performance.now() - started);
  recordFlow({ method, url, status: response.status, ms });

  const data = await readBody(response);

  // Gateway trả 401 = token thiếu / sai / hết hạn / đã đăng xuất. Ở lại trang cũng không gọi
  // được gì nữa, nên về login luôn (sau khi đăng nhập sẽ quay lại trang này).
  if (response.status === 401 && auth) {
    clearToken();
    redirectToLogin('session_expired');
  }
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

async function readBody(response) {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text.slice(0, 200) };
  }
}

// Gọi delivery-quote-service qua gateway. `params` bỏ qua các giá trị rỗng.
export const deliveryApi = {
  get(path, params = {}) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, value);
    }
    const qs = query.toString();
    return request(`${DELIVERY_API}${path}${qs ? `?${qs}` : ''}`);
  },
  post(path, body) {
    return request(`${DELIVERY_API}${path}`, { method: 'POST', body });
  },
};

// ------------------------------------------------------------------ khung "Luồng API"
// Trang nào có <ol id="flow-list"> thì request được ghi vào đó, request mới nhất ở dưới cùng.

let flowCount = 0;

function recordFlow({ method, url, status, ms }) {
  const list = document.getElementById('flow-list');
  if (!list) return;
  list.querySelector('.flow-empty')?.remove();
  flowCount += 1;

  const ok = status !== null && status < 400;
  const item = document.createElement('li');
  item.className = `flow-item ${ok ? 'is-ok' : 'is-error'}`;
  item.dataset.method = method;
  item.dataset.url = url;
  item.dataset.status = status ?? 'network-error';

  const index = document.createElement('span');
  index.className = 'flow-index';
  index.textContent = `#${flowCount}`;

  const methodEl = document.createElement('span');
  methodEl.className = 'flow-method';
  methodEl.textContent = method;

  const urlEl = document.createElement('code');
  urlEl.className = 'flow-url';
  urlEl.textContent = decodeURIComponentSafe(url);
  urlEl.title = url;

  const statusEl = document.createElement('span');
  statusEl.className = 'flow-status';
  statusEl.textContent = status ?? 'lỗi mạng';

  const timeEl = document.createElement('span');
  timeEl.className = 'flow-time';
  timeEl.textContent = `${ms} ms`;

  item.append(index, methodEl, urlEl, statusEl, timeEl);
  list.append(item);
  item.scrollIntoView({ block: 'nearest' });
}

// Hiện tiếng Việt dễ đọc thay cho %E1%BB%87...; URL thật vẫn nằm trong title (hover để xem)
function decodeURIComponentSafe(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

document.getElementById('flow-clear')?.addEventListener('click', () => {
  const list = document.getElementById('flow-list');
  list.replaceChildren();
  const empty = document.createElement('li');
  empty.className = 'flow-empty';
  empty.textContent = 'Chưa có request nào.';
  list.append(empty);
  flowCount = 0;
});
