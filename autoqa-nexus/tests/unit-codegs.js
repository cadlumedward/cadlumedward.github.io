const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createMockGas } = require("./mock-gas");

const gas = createMockGas();
const ctx = Object.assign({ console }, gas);
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "apps-script", "Code.gs"), "utf8"), ctx);

let failed = 0;
function eq(name, a, b) {
  const as = JSON.stringify(a), bs = JSON.stringify(b);
  if (as !== bs) { failed++; console.error("FAIL", name, "got", a, "expected", b); }
  else console.log("ok", name);
}
function ok(name, cond, detail) {
  if (!cond) { failed++; console.error("FAIL", name, detail || ""); }
  else console.log("ok", name);
}

const t = ctx._test();
eq("sanitize formula", t.literal("=1+1"), "'=1+1");
eq("sanitize plus", t.literal("+cmd"), "'+cmd");
eq("sanitize minus", t.literal("-1"), "'-1");
eq("sanitize at", t.literal("@sum"), "'@sum");
eq("plain stays", t.literal("hello"), "hello");
eq("gemini default lite", t.geminiDefault(), "gemini-2.0-flash-lite");
ok("cutoff looks like date", /^\d{4}-\d{2}-\d{2}$/.test(t.cutoffDate()));
eq("12h due blank", t.disputeDue(""), "");
ok("12h due set", /T/.test(t.disputeDue("2027-01-01T00:00:00+08:00")));
eq("workspace tab", t.classifyTab("Workspace Dispute").scope, "workspace");
eq("unknown tab review", t.classifyTab("Brand New Tab").status, "Needs Review");
eq("bakugo tab", t.classifyTab("Bakugo Home External").lanes[0], "Bakugo");
eq("home tab", t.classifyTab("Home External AutoQA Guidelines").lanes[0], "Home External");

const chunks = [
  { tab: "Mono", text: "Mono timestamp rule", lanes: ["Mono"], scope: "lane", status: "ok" },
  { tab: "Home", text: "Home 10 second inactivity", lanes: ["Home External"], scope: "lane", status: "ok" },
  { tab: "Workspace Dispute", text: "Workspace only", lanes: [], scope: "workspace", status: "separate" },
  { tab: "Daily", text: "shared workflow", lanes: ["Mono", "Home External"], scope: "shared", status: "ok" }
];
const mono = t.filterChunks(chunks, "Mono", "timestamp?");
ok("mono isolation", mono.every((c) => c.tab !== "Home" && c.tab !== "Workspace Dispute"));
ok("workspace excluded", t.filterChunks(chunks, "Mono", "timestamp").every((c) => c.scope !== "workspace"));
ok("workspace stays unavailable", t.filterChunks(chunks, "Mono", "workspace queue").every((c) => c.scope !== "workspace"));

eq("router autoqa", t.classifyInstruction("Please update AutoQA children in frame notes").project_id, "autoqa-dispute");
eq("router budol", t.classifyInstruction("Update Budol pricing").routing_status, "Routed externally");
eq("router unknown", t.classifyInstruction("Please update the team").routing_status, "Needs Clarification");
eq("lang tl", t.detectLang("kailangan ba ng timestamp"), "tl-en");
eq("english skips locale force", t.detectLang("Do I need a timestamp?", "fil-PH"), "en");

ctx.setup();
ok("conversation tab created", !!gas.sheets.Conversation);

const health = ctx.dispatch_({ action: "health" });
ok("health", health.ok && health.data.service.indexOf("AutoQA") >= 0);

ctx.dispatch_({ action: "requestCode", email: "reviewer@example.com" });
ok("mail sent", gas.mails.length === 1);
const code = (gas.mails[0].body.match(/\d{6}/) || [])[0];
const verified = ctx.dispatch_({ action: "verifyCode", email: "reviewer@example.com", code: code });
ok("verify", verified.ok && verified.data.session_token);
const token = verified.data.session_token;

const unauth = ctx.dispatch_({ action: "ask", question: "hi", project_lane: "Mono" });
eq("unauth rejected", unauth.ok, false);

const ask = ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-1",
  dispute_type: "Business AutoQA Dispute",
  lane: "Mono",
  project_lane: "Mono",
  p0_reason: "Children in Frame",
  p0_lane: "Children in Frame",
  question: "kailangan ba ng timestamp?",
  recognition_locale: "fil-PH",
  is_test: true
});
ok("ask saved", ask.ok && ask.data.saved && ask.data.question_id.indexOf("AD-Q-") === 0);
eq("tagalog logged english", ask.data.question_en.toLowerCase().indexOf("timestamp") >= 0, true);
const qrow = gas.sheets.Questions.rows[1];
const qh = gas.sheets.Questions.rows[0];
eq("audit pending or review", qrow[qh.indexOf("audit_status")] === "Pending" || qrow[qh.indexOf("audit_status")] === "Needs Review", true);
eq("project col", qrow[qh.indexOf("project")], "AutoQA Dispute");

const dup = ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-1",
  project_lane: "Mono",
  p0_lane: "Children in Frame",
  question: "kailangan ba ng timestamp?"
});
eq("idempotent same id", dup.data.question_id, ask.data.question_id);
eq("one question row", gas.sheets.Questions.rows.length, 2);

