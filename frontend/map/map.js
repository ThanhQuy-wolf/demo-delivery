// Trang Map — luồng gọi API:
//
//   Bước 0. Kiểm tra đăng nhập.
//   Bước 1. Tạo bản đồ MapLibre với nền xám tạm thời, để trang dùng được ngay.
//   Bước 2. GET /delivery/api/map/config -> { style } (style hoàn chỉnh) hoặc { style_url }
//           -> map.setStyle(...). Từ đây browser tự tải tile thẳng từ tiles.goong.io, kèm
//           Maptiles key. Key này được phép tới browser và được bảo vệ bằng khoá URL trong
//           dashboard Goong — chưa thêm http://localhost:8080/* thì Goong trả 403 (xem Bước 2b).
//   Bước 3. Bấm bản đồ: lần 1 cắm A, lần 2 cắm B (lần 3 bắt đầu lại từ A).
//   Bước 4. Đủ A và B -> POST /delivery/api/route
//           body { origin: {lat, lng}, destination: {lat, lng}, vehicle }
//           -> { distance_km, duration_min, vehicle, path: [[lat, lng], ...] }
//           -> vẽ path thành đường kẻ. Lưu ý: MapLibre dùng thứ tự [lng, lat].
//
// /route chỉ để vẽ; muốn biết phí ship thì gọi /quote (trang Distance).

import { deliveryApi } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';

// Bước 0
await initProtectedPage();

const HCMC = [106.7009, 10.7769]; // [lng, lat]
const ROUTE_SOURCE = 'route';
const BASEMAP_TIMEOUT_MS = 20000;

// Nền xám không cần mạng: dùng khi chưa có (hoặc không có được) bản đồ Goong
const PLACEHOLDER_STYLE = {
  version: 8,
  name: 'placeholder',
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e4e8ec' } }],
};

const statusEl = document.getElementById('status');
const errorEl = document.getElementById('map-error');
const loadingEl = document.getElementById('map-loading');
// Trạng thái bản đồ nền (loading | ready | failed) ghi lên khung, để test E2E và DevTools đọc được
const frameEl = document.querySelector('.map-frame');
frameEl.dataset.basemap = 'loading';
const vehicleEl = document.getElementById('vehicle');
const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();

const points = { A: null, B: null }; // { lng, lat }
const markers = { A: null, B: null };
let routeCoords = []; // [[lng, lat], ...]
let waitingForBasemap = true;
let basemapFailed = false;

