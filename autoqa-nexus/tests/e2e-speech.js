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

function installSim() {
  window.__sim = { recs: [], spoken: [] };
  function FakeRec() {
    this.continuous = false;
    this.interimResults = false;
    window.__sim.recs.push(this);
  }
  FakeRec.prototype.start = function () { this.started = true; this.aborted = false; };
  FakeRec.prototype.stop = function () {
    const self = this;
    setTimeout(function () { if (self.onend) self.onend(); }, 0);
  };
  FakeRec.prototype.abort = function () {
    this.aborted = true;
    this.started = false;
  };
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;
  navigator.mediaDevices.getUserMedia = function () {
    return Promise.resolve({ getTracks: function () { return [{ stop: function () {} }]; } });
  };
  window.speechSynthesis.speak = function (u) {
    window.__sim.spoken.push(String(u.text || ""));
    setTimeout(function () {
      if (u.onstart) u.onstart();
      if (u.onend) u.onend();
    }, 15);
  };
}

async function waitListening(page) {
  await page.waitForFunction(() => /listening/i.test(document.getElementById("status").textContent || ""), null, { timeout: 20000 });
}

async function bootReady(page, port) {
  await page.goto("http://127.0.0.1:" + port + "/index.html");
  await page.waitForSelector("#mic.wake-mic");
  await page.locator("#mic").click({ force: true });
  await page.waitForFunction(() => window.AutoQAApp && AutoQAApp.getState() === "AUTH", null, { timeout: 20000 });
  await waitListening(page);
  await page.evaluate(() => AutoQAApp.handleText("reviewer@example.com"));
  await page.waitForFunction(() => /code/i.test(document.getElementById("captions").textContent || ""), null, { timeout: 20000 });
  await waitListening(page);
  await page.evaluate(() => AutoQAApp.handleText("000000"));
  await page.waitForSelector("#lanePick:not(.hidden)");
  await waitListening(page);
  await page.selectOption("#disputeType", "business");
  await page.selectOption("#laneSelect", "Multicam");
  await page.selectOption("#p0Lane", "Children in Frame");
  await page.waitForFunction(() => AutoQAApp.getState() === "READY", null, { timeout: 20000 });
  await waitListening(page);
}

function activeRec(page) {
  return page.evaluate(() => {
    const recs = window.__sim.recs.filter((r) => r.started && !r.aborted);
    return recs.length;
  });
}

async function emit(page, text, isFinal) {
  const ok = await page.evaluate(({ text, isFinal }) => {
    const recs = window.__sim.recs.filter((r) => r.started && !r.aborted);
    const rec = recs[recs.length - 1];
    if (!rec || !rec.onresult) return false;
    const result = [{ transcript: text }];
    result.isFinal = !!isFinal;
    rec.onresult({ resultIndex: 0, results: [result] });
    return rec.continuous === true;
  }, { text, isFinal });
  if (!ok) throw new Error("no active recognizer for: " + text);
}

