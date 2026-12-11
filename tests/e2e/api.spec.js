// Kiểm hợp đồng của gateway bằng HTTP thuần (không mở trình duyệt).
const { test, expect } = require('@playwright/test');

const QUOTE = {
  origin: { lat: 10.777, lng: 106.6953 },
  destination: { lat: 10.87, lng: 106.803 },
  vehicle: 'bike',
};

async function login(request, password = 'demo123') {
  return request.post('/auth/login', { data: { username: 'demo', password } });
}

test('không có token: /delivery/api/quote bị gateway chặn 401 problem+json', async ({ request }) => {
  const res = await request.post('/delivery/api/quote', { data: QUOTE });
  expect(res.status()).toBe(401);
  expect(res.headers()['content-type']).toContain('application/problem+json');
  expect(res.headers()['www-authenticate']).toContain('Bearer');
  const body = await res.json();
  expect(body).toMatchObject({ status: 401, title: 'Unauthorized', instance: '/delivery/api/quote' });
  expect(body.detail).toContain('Authorization');
});

test('login sai: 401 problem+json', async ({ request }) => {
  const res = await login(request, 'sai-mat-khau');
  expect(res.status()).toBe(401);
  expect(res.headers()['content-type']).toContain('application/problem+json');
  expect(await res.json()).toMatchObject({
    status: 401,
    title: 'Invalid credentials',
    detail: 'Sai tên đăng nhập hoặc mật khẩu.',
    instance: '/auth/login',
  });
});

test('login thiếu trường: 422 problem+json', async ({ request }) => {
  const res = await request.post('/auth/login', { data: { username: 'demo' } });
  expect(res.status()).toBe(422);
  expect(res.headers()['content-type']).toContain('application/problem+json');
  expect((await res.json()).errors.length).toBeGreaterThan(0);
});

test('login đúng: có JWT, gọi /quote qua gateway được', async ({ request }) => {
  const res = await login(request);
  expect(res.status()).toBe(200);
  const { access_token: token, expires_in: ttl, token_type: type } = await res.json();
  expect(type).toBe('Bearer');
  expect(ttl).toBe(3600);
  const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  expect(header.alg).toBe('HS256');

  const quote = await request.post('/delivery/api/quote', {
    data: QUOTE,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(quote.status()).toBe(200);
  const body = await quote.json();
  expect(body.vehicle).toBe('bike');
  expect(body.distance_km).toBeGreaterThan(5);
  expect(body.fee_vnd).toBeGreaterThan(15000);
});

test('token giả (ký bằng secret khác): 401', async ({ request }) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const forged = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'demo', exp: 9999999999 })}.c2lnbmF0dXJl`;
  const res = await request.get('/delivery/api/health', { headers: { Authorization: `Bearer ${forged}` } });
  expect(res.status()).toBe(401);
  expect((await res.json()).detail).toContain('không hợp lệ');
});

test('đăng xuất thu hồi token: dùng lại token cũ bị 401', async ({ request }) => {
  const { access_token: token } = await (await login(request)).json();
  const auth = { Authorization: `Bearer ${token}` };
  expect((await request.get('/delivery/api/health', { headers: auth })).status()).toBe(200);
  expect((await request.post('/auth/logout', { headers: auth })).status()).toBe(204);
  const res = await request.get('/delivery/api/health', { headers: auth });
  expect(res.status()).toBe(401);
  expect((await res.json()).detail).toContain('thu hồi');
});

test('gateway không mở trang demo gốc / docs của delivery-quote-service', async ({ request }) => {
  for (const path of ['/delivery/', '/delivery/docs', '/delivery/openapi.json', '/delivery/app.js']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test('chỉ cổng 8080 mở ra máy host: 8000 và 8001 không kết nối được', async ({ request }) => {
  for (const url of ['http://localhost:8000/api/health', 'http://localhost:8001/health']) {
    await expect(request.get(url, { timeout: 3000 }), url).rejects.toThrow();
  }
});

// ---------------------------------------------------------------- tính năng mới của v1.2.0

const PICKUP = { lat: 10.77253, lng: 106.69804 }; // chợ Bến Thành
const DROPS = [
  { lat: 10.795, lng: 106.7218 }, // Landmark 81
  { lat: 10.7323, lng: 106.6996 }, // ĐH Tôn Đức Thắng
  { lat: 10.7875, lng: 106.7053 }, // Thảo Cầm Viên
];

async function authHeaders(request) {
  const { access_token: token } = await (await login(request)).json();
  return { Authorization: `Bearer ${token}` };
}

test('GET /provider: nhà cung cấp và các xe hỗ trợ', async ({ request }) => {
  const res = await request.get('/delivery/api/provider', { headers: await authHeaders(request) });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(['goong', 'google']).toContain(body.provider);
  expect(body.vehicles).toContain('bike');
});

test('POST /quote/multi: thứ tự giao, giá mọi xe, gọi lại thì lấy hết từ cache (gom request)', async ({ request }) => {
  const headers = await authHeaders(request);
  const data = { pickup: PICKUP, drops: DROPS, optimize: true };

  const first = await request.post('/delivery/api/quote/multi', { data, headers });
  expect(first.status()).toBe(200);
  const quote = await first.json();
  expect([...quote.order].sort()).toEqual([0, 1, 2]);
  expect(quote.saved_km).toBeGreaterThanOrEqual(0);
  expect(quote.vehicles.map((v) => v.vehicle)).toEqual(['bike', 'car', 'taxi', 'truck']);
  const bike = quote.vehicles.find((v) => v.vehicle === 'bike');
  expect(bike.available).toBe(true);
  // Phí = mở cửa + theo km + phụ phí điểm giao thêm
  expect(bike.fee_vnd).toBe(bike.base_fee_vnd + bike.distance_fee_vnd + bike.stop_fee_vnd);
  expect(bike.stop_fee_vnd).toBeGreaterThan(0);
  // Lần đầu có thể đã có sẵn trong cache (test khác vừa chạy), nhưng mỗi request phải có ít nhất 1 ô
  expect(quote.matrix.elements).toBeGreaterThanOrEqual(quote.matrix.requests);
  expect(quote.matrix.requests + quote.matrix.cached).toBeGreaterThan(0);

  // Cùng các điểm: service không gọi Goong nữa, mọi cặp lấy từ cache
  const again = await (await request.post('/delivery/api/quote/multi', { data, headers })).json();
  expect(again.matrix).toMatchObject({ requests: 0, elements: 0 });
  expect(again.matrix.cached).toBeGreaterThan(0);
  expect(again.order).toEqual(quote.order);
  expect(again.vehicles).toEqual(quote.vehicles);
});

test('POST /quote/multi: quá 8 điểm giao bị 422', async ({ request }) => {
  const drops = Array.from({ length: 9 }, (_, i) => ({ lat: 10.75 + i * 0.005, lng: 106.68 }));
  const res = await request.post('/delivery/api/quote/multi', {
    data: { pickup: PICKUP, drops },
    headers: await authHeaders(request),
  });
  expect(res.status()).toBe(422);
});

test('POST /route với stops: một tuyến qua nhiều điểm', async ({ request }) => {
  const res = await request.post('/delivery/api/route', {
    data: { stops: [PICKUP, ...DROPS], vehicle: 'bike' },
    headers: await authHeaders(request),
  });
  expect(res.status()).toBe(200);
  const route = await res.json();
  expect(route.distance_km).toBeGreaterThan(5);
  expect(route.path.length).toBeGreaterThan(10);
});
