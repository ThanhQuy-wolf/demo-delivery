// Trang Giao nhiều điểm (tính năng mới của delivery-quote-service v1.2.0) — luồng gọi API:
//
//   Bước 0. Kiểm tra đăng nhập; GET /delivery/api/provider để biết nhà cung cấp đang dùng.
//   Bước 1. Bản đồ nền: GET /delivery/api/map/config (xem common/basemap.js).
//   Bước 2. Chọn điểm lấy hàng A và 1–8 điểm giao: gõ địa chỉ (autocomplete -> detail), bấm
//           lên bản đồ, hoặc nút "Điền 5 điểm mẫu" (toạ độ có sẵn, không tốn lượt Autocomplete).
//   Bước 3. Bấm "Báo giá":
//           POST /delivery/api/quote/multi
//           body { pickup: {lat, lng}, drops: [{lat, lng}, ...], optimize: true }
//           -> { order: [2, 0, 1], saved_km, vehicles: [{ vehicle, available, fee_vnd, ... }],
//                matrix: { requests, elements, cached } }
//           `order` là thứ tự giao (chỉ số trong `drops`), giá của MỌI loại xe có trong một lần.
//   Bước 4. Vẽ tuyến theo thứ tự đó, cho xe đang chọn:
//           POST /delivery/api/route   body { stops: [A, drops theo order...], vehicle }
//           -> { distance_km, duration_min, path: [[lat, lng], ...] }
//
// "Gom request" diễn ra BÊN TRONG service (service ↔ Goong), không thấy trong khung Luồng API.
// Trang này hiện nó qua trường `matrix` của response: số request service đã gửi Goong, số ô ma
// trận Goong tính tiền, và số cặp điểm lấy từ cache (không tốn tiền).

import { deliveryApi } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';
import { createBaseMap } from '/common/basemap.js';
import { createPlacePicker } from '/common/place-picker.js';

// Bước 0
await initProtectedPage();

// Giới hạn của service (MAX_DROPS trong schemas.py); gửi nhiều hơn sẽ nhận 422
const MAX_DROPS = 8;
const VEHICLE_NAMES = { bike: 'Xe máy', car: 'Ô tô', taxi: 'Taxi', truck: 'Xe tải' };

// Nhập theo thứ tự lộn xộn có chủ ý, để thấy service sắp lại và tiết kiệm được bao nhiêu km
const SAMPLE = {
  pickup: { label: 'Chợ Bến Thành (mẫu)', lat: 10.77253, lng: 106.69804 },
  drops: [
    { label: 'Landmark 81 (mẫu)', lat: 10.79500, lng: 106.72180 },
    { label: 'ĐH Tôn Đức Thắng (mẫu)', lat: 10.73230, lng: 106.69960 },
    { label: 'Sân bay Tân Sơn Nhất (mẫu)', lat: 10.81850, lng: 106.65880 },
    { label: 'Thảo Cầm Viên (mẫu)', lat: 10.78750, lng: 106.70530 },
    { label: 'Công viên Đầm Sen (mẫu)', lat: 10.76690, lng: 106.63860 },
  ],
};

const form = document.getElementById('multi-form');
const dropsList = document.getElementById('drops');
const dropTemplate = document.getElementById('drop-template');
const addDropButton = document.getElementById('add-drop');
const quoteButton = document.getElementById('quote-button');
const hint = document.getElementById('quote-hint');
const optimizeBox = document.getElementById('optimize');
const errorBox = document.getElementById('error');
const resultCard = document.getElementById('result');
const routeNote = document.getElementById('route-note');
const batchingCard = document.getElementById('batching');
const requoteButton = document.getElementById('requote');

const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });

// Trạng thái: điểm lấy hàng + danh sách điểm giao theo thứ tự nhập.
// Mỗi điểm: { place: { lat, lng, label } | null, picker, marker, row }
const pickup = { place: null, marker: null };
const drops = [];
let lastQuote = null; // { body, quote, numbers } của lần báo giá còn khớp với các điểm trên trang
let selectedVehicle = 'bike';
let busy = false;
let quoteSeq = 0; // chỉ hiện kết quả của lần gọi mới nhất
let routeSeq = 0;
let dropIdCounter = 0; // id duy nhất cho <input> của từng ô điểm giao

// Bước 0b: nhà cung cấp và phương tiện họ hỗ trợ (endpoint mới của v1.2.0)
deliveryApi
  .get('/provider')
  .then((info) => {
    const badge = document.getElementById('provider');
    badge.textContent = `Nhà cung cấp: ${info.label} · xe hỗ trợ: ${info.vehicles.map((v) => VEHICLE_NAMES[v] || v).join(', ')}`;
    badge.hidden = false;
  })
  .catch(() => { /* chỉ để hiển thị, lỗi đã ghi ở khung Luồng API */ });