// Bước 1
const map = new maplibregl.Map({
  container: 'map',
  style: PLACEHOLDER_STYLE,
  center: HCMC,
  zoom: 12,
  attributionControl: { compact: true, customAttribution: '© Goong' },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

// Đổi style là mất mọi layer tự thêm, nên mỗi lần style nạp xong phải gắn lại layer tuyến đường
map.on('style.load', () => {
  if (map.getStyle().name !== 'placeholder') {
    waitingForBasemap = false;
    loadingEl.hidden = true;
    frameEl.dataset.basemap = 'ready';
  }
  if (map.getSource(ROUTE_SOURCE)) return;
  map.addSource(ROUTE_SOURCE, { type: 'geojson', data: lineData(routeCoords) });
  map.addLayer({
    id: 'route-casing',
    type: 'line',
    source: ROUTE_SOURCE,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 9 },
  });
  map.addLayer({
    id: 'route-line',
    type: 'line',
    source: ROUTE_SOURCE,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': accent || '#0f766e', 'line-width': 5 },
  });
});

// Bước 2
loadingEl.hidden = false;
deliveryApi
  .get('/map/config')
  .then((config) => map.setStyle(config.style || config.style_url, { diff: false }))
  .catch((error) => showBasemapError(`Không lấy được cấu hình bản đồ (HTTP ${error.status || '—'}): ${error.message}`));

// Bước 2b: Goong từ chối style/tile. Không để trang trắng: báo rõ cách sửa và quay về nền xám
// (vẫn cắm điểm và vẽ tuyến được).
map.on('error', (event) => {
  if (!waitingForBasemap || basemapFailed) return; // lỗi lẻ của một tile sau khi bản đồ đã lên
  const status = event.error && event.error.status;
  if (status === 401 || status === 403) {
    showBasemapError(
      `Goong từ chối Maptiles key cho trang ${location.origin} (HTTP ${status}). `
        + `Vào account.goong.io → Maptiles key → phần giới hạn URL, thêm ${location.origin}/* `
        + 'rồi tải lại trang (có thể mất vài phút mới có hiệu lực). '
        + 'Trong lúc đó vẫn bấm lên nền xám để cắm A/B và vẽ tuyến được.',
    );
  } else if (status) {
    showBasemapError(`Máy chủ bản đồ Goong trả về HTTP ${status}. Thử tải lại trang.`);
  }
});

setTimeout(() => {
  if (waitingForBasemap && !basemapFailed) {
    showBasemapError('Bản đồ nền tải quá lâu. Kiểm tra mạng rồi tải lại trang; cắm A/B vẫn dùng được.');
  }
}, BASEMAP_TIMEOUT_MS);

function showBasemapError(message) {
  basemapFailed = true;
  frameEl.dataset.basemap = 'failed';
  waitingForBasemap = false;
  loadingEl.hidden = true;
  errorEl.textContent = message;
  errorEl.hidden = false;
  // Style Goong hỏng thì map không còn style nào dùng được: nạp lại nền xám
  map.setStyle(PLACEHOLDER_STYLE, { diff: false });
}

// Bước 3
map.on('click', (event) => {
  const { lng, lat } = event.lngLat;
  if (!points.A || points.B) {
    clearRoute();
    setPoint('A', { lng, lat });
    statusEl.textContent = 'Bấm lên bản đồ để đặt điểm B.';
  } else {
    setPoint('B', { lng, lat });
    drawRoute();
  }
});

function setPoint(role, point) {
  points[role] = point;
  markers[role]?.remove();
  const element = document.createElement('div');
  element.className = `map-pin is-${role.toLowerCase()}`;
  element.textContent = role;
  markers[role] = new maplibregl.Marker({ element }).setLngLat([point.lng, point.lat]).addTo(map);
  document.getElementById(`point-${role.toLowerCase()}`).textContent = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
}

// Bước 4
async function drawRoute() {
  if (!points.A || !points.B) return;
  statusEl.textContent = 'Đang tìm đường...';
  try {
    const route = await deliveryApi.post('/route', {
      origin: { lat: points.A.lat, lng: points.A.lng },
      destination: { lat: points.B.lat, lng: points.B.lng },
      vehicle: vehicleEl.value,
    });
    // API trả [lat, lng]; GeoJSON/MapLibre cần [lng, lat]
    routeCoords = route.path.map(([lat, lng]) => [lng, lat]);
    map.getSource(ROUTE_SOURCE)?.setData(lineData(routeCoords));
    fitToRoute();
    document.getElementById('route-distance').textContent = `${route.distance_km.toLocaleString('vi-VN')} km`;
    document.getElementById('route-duration').textContent = `${route.duration_min} phút`;
    document.getElementById('route-result').hidden = false;
    statusEl.textContent = 'Đã vẽ tuyến. Bấm lên bản đồ để chọn lại điểm A.';
  } catch (error) {
    statusEl.textContent = `Không tìm được đường (HTTP ${error.status || '—'}): ${error.message}`;
  }
}

// Đổi phương tiện: vẽ lại tuyến cho phương tiện mới
vehicleEl.addEventListener('change', drawRoute);

document.getElementById('reset').addEventListener('click', () => {
  clearRoute();
  for (const role of ['A', 'B']) {
    markers[role]?.remove();
    markers[role] = null;
    points[role] = null;
  }
  statusEl.textContent = 'Bấm lên bản đồ để đặt điểm A.';
});

function clearRoute() {
  routeCoords = [];
  map.getSource(ROUTE_SOURCE)?.setData(lineData(routeCoords));
  markers.B?.remove();
  markers.B = null;
  points.B = null;
  document.getElementById('route-result').hidden = true;
}

function fitToRoute() {
  const coords = routeCoords.length ? routeCoords : [[points.A.lng, points.A.lat], [points.B.lng, points.B.lat]];
  const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
  map.fitBounds(bounds, { padding: 60, maxZoom: 16, duration: 600 });
}

function lineData(coords) {
  if (coords.length < 2) return { type: 'FeatureCollection', features: [] };
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
}
