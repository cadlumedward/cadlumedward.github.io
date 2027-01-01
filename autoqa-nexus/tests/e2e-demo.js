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

(async () => {
  const server = await serve();
  const port = server.address().port;
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-gpu", "--autoplay-policy=no-user-gesture-required"]
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, ok: !!cond, detail: detail || "" });
    console.log(cond ? "ok" : "FAIL", name, detail || "");
  }

  await page.goto("http://127.0.0.1:" + port + "/index.html?test=1");
  await page.waitForSelector("#demoBanner:not(.hidden)");
  check("demo banner", await page.locator("#demoBanner").isVisible());
  check("no action buttons", (await page.locator("button").count()) === 0);
  check("status mic present", await page.locator("#mic").count() === 1);
  check("speech note", /online service/i.test(await page.locator("#speechNote").textContent()));

  await waitCaption(page, /work email/i, 15000);
  await typeLine(page, "reviewer@example.com");
  await waitCaption(page, /6-digit code|type 000000/i);
  await typeLine(page, "000000");
  await page.waitForSelector("#lanePick:not(.hidden)");
  check("dropdowns visible", await page.locator("#disputeType").isVisible());
  await page.selectOption("#disputeType", "business");
  await page.selectOption("#laneSelect", "Multicam");
  await page.selectOption("#p0Lane", "Children in Frame");
  await waitCaption(page, /describe the scene/i);
  await typeLine(page, "A child is visible in the frame. Do I need a timestamp?");
  await waitCaption(page, /AutoQA Correct|timestamp|sample rule/i);
  const store1 = await page.evaluate(() => window.AutoQADemo.store.questions);
  check("question logged", store1.length === 1 && store1[0].lane === "Multicam" && store1[0].p0_reason === "Children in Frame");
  check("audit pending", store1[0].audit_status === "Pending");

  await waitCaption(page, /follow-up|next scene/i);
  await page.waitForFunction(() => window.AutoQAApp.getState() === "FOLLOW_UP", null, { timeout: 10000 });
  const followState = await page.evaluate(() => window.AutoQAApp.getState());
  const followStatus = await page.locator("#status").textContent();
  check("follow-up listening state", followState === "FOLLOW_UP" && /listening/i.test(followStatus));

  await typeLine(page, "kailangan ba ng timestamp?");
  await waitCaption(page, /AutoQA Correct|timestamp|sample rule|closest/i);
  const store2 = await page.evaluate(() => window.AutoQADemo.store.questions);
  check("tagalog logged english", store2.length === 2 && /timestamp/i.test(store2[1].question_en) && store2[1].question_en !== "TRANSLATION_PENDING");
  check("original tagalog kept", /kailangan/i.test(store2[1].original_question));

  await waitCaption(page, /follow-up|next scene/i);
  await typeLine(page, "create a ticket");
  await waitCaption(page, /describe the/i);
  await typeLine(page, "The QA app freezes on reserve");
  await waitCaption(page, /should I save/i);
  await typeLine(page, "yes");
  await waitCaption(page, /Ticket saved.*AD-T-/i);
  const tickets = await page.evaluate(() => window.AutoQADemo.store.tickets);
  check("ticket created", tickets.length === 1 && tickets[0].ticket_id === "AD-T-000001");

  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto("http://127.0.0.1:" + port + "/index.html?test=1");
  await waitCaption(page, /work email/i);
  await typeLine(page, "owner@example.com");
  await waitCaption(page, /6-digit code|type 000000/i);
  await typeLine(page, "000000");
  await waitCaption(page, /Pick the project|Ready|describe the scene/i);
  await typeLine(page, "Nexus, new instruction: update AutoQA Mono notes");
  await waitCaption(page, /proposed AutoQA|Instruction ID/i);
  await typeLine(page, "Nexus, new instruction: update Budol catalog");
  await waitCaption(page, /AI Office|Routed/i);
  const instructions = await page.evaluate(() => window.AutoQADemo.store.instructions);
  check("router autoqa", instructions[0] && instructions[0].routed.project_id === "autoqa-dispute");
  check("router external", instructions[1] && instructions[1].routed.routing_status === "Routed externally");

  const wakePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await wakePage.goto("http://127.0.0.1:" + port + "/index.html");
  await wakePage.waitForSelector("#mic.wake-mic", { timeout: 8000 });
  check("wake mic visible", await wakePage.locator("#mic.wake-mic").isVisible());
  check("wake has no tap text", !(await wakePage.locator("text=Tap anywhere to wake").count()));
  await wakePage.close();

  const reduced = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await reduced.goto("http://127.0.0.1:" + port + "/index.html?test=1");
  await reduced.waitForTimeout(500);
  const particles = await reduced.evaluate(() => window.AutoQAOrb.getParticleCount());
  check("reduced motion fewer particles", particles <= 80);

  const failed = results.filter((r) => !r.ok);
  await browser.close();
  server.close();
  if (failed.length) {
    console.error(failed);
    process.exit(1);
  }
  console.log("all e2e checks passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