// Bước 1
const { map, setRoute, fitTo } = createBaseMap({
  container: 'map',
  frame: document.querySelector('.map-frame'),
  loading: document.getElementById('map-loading'),
  error: document.getElementById('map-error'),
});

// Bước 2: ô nhập địa chỉ
pickup.picker = createPlacePicker(document.getElementById('picker-pickup'), {
  onSelect: (place) => setPlace(pickup, fromDetail(place)),
  onClear: () => setPlace(pickup, null),
});
addDrop();

function addDrop() {
  if (drops.length >= MAX_DROPS) return null;
  const row = dropTemplate.content.firstElementChild.cloneNode(true);
  const stop = { place: null, marker: null, row };
  const input = row.querySelector('input');
  input.id = `drop-${++dropIdCounter}`;
  row.querySelector('label').htmlFor = input.id;
  stop.picker = createPlacePicker(row.querySelector('.picker'), {
    onSelect: (place) => setPlace(stop, fromDetail(place)),
    onClear: () => setPlace(stop, null),
  });
  row.querySelector('.stop-remove').addEventListener('click', () => removeDrop(stop));
  drops.push(stop);
  dropsList.append(row);
  renumber();
  return stop;
}

function removeDrop(stop) {
  stop.marker?.remove();
  stop.row.remove();
  drops.splice(drops.indexOf(stop), 1);
  if (!drops.length) addDrop();
  renumber();
  invalidate();
}

// Số trên ghim và trên ô = thứ tự nhập (1, 2, 3...). Bỏ một điểm thì đánh số lại.
function renumber() {
  drops.forEach((stop, index) => {
    const number = String(index + 1);
    stop.row.querySelector('.stop-badge').textContent = number;
    stop.row.querySelector('label').textContent = `Điểm giao ${number}`;
    stop.row.querySelector('.stop-remove').hidden = drops.length === 1;
    if (stop.marker) stop.marker.getElement().textContent = number;
  });
  addDropButton.disabled = drops.length >= MAX_DROPS;
  addDropButton.textContent = drops.length >= MAX_DROPS ? `Tối đa ${MAX_DROPS} điểm giao` : '+ Thêm điểm giao';
  updateButton();
}

addDropButton.addEventListener('click', () => addDrop()?.row.querySelector('input').focus());

function fromDetail(place) {
  return { lat: place.lat, lng: place.lng, label: place.formatted_address };
}

function setPlace(stop, place) {
  if (stop.place === place) return;
  stop.place = place;
  stop.marker?.remove();
  stop.marker = null;
  if (place) {
    const element = document.createElement('div');
    element.className = stop === pickup ? 'map-pin is-a' : 'map-pin is-drop';
    element.textContent = stop === pickup ? 'A' : String(drops.indexOf(stop) + 1);
    element.title = place.label;
    stop.marker = new maplibregl.Marker({ element }).setLngLat([place.lng, place.lat]).addTo(map);
  }
  invalidate();
}

// Bước 2: bấm bản đồ. Chưa có A thì đặt A, sau đó điền vào điểm giao trống đầu tiên (hoặc thêm mới).
map.on('click', (event) => {
  const { lat, lng } = event.lngLat;
  const stop = !pickup.place ? pickup : drops.find((d) => !d.place) || addDrop();
  if (!stop) {
    hint.textContent = `Đã đủ ${MAX_DROPS} điểm giao, service không nhận thêm. Bỏ bớt một điểm để thêm điểm mới.`;
    hint.hidden = false;
    return;
  }
  fillStop(stop, { lat, lng, label: 'Điểm chọn trên bản đồ' });
});

function fillStop(stop, place) {
  stop.picker.fill(place.label, place.lat, place.lng);
  setPlace(stop, place);
}

// Bước 2: dữ liệu mẫu
document.getElementById('sample').addEventListener('click', () => {
  resetStops();
  fillStop(pickup, SAMPLE.pickup);
  SAMPLE.drops.forEach((place, index) => fillStop(index ? addDrop() : drops[0], place));
  fitTo([SAMPLE.pickup, ...SAMPLE.drops].map((p) => [p.lng, p.lat]));
  quoteButton.focus();
});

document.getElementById('reset').addEventListener('click', resetStops);

