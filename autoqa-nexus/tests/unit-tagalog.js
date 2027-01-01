const fs = require("fs");
const path = require("path");
const vm = require("vm");

const store = {};
const ctx = {
  console,
  localStorage: {
    getItem(k) { return store[k] == null ? null : store[k]; },
    setItem(k, v) { store[k] = String(v); }
  }
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "parse.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "demo-backend.js"), "utf8"), ctx);

let failed = 0;
function ok(name, cond, detail) {
  if (!cond) {
    failed++;
    console.error("FAIL", name, detail || "");
  } else console.log("ok", name);
}

const side = ctx.AutoQADemo.translate("hindi kita yung kamay sa pangalawang camera, bad angle ba yun?");
ok("taglish not pending", side.pending === false && side.en !== "TRANSLATION_PENDING", side.en);
ok("taglish has hand", /hand/i.test(side.en), side.en);
ok("taglish has secondary camera", /secondary camera/i.test(side.en), side.en);
ok("taglish has not visible", /not visible/i.test(side.en), side.en);

const blur = ctx.AutoQADemo.translate("malabo yung main camera, blurry lens ba?");
ok("blurry not pending", blur.pending === false && /blurry/i.test(blur.en) && /main camera/i.test(blur.en), blur.en);

const ask = ctx.AutoQADemo.handle("verifyCode", { email: "reviewer@example.com", code: "000000" });
ctx.AutoQADemo.handle("requestCode", { email: "reviewer@example.com" });
const verified = ctx.AutoQADemo.handle("verifyCode", { email: "reviewer@example.com", code: "000000" });
const answered = ctx.AutoQADemo.handle("ask", {
  session_token: verified.data.session_token,
  dispute_type: "Business AutoQA Dispute",
  lane: "Multicam",
  project_lane: "Multicam",
  p0_reason: "Bad Angle",
  question: "hindi kita yung kamay sa pangalawang camera, bad angle ba yun?"
});
ok("taglish bad angle answered", answered.ok && /main camera only/i.test(answered.data.answer_en), answered.data && answered.data.answer_en);
ok("original taglish kept", answered.ok && /pangalawang camera/i.test(answered.data.log.original_question));
ok("question_en english", answered.ok && /secondary camera/i.test(answered.data.question_en) && answered.data.question_en !== "TRANSLATION_PENDING", answered.data && answered.data.question_en);

const blurAsk = ctx.AutoQADemo.handle("ask", {
  session_token: verified.data.session_token,
  dispute_type: "Business AutoQA Dispute",
  lane: "Multicam",
  project_lane: "Multicam",
  p0_reason: "Blurry Lens / Defocus",
  question: "malabo yung main camera, blurry lens ba?"
});
ok("blurry taglish matches rule", blurAsk.ok && /blurry/i.test(blurAsk.data.answer_en) && !/No exact rule/i.test(blurAsk.data.answer_en), blurAsk.data && blurAsk.data.answer_en);

const recs = [];
function FakeRec() { recs.push(this); }
FakeRec.prototype.start = function () {};
FakeRec.prototype.stop = function () {};
FakeRec.prototype.abort = function () {};
const voiceCtx = {
  console,
  SpeechRecognition: FakeRec,
  speechSynthesis: { getVoices() { return []; }, cancel() {}, speak() {} },
  setTimeout,
  clearTimeout
};
voiceCtx.window = voiceCtx;
vm.createContext(voiceCtx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "voice.js"), "utf8"), voiceCtx);
ok("default locale fil-PH", voiceCtx.AutoQAVoice.getLocale() === "fil-PH", voiceCtx.AutoQAVoice.getLocale());
voiceCtx.AutoQAVoice.setLocale("en-US");
ok("english locale", voiceCtx.AutoQAVoice.getLocale() === "en-US");
voiceCtx.AutoQAVoice.setLocale("fil-PH");
ok("tagalog locale", voiceCtx.AutoQAVoice.getLocale() === "fil-PH");

voiceCtx.AutoQAVoice.start(function () {}, function () {}, function () {});
const rec = recs[recs.length - 1];
ok("recognizer starts fil-PH", rec && rec.lang === "fil-PH", rec && rec.lang);
rec.onerror({ error: "language-not-supported" });
ok("falls back to en-US", voiceCtx.AutoQAVoice.getLocale() === "en-US", voiceCtx.AutoQAVoice.getLocale());

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("all tagalog tests passed");
