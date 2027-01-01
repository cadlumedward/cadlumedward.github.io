const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || "/").split("?")[0]);
      if (p === "/") p = "/index.html";
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end("no"); return;
      }
      res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "text/plain" });
      res.end(fs.readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

(async () => {
  const server = await serve();
  const port = server.address().port;
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-gpu", "--autoplay-policy=no-user-gesture-required"]
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto("http://127.0.0.1:" + port + "/index.html?test=1");
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.AutoQAOrb.setState("listening"));

  const samples = [];
  const start = Date.now();
  while (Date.now() - start < 65000) {
    const snap = await page.evaluate(() => ({
      fps: window.AutoQAOrb.stats.fps,
      particles: window.AutoQAOrb.getParticleCount(),
      frames: window.AutoQAOrb.stats.frames,
      state: window.AutoQAOrb.stats.state
    }));
    const metrics = await client.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
    samples.push({ t: Date.now() - start, ...snap, metrics: metrics.metrics });
    if ((Date.now() - start) > 20000 && (Date.now() - start) < 22000) {
      await page.evaluate(() => window.AutoQAOrb.setState("talking"));
    }
    if ((Date.now() - start) > 40000 && (Date.now() - start) < 42000) {
      await page.evaluate(() => window.AutoQAOrb.setState("listening"));
    }
    await page.waitForTimeout(1000);
  }

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const framesBefore = await page.evaluate(() => window.AutoQAOrb.stats.frames);
  await page.waitForTimeout(1500);
  const framesAfter = await page.evaluate(() => window.AutoQAOrb.stats.frames);

  const fpsVals = samples.map((s) => s.fps).filter((n) => n > 0);
  const avgFps = fpsVals.reduce((a, b) => a + b, 0) / (fpsVals.length || 1);
  const minFps = Math.min(...fpsVals);
  const maxFps = Math.max(...fpsVals);
  const report = {
    duration_ms: Date.now() - start,
    cpu_throttle: 4,
    avg_fps: Number(avgFps.toFixed(2)),
    min_fps: minFps,
    max_fps: maxFps,
    particles_end: samples[samples.length - 1].particles,
    hidden_frames_delta: framesAfter - framesBefore,
    samples: samples.length
  };
  console.log(JSON.stringify(report, null, 2));
  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
  fs.writeFileSync("/opt/cursor/artifacts/orb_perf_4x.json", JSON.stringify(report, null, 2));
  await browser.close();
  server.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