function resetStops() {
  pickup.picker.clear();
  setPlace(pickup, null);
  for (const stop of [...drops]) {
    stop.marker?.remove();
    stop.row.remove();
  }
  drops.length = 0;
  addDrop();
  invalidate();
}

// Đổi "tự sắp thứ tự" thì kết quả cũ không còn đúng
optimizeBox.addEventListener('change', invalidate);

function filledDrops() {
  return drops.filter((stop) => stop.place);
}

function updateButton() {
  const filled = filledDrops().length;
  const ready = Boolean(pickup.place) && filled > 0;
  quoteButton.disabled = !ready || busy;
  requoteButton.disabled = !lastQuote || busy;

  if (!pickup.place && !filled) {
    hint.textContent = 'Chọn điểm lấy hàng và ít nhất một điểm giao: gõ địa chỉ, bấm lên bản đồ, hoặc dùng 5 điểm mẫu.';
  } else if (!pickup.place) {
    hint.textContent = 'Chọn thêm điểm lấy hàng A.';
  } else if (!filled) {
    hint.textContent = 'Chọn ít nhất một điểm giao.';
  } else if (filled < drops.length) {
    hint.textContent = 'Điểm giao chưa chọn địa chỉ sẽ bị bỏ qua.';
  } else {
    hint.textContent = '';
  }
  hint.hidden = !hint.textContent;
}

// Điểm dừng đổi: báo giá và tuyến cũ hết đúng. Lịch sử gom request vẫn giữ.
function invalidate() {
  quoteSeq++;
  routeSeq++;
  lastQuote = null;
  busy = false;
  quoteButton.textContent = 'Báo giá';
  resultCard.hidden = true;
  errorBox.hidden = true;
  setRoute([]);
  updateButton();
}

// Bước 3
form.addEventListener('submit', (event) => {
  event.preventDefault();
  quote();
});
requoteButton.addEventListener('click', quote);

async function quote() {
  const filled = filledDrops();
  if (!pickup.place || !filled.length) return;
  const body = {
    pickup: latLng(pickup.place),
    drops: filled.map((stop) => latLng(stop.place)),
    optimize: optimizeBox.checked,
  };
  // Số hiển thị của từng điểm đã gửi (bỏ qua ô trống thì số không liên tục)
  const numbers = filled.map((stop) => drops.indexOf(stop) + 1);

  const id = ++quoteSeq;
  routeSeq++;
  busy = true;
  lastQuote = null;
  errorBox.hidden = true;
  quoteButton.textContent = 'Đang tính...';
  updateButton();

  const started = performance.now();
  try {
    const result = await deliveryApi.post('/quote/multi', body);
    // Ghi lịch sử kể cả khi người dùng đã đổi điểm: lời gọi Goong đã xảy ra và đã tốn tiền
    showBatching(body, result, Math.round(performance.now() - started));
    if (id !== quoteSeq) return;
    lastQuote = { body, quote: result, numbers };
    const chosen = result.vehicles.find((v) => v.vehicle === selectedVehicle);
    if (!chosen || !chosen.available) selectedVehicle = result.vehicles.find((v) => v.available)?.vehicle || 'bike';
    renderQuote();
    drawRoute();
  } catch (error) {
    if (id !== quoteSeq) return;
    resultCard.hidden = true;
    errorBox.textContent = `HTTP ${error.status || '—'}: ${error.message}`;
    errorBox.hidden = false;
  } finally {
    if (id === quoteSeq) {
      busy = false;
      quoteButton.textContent = 'Báo giá';
      updateButton();
    }
  }
}