const ticket = ctx.dispatch_({
  action: "createTicket",
  session_token: token,
  request_id: "t-1",
  project_lane: "Mono",
  p0_lane: "General",
  ticket_type: "Blocker",
  description: "QA app will not load"
});
ok("ticket saved", ticket.ok && ticket.data.ticket_id.indexOf("AD-T-") === 0);
eq("tickets separate from questions", gas.sheets.Tickets.rows.length, 2);

const teamRoute = ctx.dispatch_({ action: "routeInstruction", session_token: token, instruction: "Update AutoQA notes" });
eq("team cannot route", teamRoute.ok, false);

ctx.dispatch_({ action: "requestCode", email: "owner@example.com" });
const ownerCode = (gas.mails[gas.mails.length - 1].body.match(/\d{6}/) || [])[0];
const owner = ctx.dispatch_({ action: "verifyCode", email: "owner@example.com", code: ownerCode });
const routed = ctx.dispatch_({
  action: "routeInstruction",
  session_token: owner.data.session_token,
  request_id: "i-1",
  instruction: "Nexus, new instruction: update AutoQA Mono timestamp notes"
});
ok("owner routed", routed.ok && routed.data.routing_status === "Proposed");
const ext = ctx.dispatch_({
  action: "routeInstruction",
  session_token: owner.data.session_token,
  request_id: "i-2",
  instruction: "Update Budol catalog"
});
eq("external route", ext.data.routing_status, "Routed externally");

const callsBefore = gas.LanguageApp.calls;
ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-en",
  project_lane: "Mono",
  p0_lane: "General",
  question: "Do I need a timestamp for this P0?"
});
eq("english question skips translate", gas.LanguageApp.calls, callsBefore);

const ego = ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-ego",
  project_lane: "Ego Exo",
  p0_lane: "Inactivity",
  question: "What is the inactivity rule?"
});
ok("ego caveat", /do not review/i.test(ego.data.answer_en));
ok("guideline citation logged", Array.isArray(ask.data.citations));
ok("questions row stores citation field", gas.sheets.Questions.rows[0].indexOf("source_citations") >= 0);
ok("conversation logged", gas.sheets.Conversation && gas.sheets.Conversation.rows.length >= 2);
const follow = ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-follow",
  project_lane: "Mono",
  p0_lane: "Children in Frame",
  question: "are you sure?",
  scene: "A child is visible in the frame. Do I need a timestamp?",
  follow_up: true,
  prior_answer: ask.data.answer_en,
  history: [{ role: "user", text: "A child is visible" }, { role: "assistant", text: ask.data.answer_en }]
});
ok("follow-up stays on the same rule", follow.ok && /same guideline|timestamp|child/i.test(follow.data.answer_en));
const gloss = t.normalizeQa("hindi kita yung kamay sa pangalawang camera, bad angle ba yun?");
ok("server glossary", gloss.matched && /secondary camera/i.test(gloss.en) && /hand/i.test(gloss.en), gloss.en);
const bad = ctx.dispatch_({
  action: "ask",
  session_token: token,
  request_id: "req-bad",
  project_lane: "Multicam",
  p0_lane: "Bad Angle",
  question: "hindi kita yung kamay sa pangalawang camera, bad angle ba yun?"
});
ok("live bad angle rule", bad.ok && /main camera only/i.test(bad.data.answer_en) && /Main Cam Bad Angle/i.test(bad.data.answer_en) && /Business P0 dropdown/i.test((bad.data.citations || []).join(" ")), bad.data && bad.data.answer_en);
const retrieved = ctx.dispatch_({
  action: "retrieve",
  session_token: token,
  project_lane: "Multicam",
  p0_lane: "Bad Angle",
  query: "hindi kita yung kamay sa pangalawang camera, bad angle ba yun?"
});
ok("retrieve returns chunks", retrieved.ok && retrieved.data.chunks.length > 0 && /Main Cam Bad Angle|Bad Angle/i.test(retrieved.data.chunks[0].text), retrieved.ok && retrieved.data.chunks[0] && retrieved.data.chunks[0].text);
const diag = ctx.diagnose();
ok("diagnose counts tabs", diag.tabCount > 0 && diag.chunkCount > 0, JSON.stringify({ tabCount: diag.tabCount, chunkCount: diag.chunkCount }));

const failGas = createMockGas({ failTranslate: true });
const ctx2 = Object.assign({ console }, failGas);
vm.createContext(ctx2);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "apps-script", "Code.gs"), "utf8"), ctx2);
ctx2.setup();
ctx2.dispatch_({ action: "requestCode", email: "reviewer@example.com" });
const c2 = (failGas.mails[0].body.match(/\d{6}/) || [])[0];
const v2 = ctx2.dispatch_({ action: "verifyCode", email: "reviewer@example.com", code: c2 });
const pending = ctx2.dispatch_({
  action: "ask",
  session_token: v2.data.session_token,
  request_id: "req-tl",
  project_lane: "Home External",
  p0_lane: "General",
  question: "kailangan ba ng timestamp?"
});
eq("translation pending", pending.data.question_en, "TRANSLATION_PENDING");

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("all Code.gs tests passed");
