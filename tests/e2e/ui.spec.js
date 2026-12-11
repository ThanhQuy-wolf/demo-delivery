// Kiểm luồng người dùng thật trên Chrome: đăng nhập, 5 trang tính năng với Goong thật,
// khung "Luồng API", đăng xuất.
const { test, expect } = require('@playwright/test');

const FEATURES = ['autocomplete', 'geocoding', 'distance', 'map', 'multi'];

async function login(page, next) {
  await page.goto(next ? `/login/login.html?next=${encodeURIComponent(next)}` : '/login/login.html');
  await page.fill('#username', 'demo');
  await page.fill('#password', 'demo123');
  await page.click('#submit');
  await page.waitForURL(`**${next || '/dashboard/dashboard.html'}`);
}

// Các dòng trong khung "Luồng API": [{ method, url, status }]
async function flow(page) {
  return page.$$eval('#flow-list .flow-item', (items) =>
    items.map((li) => ({ method: li.dataset.method, url: li.dataset.url, status: li.dataset.status })),
  );
}

function expectFlow(entries, method, urlPart, status = '200') {
  const hit = entries.find((e) => e.method === method && e.url.includes(urlPart));
  expect(hit, `${method} ${urlPart} trong khung Luồng API: ${JSON.stringify(entries)}`).toBeTruthy();
  expect(hit.status).toBe(status);
  return hit;
}

// Lỗi JS trên trang = test hỏng (bản đồ bị Goong từ chối KHÔNG phải lỗi JS: trang tự xử lý)
test.beforeEach(async ({ page }, testInfo) => {
  testInfo.pageErrors = [];
  page.on('pageerror', (error) => testInfo.pageErrors.push(error.message));
});
test.afterEach(async ({}, testInfo) => {
  expect(testInfo.pageErrors, 'lỗi JavaScript trên trang').toEqual([]);
});

test('chưa đăng nhập: vào trang tính năng bị đưa về login (kèm next)', async ({ page }) => {
  for (const name of [...FEATURES, 'dashboard']) {
    await page.goto(`/${name}/${name}.html`);
    await page.waitForURL('**/login/login.html?**');
    const url = new URL(page.url());
    expect(url.searchParams.get('reason')).toBe('login_required');
    expect(url.searchParams.get('next')).toBe(`/${name}/${name}.html`);
    await expect(page.locator('#notice')).toHaveText('Bạn cần đăng nhập để mở trang này.');
  }
  // Đăng nhập xong quay lại đúng trang đã định mở
  await page.fill('#username', 'demo');
  await page.fill('#password', 'demo123');
  await page.click('#submit');
  await page.waitForURL('**/dashboard/dashboard.html');
});

test('login sai: báo lỗi rõ ràng, khung Luồng API ghi 401', async ({ page }) => {
  await page.goto('/login/login.html');
  await page.fill('#username', 'demo');
  await page.fill('#password', 'sai-mat-khau');
  await page.click('#submit');
  await expect(page.locator('#error')).toContainText('Sai tên đăng nhập hoặc mật khẩu.');
  expectFlow(await flow(page), 'POST', '/auth/login', '401');
  expect(page.url()).toContain('/login/login.html');
});

test('login → dashboard có 5 thẻ, mỗi thẻ mở đúng trang', async ({ page }) => {
  await login(page);
  await expect(page.locator('[data-username]').first()).toHaveText('demo');
  const cards = page.locator('.feature');
  await expect(cards).toHaveCount(5);
  await expect(cards).toHaveText([/Autocomplete/, /Geocoding/, /Distance Matrix/, /Map/, /Giao nhiều điểm/]);
  for (const name of FEATURES) {
    await page.click(`[data-feature="${name}"]`);
    await page.waitForURL(`**/${name}/${name}.html`);
    await page.click('text=← Dashboard');
    await page.waitForURL('**/dashboard/dashboard.html');
  }
});