function renderQuote() {
  const { body, quote: result, numbers } = lastQuote;

  // Thứ tự giao: `order` chứa chỉ số trong `drops` đã gửi -> đổi ra số đang hiện trên ghim
  const order = document.getElementById('order');
  order.replaceChildren('Thứ tự giao: ');
  const path = document.createElement('strong');
  path.className = 'order-path';
  path.textContent = ['A', ...result.order.map((i) => numbers[i])].join(' → ');
  order.append(path);
  const note = document.createElement('span');
  note.className = 'order-note';
  if (!body.optimize) {
    note.textContent = 'Giữ đúng thứ tự đã nhập (optimize: false).';
  } else if (result.saved_km > 0) {
    note.classList.add('is-saved');
    note.textContent = `Ngắn hơn ${formatKm(result.saved_km)} so với thứ tự đã nhập (tính theo xe máy).`;
  } else if (numbers.length > 1) {
    note.textContent = 'Thứ tự đã nhập đã là ngắn nhất.';
  }
  if (note.textContent) order.append(note);

  // Bảng giá: mọi loại xe, mỗi xe một dòng
  const rows = result.vehicles.map((v) => {
    const tr = document.createElement('tr');
    tr.dataset.vehicle = v.vehicle;
    tr.classList.toggle('is-unavailable', !v.available);
    tr.classList.toggle('is-selected', v.vehicle === selectedVehicle);

    const nameCell = document.createElement('th');
    nameCell.scope = 'row';
    const label = document.createElement('label');
    label.className = 'vehicle-choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'route-vehicle';
    radio.value = v.vehicle;
    radio.checked = v.vehicle === selectedVehicle;
    radio.disabled = !v.available;
    radio.addEventListener('change', () => {
      selectedVehicle = v.vehicle;
      renderQuote();
      drawRoute();
    });
    label.append(radio, ` ${VEHICLE_NAMES[v.vehicle] || v.vehicle}`);
    nameCell.append(label);
    tr.append(nameCell);

    if (!v.available) {
      const reason = document.createElement('td');
      reason.colSpan = 6;
      reason.className = 'vehicle-reason';
      reason.textContent = `Không đi được: ${v.reason || 'không có báo giá'}`;
      tr.append(reason);
      return tr;
    }
    const cells = [
      formatKm(v.distance_km),
      formatMinutes(v.duration_min),
      vnd.format(v.base_fee_vnd),
      vnd.format(v.distance_fee_vnd),
      v.stop_fee_vnd ? vnd.format(v.stop_fee_vnd) : '—',
      vnd.format(v.fee_vnd),
    ];
    cells.forEach((text, index) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (index === cells.length - 1) td.className = 'vehicle-total';
      tr.append(td);
    });
    return tr;
  });
  document.getElementById('vehicle-rows').replaceChildren(...rows);

  document.getElementById('exchange').textContent =
    `POST /delivery/api/quote/multi\n${JSON.stringify(body, null, 2)}\n\n→ ${JSON.stringify(result, null, 2)}`;
  resultCard.hidden = false;
}

// Khung "Gom request": số liệu của lần mới nhất + một dòng lịch sử cho mỗi lần gọi
function showBatching(body, result, ms) {
  const { requests, elements, cached } = result.matrix;
  document.getElementById('stat-requests').textContent = requests;
  document.getElementById('stat-elements').textContent = elements;
  document.getElementById('stat-cached').textContent = cached;
  document.getElementById('cache-note').hidden = requests !== 0;

  const tr = document.createElement('tr');
  tr.classList.toggle('is-cached', requests === 0);
  const historyRows = document.getElementById('history-rows');
  const cells = [
    `#${historyRows.children.length + 1}`,
    body.drops.length,
    body.optimize ? 'Có' : 'Không',
    requests,
    elements,
    cached,
    `${ms} ms`,
  ];
  for (const text of cells) {
    const td = document.createElement('td');
    td.textContent = text;
    tr.append(td);
  }
  historyRows.append(tr);
  batchingCard.hidden = false;
}

// Bước 4
async function drawRoute() {
  if (!lastQuote) return;
  const { body, quote: result } = lastQuote;
  const vehicle = selectedVehicle;
  const id = ++routeSeq;
  const stops = [body.pickup, ...result.order.map((i) => body.drops[i])];
  routeNote.textContent = `Đang vẽ tuyến cho ${VEHICLE_NAMES[vehicle]}...`;
  try {
    const route = await deliveryApi.post('/route', { stops, vehicle });
    if (id !== routeSeq) return;
    // API trả [lat, lng]; GeoJSON/MapLibre cần [lng, lat]
    const coords = route.path.map(([lat, lng]) => [lng, lat]);
    setRoute(coords);
    fitTo(coords.length ? coords : stops.map((s) => [s.lng, s.lat]));
    routeNote.textContent = `Tuyến trên bản đồ: ${VEHICLE_NAMES[vehicle]}, ${formatKm(route.distance_km)}, `
      + `${formatMinutes(route.duration_min)}, qua ${stops.length} điểm dừng.`;
  } catch (error) {
    if (id !== routeSeq) return;
    setRoute([]);
    routeNote.textContent = `Không vẽ được đường đi (HTTP ${error.status || '—'}): ${error.message}. Giá ở trên vẫn đúng.`;
  }
}

function latLng(place) {
  return { lat: place.lat, lng: place.lng };
}

function formatKm(km) {
  return `${km.toLocaleString('vi-VN')} km`;
}

function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} phút`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} giờ ${m} phút` : `${h} giờ`;
}
