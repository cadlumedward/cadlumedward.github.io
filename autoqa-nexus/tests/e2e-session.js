const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const QUESTION = "question, the hand is not visible on the secondary camera, should I consider it as bad angle?";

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
      let body = fs.readFileSync(file);
      if (path.basename(file) === "config.js") body = String(body).replace(/backendUrl:\s*"[^"]*"/, 'backendUrl: ""');
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function typeLine(page, text) {
  await page.waitForSelector("#typeField:not(.hidden)", { timeout: 15000 });
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const st = await page.evaluate(() => document.getElementById("status").textContent || "");
    if (/listening|paused/i.test(st)) break;
    await page.waitForTimeout(50);
  }
  await page.fill("#typeField", text);
  await page.press("#typeField", "Enter");
}

async function waitCaption(page, re, timeout) {
  const end = Date.now() + (timeout || 15000);
  let last = "";
  while (Date.now() < end) {
    last = await page.evaluate(() => document.getElementById("captions").textContent || "");
    if (re.test(last)) return last;
    await page.waitForTimeout(100);
  }
  throw new Error("Caption timeout for " + re + " last=" + last);
}

async function login(page) {
  await waitCaption(page, /work email|session expired/i, 15000);
  await typeLine(page, "reviewer@example.com");
  await waitCaption(page, /6-digit code|type 000000/i);
  await typeLine(page, "000000");
  await page.waitForSelector("#lanePick:not(.hidden)");
}

(async () => {
  const server = await serve();
  const port = server.address().port;
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-gpu"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, ok: !!cond, detail: detail || "" });
    console.log(cond ? "ok" : "FAIL", name, detail || "");
  }

  await page.goto("http://127.0.0.1:" + port + "/index.html?test=1");
  await login(page);
  await page.selectOption("#disputeType", "business");
  await page.selectOption("#laneSelect", "Multicam");
  await page.selectOption("#p0Lane", "Bad Angle");
  await waitCaption(page, /describe the scene/i);

  await page.reload();
  await waitCaption(page, /welcome back|describe the scene/i, 15000);
  await page.waitForFunction(() => {
    const s = window.AutoQAApp.getSession();
    return s.dispute_type === "business" && s.lane === "Multicam" && s.p0_lane === "Bad Angle";
  });
  await typeLine(page, QUESTION);
  const answer = await waitCaption(page, /main camera only|Submitter Right|Side Camera Unusable/i, 15000);
  check("reload keeps demo session", !/verify again|session expired/i.test(answer), answer);
  check("secondary camera uses bad angle rule", /main camera only/i.test(answer) && /Side Camera Unusable/i.test(answer) && /Wrist Palm Not Visible/i.test(answer) && /Submitter Right/i.test(answer) && /main camera angle okay/i.test(answer), answer);
  const logged = await page.evaluate(() => window.AutoQADemo.store.questions.slice(-1)[0]);
  check("bad angle answer logged", logged && /Bad Angle/i.test(logged.p0_reason) && /dropdown table/i.test(logged.source_citations), logged && logged.source_citations);

  await page.evaluate(() => {
    localStorage.setItem("autoqa.nexus.token", "demo-stale");
    localStorage.setItem("autoqa.nexus.demo.sessions", "{}");
  });
  await page.reload();
  await waitCaption(page, /welcome back|describe the scene/i, 15000);
  await typeLine(page, QUESTION);
  const expired = await waitCaption(page, /session expired/i, 15000);
  check("stale token returns to login", /session expired, please sign in again/i.test(expired), expired);
  check("stale token cleared", await page.evaluate(() => !localStorage.getItem("autoqa.nexus.token")));
  await login(page);
  const end = Date.now() + 15000;
  let resent = null;
  while (Date.now() < end) {
    resent = await page.evaluate(() => {
      const rows = window.AutoQADemo.store.questions;
      return rows.length ? rows[rows.length - 1] : null;
    });
    if (resent && /secondary camera/i.test(resent.original_question) && /main camera only/i.test(resent.answer_en)) break;
    await page.waitForTimeout(100);
  }
  check("pending question resent after sign-in", !!(resent && /main camera only/i.test(resent.answer_en)), resent && resent.answer_en);

  const failed = results.filter((r) => !r.ok);
  await browser.close();
  server.close();
  if (failed.length) {
    console.error(failed);
    process.exit(1);
  }
  console.log("all session checks passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
