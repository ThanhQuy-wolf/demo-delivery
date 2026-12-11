// Bản đồ MapLibre dùng chung cho trang Map và trang Giao nhiều điểm:
//
//   1. Tạo bản đồ với nền xám tạm thời, để trang dùng được ngay.
//   2. GET /delivery/api/map/config -> { style } (style hoàn chỉnh) hoặc { style_url }
//      -> map.setStyle(...). Từ đây browser tự tải tile thẳng từ tiles.goong.io, kèm Maptiles
//      key. Key này được phép tới browser và được bảo vệ bằng khoá URL trong dashboard Goong —
//      chưa thêm http://localhost:8080/* thì Goong trả 403 (xem bước 2b).
//   2b. Goong từ chối style/tile: báo rõ cách sửa và quay về nền xám (vẫn cắm điểm, vẽ tuyến được).
//
// Trạng thái nền (loading | ready | failed) ghi lên data-basemap của khung, để test E2E và
// DevTools đọc được. Cần maplibre-gl.js nạp trước (biến toàn cục `maplibregl`).

import { deliveryApi } from './api.js';

export const HCMC = [106.7009, 10.7769]; // [lng, lat]
const ROUTE_SOURCE = 'route';
const BASEMAP_TIMEOUT_MS = 20000;

// Nền xám không cần mạng: dùng khi chưa có (hoặc không có được) bản đồ Goong
const PLACEHOLDER_STYLE = {
  version: 8,
  name: 'placeholder',
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e4e8ec' } }],
};

/**
 * @param {object} els  { container, frame, loading, error } — phần tử của khung bản đồ
 * @returns {{ map, setRoute(coords), fitTo(coords) }}  coords dạng [[lng, lat], ...]
 */
export function createBaseMap({ container, frame, loading, error }) {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  let routeCoords = [];
  let waiting = true;
  let failed = false;
  frame.dataset.basemap = 'loading';

  // Bước 1
  const map = new maplibregl.Map({
    container,
    style: PLACEHOLDER_STYLE,
    center: HCMC,
    zoom: 12,
    attributionControl: { compact: true, customAttribution: '© Goong' },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  // Đổi style là mất mọi layer tự thêm, nên mỗi lần style nạp xong phải gắn lại layer tuyến đường
  map.on('style.load', () => {
    if (map.getStyle().name !== 'placeholder') {
      waiting = false;
      loading.hidden = true;
      frame.dataset.basemap = 'ready';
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
  loading.hidden = false;
  deliveryApi
    .get('/map/config')
    .then((config) => map.setStyle(config.style || config.style_url, { diff: false }))
    .catch((err) => showError(`Không lấy được cấu hình bản đồ (HTTP ${err.status || '—'}): ${err.message}`));

  // Bước 2b
  map.on('error', (event) => {
    if (!waiting || failed) return; // lỗi lẻ của một tile sau khi bản đồ đã lên
    const status = event.error && event.error.status;
    if (status === 401 || status === 403) {
      showError(
        `Goong từ chối Maptiles key cho trang ${location.origin} (HTTP ${status}). `
          + `Vào account.goong.io → Maptiles key → phần giới hạn URL, thêm ${location.origin}/* `
          + 'rồi tải lại trang (có thể mất vài phút mới có hiệu lực). '
          + 'Trong lúc đó vẫn bấm lên nền xám để cắm điểm và vẽ tuyến được.',
      );
    } else if (status) {
      showError(`Máy chủ bản đồ Goong trả về HTTP ${status}. Thử tải lại trang.`);
    }
  });

  setTimeout(() => {
    if (waiting && !failed) {
      showError('Bản đồ nền tải quá lâu. Kiểm tra mạng rồi tải lại trang; cắm điểm vẫn dùng được.');
    }
  }, BASEMAP_TIMEOUT_MS);

  function showError(message) {
    failed = true;
    waiting = false;
    frame.dataset.basemap = 'failed';
    loading.hidden = true;
    error.textContent = message;
    error.hidden = false;
    // Style Goong hỏng thì map không còn style nào dùng được: nạp lại nền xám
    map.setStyle(PLACEHOLDER_STYLE, { diff: false });
  }

  return {
    map,
    setRoute(coords) {
      routeCoords = coords;
      map.getSource(ROUTE_SOURCE)?.setData(lineData(routeCoords));
    },
    fitTo(coords) {
      if (!coords.length) return;
      const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      map.fitBounds(bounds, { padding: 60, maxZoom: 16, duration: 600 });
    },
  };
}

function lineData(coords) {
  if (coords.length < 2) return { type: 'FeatureCollection', features: [] };
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
}