async function endSession(page, error) {
  await page.evaluate((error) => {
    const recs = window.__sim.recs.filter((r) => r.started && !r.aborted);
    const rec = recs[recs.length - 1];
    if (!rec) return;
    rec.started = false;
    if (error && rec.onerror) rec.onerror({ error: error });
    if (rec.onend) rec.onend();
  }, error || "");
  await page.waitForTimeout(350);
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
  await page.addInitScript(installSim);
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, ok: !!cond, detail: detail || "" });
    console.log(cond ? "ok" : "FAIL", name, detail || "");
  }

  await bootReady(page, port);
  check("recognizer running", (await activeRec(page)) >= 1);

  await emit(page, "a child is", false);
  await page.waitForTimeout(150);
  const interim1 = await page.locator("#interim").textContent();
  check("interim starts", /a child is/i.test(interim1), interim1);

  await emit(page, "a child is visible", true);
  await endSession(page, "");
  await page.waitForTimeout(2000);
  const mid = await page.evaluate(() => ({
    questions: AutoQADemo.store.questions.length,
    interim: document.getElementById("interim").textContent,
    caption: document.getElementById("captions").textContent
  }));
  check("2s pause does not submit", mid.questions === 0, JSON.stringify(mid));
  check("transcript kept across restart", /a child is visible/i.test(mid.interim), mid.interim);

  await emit(page, "in the frame", false);
  await page.waitForTimeout(100);
  const interim2 = await page.locator("#interim").textContent();
  check("interim grows", /a child is visible in the frame/i.test(interim2), interim2);
  await emit(page, "in the frame do I need a timestamp", true);
  await endSession(page, "no-speech");
  await page.waitForTimeout(2000);
  const stillWaiting = await page.evaluate(() => AutoQADemo.store.questions.length);
  check("still waiting before full silence", stillWaiting === 0, String(stillWaiting));
  await page.waitForTimeout(1200);
  const answered = await page.evaluate(() => ({
    questions: AutoQADemo.store.questions.map((q) => q.original_question),
    caption: document.getElementById("captions").textContent
  }));
  check("submits full utterance after silence", answered.questions.length === 1 && /timestamp/i.test(answered.questions[0]) && /child is visible/i.test(answered.questions[0]), JSON.stringify(answered.questions));

  await page.waitForFunction(() => /follow-up|next scene/i.test(document.getElementById("captions").textContent || ""), null, { timeout: 20000 });
  await waitListening(page);
  const spokenAfterPrompt = await page.evaluate(() => window.__sim.spoken.filter((s) => /follow-up|next scene/i.test(s)).length);
  check("follow-up spoken once", spokenAfterPrompt === 1, String(spokenAfterPrompt));

  for (let i = 0; i < 4; i++) await endSession(page, "no-speech");
  await page.waitForTimeout(500);
  const spokenAfterRestarts = await page.evaluate(() => window.__sim.spoken.filter((s) => /follow-up|next scene/i.test(s)).length);
  check("restarts do not respeak", spokenAfterRestarts === 1, String(spokenAfterRestarts));

  await emit(page, "Any follow-up, or say next scene.", true);
  await page.waitForTimeout(3000);
  const afterEcho = await page.evaluate(() => AutoQADemo.store.questions.length);
  check("echo of prompt is ignored", afterEcho === 1, String(afterEcho));

  await emit(page, "a child", true);
  await page.waitForTimeout(3200);
  const shortFrag = await page.evaluate(() => AutoQADemo.store.questions.length);
  check("short fragment is not submitted", shortFrag === 1, String(shortFrag));

  await emit(page, "what if the child is only in the corner", true);
  await emit(page, " that's it", true);
  await page.waitForTimeout(400);
  const followQ = await page.evaluate(() => AutoQADemo.store.questions.map((q) => q.original_question));
  check("end phrase submits follow-up", followQ.length === 2 && /what if/i.test(followQ[1]), JSON.stringify(followQ));
  const followAns = await page.evaluate(() => AutoQADemo.store.questions[1].answer_en);
  check("follow-up stays on the scene", /same scene|child|timestamp/i.test(followAns), followAns);
  check("conversation turns logged", await page.evaluate(() => AutoQADemo.store.conversation.length >= 2));

  await page.waitForFunction(() => /listening/i.test(document.getElementById("status").textContent || ""), null, { timeout: 20000 });
  const spokenBeforeIdle = await page.evaluate(() => window.__sim.spoken.length);
  await page.waitForTimeout(31000);
  const idle = await page.evaluate(() => ({
    status: document.getElementById("status").textContent,
    spoken: window.__sim.spoken.length,
    caption: document.getElementById("captions").textContent
  }));
  check("30s silence goes idle quietly", /idle/i.test(idle.status) && idle.spoken === spokenBeforeIdle, JSON.stringify(idle));

  const failed = results.filter((r) => !r.ok);
  await browser.close();
  server.close();
  if (failed.length) {
    console.error(failed);
    process.exit(1);
  }
  console.log("all speech checks passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
