// Trang Geocoding — luồng gọi API:
//
//   Bước 0. Kiểm tra đăng nhập.
//   Chiều xuôi:  GET /delivery/api/geocode?address=<địa chỉ thô>
//                -> { lat, lng, formatted_address, place_id }
//   Chiều ngược: GET /delivery/api/geocode?latlng=<lat>,<lng>
//                -> { lat, lng, formatted_address, place_id }
//
// Không tìm thấy -> 404 application/problem+json; latlng sai dạng -> 400. Cả hai đều do
// delivery-quote-service trả, gateway chuyển nguyên về cho browser.
//
// Khi nào dùng geocode, khi nào dùng autocomplete: người dùng gõ tay thì autocomplete; dữ
// liệu địa chỉ có sẵn (import file, đơn hàng cũ) thì geocode.

import { deliveryApi } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';

// Bước 0
await initProtectedPage();

const forwardForm = document.getElementById('forward-form');
const reverseForm = document.getElementById('reverse-form');
let lastForward = null;

// Chiều xuôi: địa chỉ -> toạ độ
forwardForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = forwardForm.address.value.trim();
  if (!address) return;
  await run(forwardForm, 'forward', () => deliveryApi.get('/geocode', { address }), (place) => {
    lastForward = place;
  });
});

// Chiều ngược: toạ độ -> địa chỉ
reverseForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  // Cho phép gõ "10.77, 106.69" có dấu cách; service cần đúng dạng "lat,lng"
  const latlng = reverseForm.latlng.value.replace(/\s+/g, '');
  if (!latlng) return;
  await run(reverseForm, 'reverse', () => deliveryApi.get('/geocode', { latlng }));
});

// Lấy kết quả chiều xuôi làm đầu vào chiều ngược: thấy hai chiều khớp nhau
document.getElementById('use-coords').addEventListener('click', () => {
  if (!lastForward) return;
  reverseForm.latlng.value = `${lastForward.lat},${lastForward.lng}`;
  reverseForm.requestSubmit();
});

async function run(form, prefix, call, onSuccess) {
  const resultBox = document.getElementById(`${prefix}-result`);
  const errorBox = document.getElementById(`${prefix}-error`);
  const button = form.querySelector('button[type="submit"]');
  errorBox.hidden = true;
  button.disabled = true;
  try {
    const place = await call();
    fill(resultBox, place);
    resultBox.hidden = false;
    onSuccess?.(place);
  } catch (error) {
    resultBox.hidden = true;
    errorBox.textContent = `HTTP ${error.status || '—'}: ${error.message}`;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
  }
}

function fill(box, place) {
  box.querySelectorAll('[data-field]').forEach((el) => {
    const value = place[el.dataset.field];
    el.textContent = typeof value === 'number' ? value.toFixed(6) : value;
  });
}
