// Trang Map — luồng gọi API:
//
//   Bước 0. Kiểm tra đăng nhập.
//   Bước 1–2. Bản đồ nền: GET /delivery/api/map/config (xem common/basemap.js).
//   Bước 3. Bấm bản đồ: lần 1 cắm A, lần 2 cắm B (lần 3 bắt đầu lại từ A).
//   Bước 4. Đủ A và B -> POST /delivery/api/route
//           body { origin: {lat, lng}, destination: {lat, lng}, vehicle }
//           -> { distance_km, duration_min, vehicle, path: [[lat, lng], ...] }
//           -> vẽ path thành đường kẻ. Lưu ý: MapLibre dùng thứ tự [lng, lat].
//
// /route chỉ để vẽ; muốn biết phí ship thì gọi /quote (trang Distance). Tuyến qua nhiều điểm
// (`stops`) có ở trang Giao nhiều điểm.

import { deliveryApi } from '/common/api.js';
import { initProtectedPage } from '/common/auth.js';
import { createBaseMap } from '/common/basemap.js';

// Bước 0
await initProtectedPage();

const statusEl = document.getElementById('status');
const vehicleEl = document.getElementById('vehicle');

const points = { A: null, B: null }; // { lng, lat }
const markers = { A: null, B: null };

// Bước 1–2
const { map, setRoute, fitTo } = createBaseMap({
  container: 'map',
  frame: document.querySelector('.map-frame'),
  loading: document.getElementById('map-loading'),
  error: document.getElementById('map-error'),
});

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
    const coords = route.path.map(([lat, lng]) => [lng, lat]);
    setRoute(coords);
    fitTo(coords.length ? coords : [[points.A.lng, points.A.lat], [points.B.lng, points.B.lat]]);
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
  setRoute([]);
  markers.B?.remove();
  markers.B = null;
  points.B = null;
  document.getElementById('route-result').hidden = true;
}