test('Autocomplete: debounce, session token, detail ra toạ độ', async ({ page }) => {
  await login(page, '/autocomplete/autocomplete.html');
  const session = await page.locator('#session').textContent();
  expect(session).toMatch(/^[0-9a-f-]{36}$/);

  // Gõ từng phím, cách nhau 60 ms (< 300 ms debounce): chỉ được gọi API sau khi ngừng gõ
  await page.locator('#address').pressSequentially('cho ben thanh', { delay: 60 });
  const options = page.locator('#suggestions li[role="option"]');
  await expect(options.first()).toBeVisible();
  const typedCalls = (await flow(page)).filter((e) => e.url.includes('/places/autocomplete'));
  expect(typedCalls.length, 'debounce: 13 phím gõ chỉ sinh rất ít request').toBeLessThanOrEqual(2);

  await options.first().click();
  await expect(page.locator('#result')).toBeVisible();
  const lat = Number(await page.locator('#lat').textContent());
  const lng = Number(await page.locator('#lng').textContent());
  expect(lat).toBeGreaterThan(8);
  expect(lat).toBeLessThan(24);
  expect(lng).toBeGreaterThan(102);
  expect(lng).toBeLessThan(110);

  const entries = await flow(page);
  const auto = expectFlow(entries, 'GET', '/delivery/api/places/autocomplete?');
  const detail = expectFlow(entries, 'GET', '/delivery/api/places/detail?');
  // Detail gửi lại ĐÚNG session token của phiên gõ
  const sessionOf = (url) => new URL(url, 'http://x').searchParams.get('session');
  expect(sessionOf(auto.url)).toBe(session);
  expect(sessionOf(detail.url)).toBe(session);
  // Phiên đã chốt: token mới cho lần gõ sau
  await expect(page.locator('#session')).not.toHaveText(session);
  // Mỗi dòng có thời gian
  await expect(page.locator('#flow-list .flow-time').first()).toHaveText(/^\d+ ms$/);
});

test('Geocoding: địa chỉ → toạ độ và toạ độ → địa chỉ', async ({ page }) => {
  await login(page, '/geocoding/geocoding.html');
  await page.click('#forward-form button[type="submit"]');
  await expect(page.locator('#forward-result')).toBeVisible();
  await expect(page.locator('#forward-result [data-field="formatted_address"]')).not.toBeEmpty();

  await page.click('#use-coords');
  await expect(page.locator('#reverse-result')).toBeVisible();
  await expect(page.locator('#reverse-result [data-field="formatted_address"]')).not.toBeEmpty();

  const entries = await flow(page);
  expectFlow(entries, 'GET', '/delivery/api/geocode?address=');
  expectFlow(entries, 'GET', '/delivery/api/geocode?latlng=');

  // Toạ độ sai dạng: service trả 400 problem+json, trang hiện thông báo
  await page.fill('#latlng', 'abc');
  await page.click('#reverse-form button[type="submit"]');
  await expect(page.locator('#reverse-error')).toContainText('HTTP 400');
  expectFlow(await flow(page), 'GET', '/delivery/api/geocode?latlng=abc', '400');
});

test('Distance Matrix: hai địa chỉ + phương tiện → quãng đường, thời gian, phí', async ({ page }) => {
  await login(page, '/distance/distance.html');
  await expect(page.locator('#quote-button')).toBeDisabled();

  for (const [id, text] of [['origin', 'cho ben thanh'], ['destination', 'dai hoc ton duc thang']]) {
    const picker = page.locator(`#picker-${id}`);
    await picker.locator('input').pressSequentially(text, { delay: 30 });
    await picker.locator('li[role="option"]').first().click();
    await expect(picker.locator('.picked')).toHaveText(/^\d+\.\d+, \d+\.\d+$/);
  }
  await page.selectOption('#vehicle', 'car');
  await expect(page.locator('#quote-button')).toBeEnabled();
  await page.click('#quote-button');

  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#distance')).toHaveText(/km$/);
  await expect(page.locator('#duration')).toHaveText(/phút|giờ/);
  await expect(page.locator('#fee')).toHaveText(/₫/);

  const entries = await flow(page);
  expect(entries.filter((e) => e.url.includes('/places/detail')).length).toBe(2);
  expectFlow(entries, 'POST', '/delivery/api/quote');
});

test('Map: lấy /map/config, cắm A/B, vẽ tuyến từ /route', async ({ page }, testInfo) => {
  await login(page, '/map/map.html');
  await expect(page.locator('.map-frame')).toHaveAttribute('data-basemap', /ready|failed/, { timeout: 30_000 });
  expectFlow(await flow(page), 'GET', '/delivery/api/map/config');

  const basemap = await page.locator('.map-frame').getAttribute('data-basemap');
  if (basemap === 'failed') {
    // Maptiles key chưa cho phép localhost:8080: trang phải báo rõ cách sửa, không trắng trang
    await expect(page.locator('#map-error')).toContainText('localhost:8080/*');
  } else {
    await expect(page.locator('#map-error')).toBeHidden();
  }
  testInfo.annotations.push({ type: 'basemap', description: basemap });

  // Bấm hai điểm trên bản đồ (khung nhìn quanh trung tâm TP.HCM)
  const box = await page.locator('#map canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.4);
  await expect(page.locator('.map-pin.is-a')).toBeVisible();
  await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.6);
  await expect(page.locator('.map-pin.is-b')).toBeVisible();

  await expect(page.locator('#route-result')).toBeVisible();
  await expect(page.locator('#route-distance')).toHaveText(/km$/);
  expectFlow(await flow(page), 'POST', '/delivery/api/route');
  await page.screenshot({ path: testInfo.outputPath('map.png') });
});

