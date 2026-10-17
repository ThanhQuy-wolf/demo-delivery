// Chạy:  cd tests/e2e && npm install && npx playwright test
// Cần compose đang chạy (docker compose up --build) và Google Chrome đã cài trên máy.
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // Tuần tự: các test gọi Goong thật, chạy song song chỉ tốn quota mà không nhanh hơn bao nhiêu
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:8080',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1366, height: 768 },
    locale: 'vi-VN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
