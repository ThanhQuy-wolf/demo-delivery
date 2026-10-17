// Trang Autocomplete — luồng gọi API theo thứ tự:
//
//   Bước 0. Kiểm tra đăng nhập (chưa có token -> về trang login).
//   Bước 1. Tạo session token (UUID) cho phiên gõ.
//   Bước 2. Người dùng gõ. Đợi 300 ms không gõ thêm (debounce) rồi mới gọi
//           GET /delivery/api/places/autocomplete?q=<chuỗi>&session=<token>
//           -> [{ place_id, description }]
//   Bước 3. Người dùng chọn một gợi ý ->
//           GET /delivery/api/places/detail?place_id=<id>&session=<CÙNG token>
//           -> { lat, lng, formatted_address, place_id }
//   Bước 4. Hiện toạ độ. Phiên đã chốt, tạo session token mới cho lần gõ sau.
//
// Vì sao cần session token: Goong gộp mọi lần gõ + lần lấy chi tiết có cùng token thành MỘT
// phiên tính tiền. Không gửi token (hoặc đổi token giữa chừng) thì mỗi phím gõ bị tính một lần.

import { deliveryApi, newSessionToken } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';

// Bước 0
await initProtectedPage();

const DEBOUNCE_MS = 300;

const input = document.getElementById('address');
const list = document.getElementById('suggestions');
const sessionLabel = document.getElementById('session');
const errorBox = document.getElementById('error');
const resultCard = document.getElementById('result');

// Bước 1
let session = newSessionToken();
sessionLabel.textContent = session;

let debounceTimer = null;
let latestQuery = 0; // gõ nhanh thì response cũ có thể về sau response mới: chỉ nhận cái mới nhất
let suggestions = [];

// Bước 2: debounce — mỗi phím gõ huỷ hẹn giờ cũ, đặt hẹn giờ mới 300 ms
input.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  const q = input.value.trim();
  if (q.length < 2) {
    hideSuggestions();
    return;
  }
  debounceTimer = setTimeout(() => fetchSuggestions(q), DEBOUNCE_MS);
});

async function fetchSuggestions(q) {
  const queryId = ++latestQuery;
  errorBox.hidden = true;
  try {
    const items = await deliveryApi.get('/places/autocomplete', { q, session });
    if (queryId !== latestQuery) return; // đã có lần gõ mới hơn, bỏ qua kết quả này
    renderSuggestions(items);
  } catch (error) {
    if (queryId === latestQuery) showError(error.message);
  }
}

function renderSuggestions(items) {
  suggestions = items;
  list.replaceChildren();
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'suggestion-note';
    li.textContent = 'Không có gợi ý nào, thử gõ khác đi.';
    list.append(li);
  }
  items.forEach((item) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.textContent = item.description; // textContent, không innerHTML: dữ liệu từ API không chạy được script
    li.addEventListener('mousedown', (event) => {
      event.preventDefault(); // giữ focus ở ô nhập
      choose(item);
    });
    list.append(li);
  });
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

// Bước 3: đã có place_id thì hỏi Place Detail, KHÔNG geocode lại chuỗi mô tả
// (geocode là đoán lại từ đầu, có thể ra chỗ khác).
async function choose(item) {
  hideSuggestions();
  input.value = item.description;
  try {
    const place = await deliveryApi.get('/places/detail', { place_id: item.place_id, session });
    showResult(place);
  } catch (error) {
    showError(error.message);
  } finally {
    // Bước 4: phiên này đã kết thúc bằng Place Detail
    session = newSessionToken();
    sessionLabel.textContent = session;
  }
}

function showResult(place) {
  document.getElementById('lat').textContent = place.lat.toFixed(6);
  document.getElementById('lng').textContent = place.lng.toFixed(6);
  document.getElementById('formatted-address').textContent = place.formatted_address;
  document.getElementById('result-json').textContent = JSON.stringify(place, null, 2);
  resultCard.hidden = false;
}

// Bàn phím: Enter chọn gợi ý đầu tiên, Esc đóng danh sách
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !list.hidden && suggestions.length) {
    event.preventDefault();
    choose(suggestions[0]);
  } else if (event.key === 'Escape') {
    hideSuggestions();
  }
});
input.addEventListener('blur', () => setTimeout(hideSuggestions, 150));

function hideSuggestions() {
  list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}
