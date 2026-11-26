const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const baseUrl = process.env.PERF_URL || 'http://127.0.0.1:4173/';
  const outputDir = path.resolve(process.env.PERF_OUTPUT || 'performance-results');
  const throttle = process.env.PERF_THROTTLE !== '0';
  const idleMs = Number(process.env.PERF_IDLE_MS ?? 15000);
  fs.mkdirSync(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PERF_BROWSER || chromium.executablePath(), args: ['--disable-gpu', '--disable-software-rasterizer'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-IQ', colorScheme: 'light' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle ? 4 : 1 });
  await cdp.send('Network.enable');
  if(throttle)await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 50 * 1024, uploadThroughput: 50 * 1024, connectionType: 'cellular3g' });
  let requests = 0;
  page.on('request', () => requests++);
  const started = Date.now();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('loader')?.style.display === 'none', null, { timeout: 30000 }).catch(() => {});
  const startupMs = Date.now() - started;
  await page.evaluate(() => document.fonts.ready);
  const navigation = await page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0];
    return entry ? { domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd), loadMs: Math.round(entry.loadEventEnd), transferSize: entry.transferSize } : {};
  });
  await page.screenshot({ path: path.join(outputDir, 'landing-light.png'), fullPage: true });
  await page.evaluate(() => window.ui?.toggleDarkMode());
  await page.screenshot({ path: path.join(outputDir, 'landing-dark.png'), fullPage: true });
  await page.evaluate(() => window.ui?.toggleDarkMode());

  const beforeIdle = requests;
  await page.waitForTimeout(idleMs);
  const idleRequests15s = requests - beforeIdle;
  const result = { startupMs, requestsAtStartup: beforeIdle, idleRequests15s, estimatedIdleRequestsPerMinute: idleMs ? Math.round(idleRequests15s * 60000 / idleMs) : 0, navigation };
  fs.writeFileSync(path.join(outputDir, 'metrics.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  await browser.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
