// Trang Distance Matrix — luồng gọi API:
//
//   Bước 0. Kiểm tra đăng nhập.
//   Bước 1. Chọn điểm A: autocomplete -> detail (trong common/place-picker.js) -> có toạ độ A.
//   Bước 2. Chọn điểm B: tương tự -> có toạ độ B.
//   Bước 3. Bấm "Báo giá":
//           POST /delivery/api/quote
//           body { origin: {lat, lng}, destination: {lat, lng}, vehicle: "bike" }
//           -> { distance_km, duration_min, fee_vnd, vehicle }
//
// /quote nhận TOẠ ĐỘ chứ không nhận chuỗi địa chỉ: đổi địa chỉ thành toạ độ là việc của
// bước 1–2. Phí ship do delivery-quote-service tính (phí cố định + theo km), frontend không
// tự tính để mọi client ra cùng một giá.

import { deliveryApi } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';
import { createPlacePicker } from '/common/place-picker.js';

// Bước 0
await initProtectedPage();

const form = document.getElementById('quote-form');
const button = document.getElementById('quote-button');
const hint = document.getElementById('quote-hint');
const errorBox = document.getElementById('error');
const resultCard = document.getElementById('result');

const chosen = { origin: null, destination: null };

// Bước 1 và 2
for (const role of ['origin', 'destination']) {
  createPlacePicker(document.getElementById(`picker-${role}`), {
    onSelect(place) {
      chosen[role] = place;
      updateButton();
    },
    onClear() {
      chosen[role] = null;
      updateButton();
    },
  });
}

function updateButton() {
  const ready = Boolean(chosen.origin && chosen.destination);
  button.disabled = !ready;
  hint.hidden = ready;
}

// Bước 3
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!chosen.origin || !chosen.destination) return;

  const body = {
    origin: { lat: chosen.origin.lat, lng: chosen.origin.lng },
    destination: { lat: chosen.destination.lat, lng: chosen.destination.lng },
    vehicle: form.vehicle.value,
  };

  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = 'Đang tính...';
  try {
    const quote = await deliveryApi.post('/quote', body);
    showQuote(body, quote);
  } catch (error) {
    resultCard.hidden = true;
    errorBox.textContent = `HTTP ${error.status || '—'}: ${error.message}`;
    errorBox.hidden = false;
  } finally {
    button.textContent = 'Báo giá';
    updateButton();
  }
});

// Đổi phương tiện thì báo giá lại luôn (nếu đã có kết quả)
form.vehicle.addEventListener('change', () => {
  if (!resultCard.hidden && !button.disabled) form.requestSubmit();
});

const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });

function showQuote(body, quote) {
  document.getElementById('distance').textContent = `${quote.distance_km.toLocaleString('vi-VN')} km`;
  document.getElementById('duration').textContent = formatMinutes(quote.duration_min);
  document.getElementById('fee').textContent = vnd.format(quote.fee_vnd);
  document.getElementById('exchange').textContent =
    `POST /delivery/api/quote\n${JSON.stringify(body, null, 2)}\n\n→ ${JSON.stringify(quote, null, 2)}`;
  resultCard.hidden = false;
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} phút`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} giờ ${m} phút` : `${h} giờ`;
}
