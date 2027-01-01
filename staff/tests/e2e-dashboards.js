'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createMockBackend } = require('./mock-backend');
const assert = require('assert');

const ROOT = path.join(__dirname, '..', '..');

function serveStatic(port) {
  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath.endsWith('/')) urlPath += 'index.html';
    const file = path.join(ROOT, urlPath.replace(/^\//, ''));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); return res.end('missing');
    }
    const ext = path.extname(file);
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'text/plain' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

async function main() {
  let puppeteer;
  try { puppeteer = require('puppeteer-core'); } catch (e) {
    try { puppeteer = require('/tmp/dash-e2e/node_modules/puppeteer-core'); } catch (e2) {
      try { puppeteer = require('puppeteer'); } catch (e3) {
        console.log('e2e-dashboards: puppeteer not installed, skipping browser checks');
        return;
      }
    }
  }
  const edward = createMockBackend({ workspace: 'edward' });
  const rem = createMockBackend({ workspace: 'rem', unavailable: true });
  const edwardPort = await edward.listen(8791);
  const remPort = await rem.listen(8792);
  const staticServer = await serveStatic(8800);

  const chrome = process.env.CHROME_PATH || '/usr/local/bin/google-chrome';
  const browser = await puppeteer.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--disable-gpu'],
    headless: 'new'
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

  await page.goto('http://127.0.0.1:8800/staff/', { waitUntil: 'domcontentloaded' });
  await page.evaluate((edwardPort, remPort) => {
    WORKSPACES.edward.api = 'http://127.0.0.1:' + edwardPort + '/exec';
    WORKSPACES.rem.api = 'http://127.0.0.1:' + remPort + '/exec';
    API = WORKSPACES[WS_ID].api;
  }, edwardPort, remPort);

  const banner = await page.$eval('#returnBanner', (el) => el.textContent);
  assert.ok(/maintenance/i.test(banner), 'staff banner should mention maintenance');
  assert.ok(await page.$('#email'), 'login email field');
  assert.ok(await page.evaluate(() => document.body.innerText.includes('Forgot password?')));
  const preLoginHidden = await page.evaluate(() => {
    const q = document.querySelector('#staffNav [data-staff="queue"]');
    const c = document.querySelector('#staffNav [data-staff="capturer"]');
    return q && c && q.classList.contains('hidden') && c.classList.contains('hidden');
  });
  assert.ok(preLoginHidden, 'role lanes stay hidden before login');

  await page.click('button[data-ws="rem"]');
  await page.type('#email', 'tester@example.com');
  await page.type('#password', 'tester-pass');
  await page.click('#loginBtn');
  await new Promise((r) => setTimeout(r, 800));
  const remMsg = await page.$eval('#msg', (el) => el.textContent + ' ' + (document.getElementById('returnBanner') || {}).textContent);
  assert.ok(/REM backend unavailable/i.test(remMsg), 'REM 403 should show unavailable, got: ' + remMsg);

  await page.click('button[data-ws="edward"]');
  await page.evaluate(() => { document.getElementById('email').value = ''; document.getElementById('password').value = ''; });
  await page.type('#email', 'staffer@example.com');
  await page.type('#password', 'staff-pass');
  await page.click('#loginBtn');
  await new Promise((r) => setTimeout(r, 800));
  const blocked = await page.$eval('#msg', (el) => el.textContent);
  assert.ok(/maintenance/i.test(blocked), 'non-tester staff should be blocked, got: ' + blocked);

  await page.evaluate(() => { document.getElementById('email').value = ''; document.getElementById('password').value = ''; });
  await page.type('#email', 'tester@example.com');
  await page.type('#password', 'tester-pass');
  await page.click('#loginBtn');
  await new Promise((r) => setTimeout(r, 1200));
  const appHidden = await page.$eval('#app', (el) => el.classList.contains('hidden'));
  assert.strictEqual(appHidden, false, 'tester should enter the staff app during maintenance');
  const tabs = await page.$eval('#tabbar', (el) => el.textContent);
  assert.ok(/My Shift/.test(tabs) && /SOP/.test(tabs), 'shift and SOP stay visible');

  await page.goto('http://127.0.0.1:8800/owner/', { waitUntil: 'domcontentloaded' });
  const ownerTitle = await page.$eval('#ownerGateTitle', (el) => el.textContent);
  assert.ok(/Owner Login/.test(ownerTitle));

  const serious = errors.filter((e) => !/favicon|maintenanceStatus|Failed to load resource/i.test(e));
  if (serious.length) {
    console.log('console/page errors:', serious);
  }

  await browser.close();
  staticServer.close();
  await edward.close();
  await rem.close();
  console.log('e2e-dashboards: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