test('Giao nhiều điểm: 5 điểm mẫu → thứ tự giao, giá mọi xe, tuyến, gom request và cache', async ({ page }, testInfo) => {
  await login(page, '/multi/multi.html');
  await expect(page.locator('#provider')).toContainText('Nhà cung cấp');
  await expect(page.locator('#quote-button')).toBeDisabled();

  await page.click('#sample');
  await expect(page.locator('.map-pin.is-a')).toHaveCount(1);
  await expect(page.locator('.map-pin.is-drop')).toHaveCount(5);
  await expect(page.locator('#quote-button')).toBeEnabled();
  await page.click('#quote-button');

  // Thứ tự giao là một hoán vị của 1..5, bắt đầu từ A
  await expect(page.locator('#result')).toBeVisible();
  const path = await page.locator('.order-path').textContent();
  const numbers = path.split(' → ');
  expect(numbers[0]).toBe('A');
  expect(numbers.slice(1).sort()).toEqual(['1', '2', '3', '4', '5']);

  // Một dòng cho mỗi xe, xe máy có giá
  await expect(page.locator('#vehicle-rows tr')).toHaveCount(4);
  await expect(page.locator('#vehicle-rows tr[data-vehicle="bike"] .vehicle-total')).toHaveText(/₫/);
  await expect(page.locator('#route-note')).toContainText('Tuyến trên bản đồ', { timeout: 30_000 });

  // Khung gom request: lần 1 có số liệu; "Gọi lại cùng điểm" thì 0 request, toàn bộ từ cache
  await expect(page.locator('#batching')).toBeVisible();
  await expect(page.locator('#history-rows tr')).toHaveCount(1);
  await page.click('#requote');
  await expect(page.locator('#history-rows tr')).toHaveCount(2);
  await expect(page.locator('#history-rows tr').nth(1)).toHaveClass(/is-cached/);
  await expect(page.locator('#stat-requests')).toHaveText('0');
  await expect(page.locator('#cache-note')).toBeVisible();

  // Đổi xe: giá đã có sẵn, chỉ vẽ lại tuyến. Chờ tuyến của lần gọi lại vẽ xong trước khi đếm.
  await expect(page.locator('#route-note')).toContainText('Tuyến trên bản đồ: Xe máy', { timeout: 30_000 });
  const routesBefore = (await flow(page)).filter((e) => e.url.endsWith('/delivery/api/route')).length;
  await page.check('#vehicle-rows tr[data-vehicle="car"] input[type="radio"]');
  await expect(page.locator('#route-note')).toContainText('Tuyến trên bản đồ: Ô tô', { timeout: 30_000 });
  const entries = await flow(page);
  expect(entries.filter((e) => e.url.endsWith('/delivery/api/route')).length).toBe(routesBefore + 1);
  expectFlow(entries, 'GET', '/delivery/api/provider');
  expectFlow(entries, 'POST', '/delivery/api/quote/multi');
  expectFlow(entries, 'POST', '/delivery/api/route');
  // Điểm mẫu có sẵn toạ độ: không tốn lượt Autocomplete
  expect(entries.some((e) => e.url.includes('/places/'))).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('multi.png'), fullPage: true });
});

test('Đăng xuất: về login, token bị xoá và bị thu hồi, không gọi API được nữa', async ({ page }) => {
  await login(page, '/distance/distance.html');
  const token = await page.evaluate(() => sessionStorage.getItem('demo-delivery.token'));
  expect(token).toBeTruthy();

  await page.click('[data-logout]');
  await page.waitForURL('**/login/login.html?reason=logged_out');
  await expect(page.locator('#notice')).toHaveText('Bạn đã đăng xuất.');
  expect(await page.evaluate(() => sessionStorage.getItem('demo-delivery.token'))).toBeNull();

  // Vào lại trang tính năng: bị đưa về login
  await page.goto('/distance/distance.html');
  await page.waitForURL('**/login/login.html?**');

  // Gọi API từ trình duyệt (không còn token) và bằng token cũ đã chép ra: đều 401
  const noToken = await page.evaluate(async () => (await fetch('/delivery/api/health')).status);
  expect(noToken).toBe(401);
  const oldToken = await page.evaluate(
    async (t) => (await fetch('/delivery/api/health', { headers: { Authorization: `Bearer ${t}` } })).status,
    token,
  );
  expect(oldToken).toBe(401);
});

test('Giao diện không tràn ngang ở 1366px và 390px (điện thoại)', async ({ page }, testInfo) => {
  await login(page);
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const name of ['dashboard', ...FEATURES]) {
      await page.goto(`/${name}/${name}.html`);
      await expect(page.locator('body')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${name} @ ${viewport.width}px tràn ngang`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`${name}-${viewport.width}.png`), fullPage: true });
    }
  }
});
