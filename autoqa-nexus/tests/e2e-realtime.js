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

(async () => {
  const server = await serve();
  const port = server.address().port;
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-gpu"] });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    function FakeWS() {
      this.readyState = 0;
      const self = this;
      setTimeout(function () { self.readyState = 1; if (self.onopen) self.onopen(); }, 10);
    }
    FakeWS.prototype.send = function (raw) {
      const msg = JSON.parse(raw);
      const self = this;
      if (msg.type === "response.create" && !self.looked) {
        self.looked = true;
        setTimeout(function () {
          self.onmessage({ data: JSON.stringify({ type: "response.function_call_arguments.done", name: "lookup_guidelines", call_id: "call-1", arguments: JSON.stringify({ query: "secondary camera hand not visible", dispute_type: "Business AutoQA Dispute", lane: "Multicam", p0_reason: "Bad Angle" }) }) });
        }, 10);
      } else if (msg.type === "conversation.item.create" && msg.item && msg.item.type === "function_call_output") {
        self.lookupOut = msg.item.output;
      } else if (msg.type === "response.create" && self.lookupOut) {
        const chunk = JSON.parse(self.lookupOut).chunks[0];
        const answer = "Bad Angle is Main Cam Bad Angle only. A hand not visible on the secondary camera is not Bad Angle by itself. Check Side Camera Unusable or Wrist Palm Not Visible. Submitter Right if the main camera angle is fine. Source: " + chunk.tab + ".";
        setTimeout(function () {
          self.onmessage({ data: JSON.stringify({ type: "response.output_audio_transcript.done", transcript: answer }) });
          self.onmessage({ data: JSON.stringify({ type: "response.done" }) });
        }, 10);
      }
    };
    FakeWS.prototype.close = function () { this.readyState = 3; };
    window.WebSocket = FakeWS;
    window.fetch = function (url) {
      if (String(url).indexOf("/realtime/token") >= 0) {
        return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ value: "test-token", expires_at: Date.now() / 1000 + 60 }); } });
      }
      return Promise.reject(new Error("blocked"));
    };
  });
  await page.goto("http://127.0.0.1:" + port + "/index.html?test=1&realtime=1");
  await page.waitForFunction(() => /work email/i.test(document.getElementById("captions").textContent || ""));
  await page.waitForFunction(() => /listening/i.test(document.getElementById("status").textContent || ""));
  await page.evaluate(() => AutoQAApp.handleText("reviewer@example.com"));
  await page.waitForFunction(() => /000000|6-digit/i.test(document.getElementById("captions").textContent || ""));
  await page.waitForFunction(() => /listening/i.test(document.getElementById("status").textContent || ""));
  await page.evaluate(() => AutoQAApp.handleText("000000"));
  await page.waitForSelector("#lanePick:not(.hidden)");
  await page.selectOption("#disputeType", "business");
  await page.selectOption("#laneSelect", "Multicam");
  await page.selectOption("#p0Lane", "Bad Angle");
  await page.waitForFunction(() => AutoQAApp.getState() === "READY");
  await page.evaluate(() => AutoQAApp.handleText("hindi kita yung kamay sa pangalawang camera, bad angle ba yun?"));
  await page.waitForFunction(() => AutoQADemo.store.questions.length === 1, null, { timeout: 10000 });
  const lookup = await page.evaluate(() => window.AutoQARealtime.lastLookup);
  const logged = await page.evaluate(() => AutoQADemo.store.questions[0]);
  if (!lookup || !lookup.chunks || !lookup.chunks.some((c) => /Main Cam Bad Angle/i.test(c.text))) throw new Error("lookup_guidelines missed the Bad Angle table");
  if (!logged || !/Main Cam Bad Angle/i.test(logged.answer_en) || !/Submitter Right/i.test(logged.answer_en)) throw new Error("answer not grounded");
  if (!/pangalawang camera/i.test(logged.original_question)) throw new Error("original question not logged");
  console.log("ok realtime lookup and grounded answer");
  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
  await page.screenshot({ path: "/opt/cursor/artifacts/nexus_realtime_taglish.png" });
  await browser.close();
  server.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
