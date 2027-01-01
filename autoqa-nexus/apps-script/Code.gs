/**
 * AutoQA Cad Nexus backend.
 * Bound conceptually to spreadsheet 1n7REzTp3hUoqRk2V3vBxT0FA0XWSVwAuQEd7LKy-00w.
 * Secrets live only in Script Properties. Never commit keys, emails, or guideline text.
 */
var TZ = "Asia/Manila";
var SERVICE = "AutoQA Cad Nexus";
var VERSION = "1.0.0";
var PROJECT = "AutoQA Dispute";
var Q_HEADERS = ["question_id","timestamp_ph","session_id","request_id","asker","project","project_lane","p0_lane","original_language","original_question","question_en","answer_en","answer_spoken","spoken_language","confidence","confidence_score","answer_mode","source_citations","guidelines_version","audit_status","related_ticket_id","episode_id","dispute_submitted_at","dispute_due_at","cutoff_date","is_test","dispute_type","lane","p0_reason"];
var T_HEADERS = ["ticket_id","timestamp_ph","updated_at_ph","session_id","request_id","asker","project","project_lane","p0_lane","ticket_type","severity","original_language","original_description","description_en","suggested_improvement_en","episode_id","related_question_id","status","assignee","resolution_en","resolved_at_ph","is_test","dispute_type","lane","p0_reason"];
var A_HEADERS = ["audit_id","timestamp_ph","question_id","auditor","verdict","grounding_score","lane_correct","translation_correct","findings_en","corrected_answer_en","guidelines_version","action_taken","is_test"];
var I_HEADERS = ["instruction_id","timestamp_ph","session_id","request_id","author","project_id","scope","original_language","original_instruction","instruction_en","brain_sources","routing_status","result_en","is_test"];
var C_HEADERS = ["event_id","timestamp_ph","session_id","request_id","asker","project","project_lane","p0_lane","event_type","original_language","original_text","text_en","assistant_reply_en","is_test","dispute_type","lane","p0_reason"];
var LANES = ["Business CWC","Mono","Ego Exo","Multicam","Multicam + CWC","Home External","Bakugo"];
var GLOSSARY = ["AutoQA","P0","P1","CWC","Mono","Multicam","Ego Exo","Bakugo"];

function props_() { return PropertiesService.getScriptProperties(); }
function prop_(k, d) { var v = props_().getProperty(k); return v == null || v === "" ? d : v; }
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function ok_(data) { return { ok: true, data: data }; }
function err_(code, message) { return { ok: false, error: { code: code, message: message } }; }

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (!action || action === "health") {
    return json_({ ok: true, data: { service: SERVICE, version: VERSION, answer_mode: aiEnabled_() ? "gemini" : "retrieval" } });
  }
  return json_(err_("bad_request", "Use POST for this action."));
}

function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    out = dispatch_(req);
  } catch (ex) {
    out = err_("server", "Request failed.");
    console.error(String(ex));
  }
  return json_(out);
}

function dispatch_(req) {
  req = req || {};
  var action = req.action;
  if (action === "health") return ok_({ service: SERVICE, version: VERSION, answer_mode: aiEnabled_() ? "gemini" : "retrieval" });
  if (action === "requestCode") return requestCode_(req);
  if (action === "verifyCode") return verifyCode_(req);
  var sess = auth_(req);
  if (!sess) return err_("auth", "Please verify again.");
  var result;
  if (action === "getConfig") result = getConfig_(sess);
  else if (action === "ask") result = ask_(sess, req);
  else if (action === "retrieve") result = retrieve_(sess, req);
  else if (action === "createTicket") result = createTicket_(sess, req);
  else if (action === "myTickets") result = myTickets_(sess);
  else if (action === "logEvent") result = logEvent_(sess, req);
  else if (action === "routeInstruction") result = routeInstruction_(sess, req);
  else result = err_("unknown", "Unknown action.");
  return result;
}

function setup() {
  var ss = book_();
  ensureSheet_(ss, "Questions", Q_HEADERS);
  ensureSheet_(ss, "Tickets", T_HEADERS);
  ensureSheet_(ss, "Audit", A_HEADERS);
  ensureSheet_(ss, "Instructions", I_HEADERS);
  ensureSheet_(ss, "Conversation", C_HEADERS);
  if (!prop_("SESSION_SECRET", "")) {
    props_().setProperty("SESSION_SECRET", Utilities.getUuid() + Utilities.getUuid());
  }
  refreshGuidelines();
}

function refreshGuidelines() {
  return loadGuidelines_(true);
}

function dailyBackup() {
  var folderId = prop_("BRAIN_FOLDER_ID", "");
  if (!folderId) return;
  var ss = book_();
  var name = "AutoQA-backup-" + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  var copy = ss.copy(name);
  DriveApp.getFileById(copy.getId()).moveTo(DriveApp.getFolderById(folderId));
}

function book_() {
  return SpreadsheetApp.openById(prop_("SPREADSHEET_ID", "1n7REzTp3hUoqRk2V3vBxT0FA0XWSVwAuQEd7LKy-00w"));
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  var lastCol = Math.max(sh.getLastColumn(), headers.length);
  var existing = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var empty = true;
  for (var i = 0; i < existing.length; i++) if (String(existing[i] || "").trim()) empty = false;
  if (empty) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  else {
    var have = {};
    existing.forEach(function (h) { if (String(h || "").trim()) have[String(h).trim()] = true; });
    var missing = headers.filter(function (h) { return !have[h]; });
    if (missing.length) sh.getRange(1, sh.getLastColumn() + 1, 1, missing.length).setValues([missing]);
  }
  return sh;
}

function headerMap_(sh) {
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || "").trim();
    if (h) map[h] = i;
  }
  return { headers: headers, map: map, width: lastCol };
}

function literal_(v) {
  var s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function nowPh_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss") + "+08:00";
}

function nextId_(sh, header, prefix) {
  var info = headerMap_(sh);
  var col = info.map[header];
  var last = sh.getLastRow();
  var max = 0;
  if (last >= 2 && col != null) {
    var vals = sh.getRange(2, col + 1, last - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) {
      var m = String(vals[i][0] || "").match(/(\d+)$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
  }
  var n = String(max + 1);
  while (n.length < 6) n = "0" + n;
  return prefix + n;
}

function appendMapped_(sh, obj) {
  var info = headerMap_(sh);
  var row = [];
  for (var i = 0; i < info.width; i++) row.push("");
  Object.keys(obj).forEach(function (k) {
    if (info.map[k] != null) row[info.map[k]] = literal_(obj[k]);
  });
  sh.appendRow(row);
  return sh.getLastRow();
}

function updateMapped_(sh, rowIndex, obj) {
  var info = headerMap_(sh);
  Object.keys(obj).forEach(function (k) {
    if (info.map[k] != null) sh.getRange(rowIndex, info.map[k] + 1).setValue(literal_(obj[k]));
  });
}

function findRowBy_(sh, header, value) {
  var info = headerMap_(sh);
  var col = info.map[header];
  if (col == null) return -1;
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var vals = sh.getRange(2, col + 1, last - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(value)) return i + 2;
  return -1;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { __lockFail: true };
  try {
    var out = fn();
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

function dedupeGet_(id) {
  if (!id) return null;
  var cached = CacheService.getScriptCache().get("idemp:" + id);
  if (!cached) return null;
  try { return JSON.parse(cached); } catch (e) { return null; }
}

function dedupePut_(id, result) {
  if (id && result && result.ok) CacheService.getScriptCache().put("idemp:" + id, JSON.stringify(result), 21600);
}

function hash_(text) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text));
  return raw.map(function (b) { return ("0" + ((b < 0 ? b + 256 : b).toString(16))).slice(-2); }).join("");
}
function hmac_(text) {
  var raw = Utilities.computeHmacSha256Signature(String(text), prop_("SESSION_SECRET", "dev-secret-change-me"));
  return Utilities.base64EncodeWebSafe(raw);
}

function allowlist_() {
  return String(prop_("TEAM_ALLOWLIST", "")).split(",").map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
}
function ownerEmail_() { return String(prop_("OWNER_EMAIL", "")).trim().toLowerCase(); }

function requestCode_(req) {
  var email = String(req.email || "").trim().toLowerCase();
  var generic = ok_({ sent: true, message: "If that email is on the team list, a code was sent." });
  if (!email || email.indexOf("@") < 0) return generic;
  var allowed = allowlist_();
  if (email !== ownerEmail_() && allowed.indexOf(email) < 0) return generic;
  var cache = CacheService.getScriptCache();
  var rateKey = "otp-rate:" + email;
  var sent = Number(cache.get(rateKey) || 0);
  if (sent >= 3) return generic;
  var code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put("otp:" + email, JSON.stringify({ hash: hash_(email + ":" + code), exp: Date.now() + 600000, attempts: 0 }), 600);
  cache.put(rateKey, String(sent + 1), 900);
  MailApp.sendEmail(email, "AutoQA Cad Nexus code", "Your one-time code is " + code + ". It expires in 10 minutes.");
  return generic;
}

function verifyCode_(req) {
  var email = String(req.email || "").trim().toLowerCase();
  var code = String(req.code || "").replace(/\s/g, "");
  var cache = CacheService.getScriptCache();
  var raw = cache.get("otp:" + email);
  if (!raw) return err_("auth", "That code did not match. Please try again.");
  var rec = JSON.parse(raw);
  rec.attempts = (rec.attempts || 0) + 1;
  if (rec.attempts > 5 || rec.exp < Date.now() || rec.hash !== hash_(email + ":" + code)) {
    cache.put("otp:" + email, JSON.stringify(rec), 600);
    return err_("auth", "That code did not match. Please try again.");
  }
  cache.remove("otp:" + email);
  var role = email === ownerEmail_() ? "owner" : "team";
  var sid = Utilities.getUuid();
  var exp = Date.now() + 48 * 3600000;
  var token = sid + "." + exp + "." + hmac_(sid + "." + exp + "." + email + "." + role);
  cache.put("sess:" + sid, JSON.stringify({ email: email, role: role, exp: exp, name: displayName_(email) }), 172800);
  return ok_({ session_token: token, display_name: displayName_(email), role: role, expiry: exp });
}

function displayName_(email) {
  var local = String(email).split("@")[0] || "Reviewer";
  return local.replace(/[._]/g, " ");
}

function auth_(req) {
  var token = String(req.session_token || "");
  var parts = token.split(".");
  if (parts.length !== 3) return null;
  var sid = parts[0], exp = Number(parts[1]), sig = parts[2];
  if (!sid || !exp || exp < Date.now()) return null;
  var raw = CacheService.getScriptCache().get("sess:" + sid);
  if (!raw) return null;
  var sess = JSON.parse(raw);
  if (hmac_(sid + "." + exp + "." + sess.email + "." + sess.role) !== sig) return null;
  if (sess.email !== ownerEmail_() && allowlist_().indexOf(sess.email) < 0) return null;
  sess.session_id = sid;
  return sess;
}

function getConfig_(sess) {
  var guide = loadGuidelines_(false);
  return ok_({
    lanes: LANES,
    p0: guide.p0,
    dispute_types: ["Business AutoQA Dispute", "Home External Partner Dispute (Bakugo)"],
    version: guide.version,
    role: sess.role
  });
}

function rateOk_(sess, req) {
  var cache = CacheService.getScriptCache();
  var hour = Utilities.formatDate(new Date(), TZ, "yyyyMMddHH");
  var keys = [
    "qrate:sess:" + sess.session_id + ":" + hour,
    "qrate:user:" + sess.email + ":" + hour,
    "qrate:cli:" + String((req && req.client_key) || "none") + ":" + hour
  ];
  for (var i = 0; i < keys.length; i++) {
    if (Number(cache.get(keys[i]) || 0) >= 30) return false;
  }
  for (var j = 0; j < keys.length; j++) {
    cache.put(keys[j], String(Number(cache.get(keys[j]) || 0) + 1), 3600);
  }
  return true;
}

function retrieve_(sess, req) {
  var laneName = String(req.lane || req.project_lane || "");
  var lane = LANES.indexOf(req.project_lane) >= 0 ? req.project_lane : (LANES.indexOf(laneName) >= 0 ? laneName : "");
  if (lane === "Multicam + CWC") lane = "Business CWC";
  if (/home external/i.test(String(req.dispute_type || ""))) lane = "Bakugo";
  if (!lane) return err_("input", "Unknown project lane.");
  var p0 = String(req.p0_reason || req.p0_lane || "");
  var query = String(req.query || req.question || "").slice(0, 500);
  var gloss = normalizeQa_(query);
  if (gloss.matched) query = gloss.en;
  var guide = loadGuidelines_(false);
  var filtered = filterChunks_(guide.chunks, lane, query, req.dispute_type);
  var ranked = bm25_(filtered, query + " " + p0, p0 && p0.indexOf("All reasons") < 0 ? p0 : "");
  var limit = Math.max(1, Math.min(5, Number(req.limit) || 4));
  var chunks = ranked.filter(function (r) { return r.score > 0; }).slice(0, limit).map(function (r) {
    return { tab: r.chunk.tab, section: r.chunk.section, text: String(r.chunk.text || "").slice(0, 700), score: Math.round(r.score * 100) / 100 };
  });
  return ok_({ chunks: chunks, version: guide.version || "", lane: lane, p0_reason: p0 });
}

function ask_(sess, req) {
  if (!rateOk_(sess, req)) return err_("rate", "Question limit reached for this hour.");
  var question = String(req.question || "");
  if (question.length > 2000) return err_("input", "Question is too long.");
  question = question.slice(0, 2000);
  if (!question) return err_("input", "Question is empty.");
  var disputeType = String(req.dispute_type || "");
  if (/workspace/i.test(disputeType) || /workspace dispute/i.test(question)) return err_("input", "Workspace Dispute is not available yet.");
  var laneName = String(req.lane || req.project_lane || "");
  var lane = LANES.indexOf(req.project_lane) >= 0 ? req.project_lane : (LANES.indexOf(laneName) >= 0 ? laneName : "");
  if (lane === "Multicam + CWC") lane = "Business CWC";
  if (/home external/i.test(disputeType)) lane = "Bakugo";
  if (!lane) return err_("input", "Unknown project lane.");
  var p0 = String(req.p0_reason || req.p0_lane || "All reasons / not sure");
  var lang = detectLang_(question, req.recognition_locale);
  var translated = translateToEn_(question);
  var qid, rowIndex;
  var locked = withLock_(function () {
    var dup = dedupeGet_(req.request_id);
    if (dup) return dup;
    var sh = book_().getSheetByName("Questions");
    qid = nextId_(sh, "question_id", "AD-Q-");
    rowIndex = appendMapped_(sh, {
      question_id: qid,
      timestamp_ph: nowPh_(),
      session_id: sess.session_id,
      request_id: req.request_id || "",
      asker: sess.name,
      project: PROJECT,
      project_lane: lane,
      p0_lane: p0,
      dispute_type: disputeType || (/bakugo|home/i.test(lane) ? "Home External Partner Dispute (Bakugo)" : "Business AutoQA Dispute"),
      lane: laneName || lane,
      p0_reason: p0,
      original_language: lang,
      original_question: question,
      question_en: translated.en,
      answer_en: "",
      answer_spoken: "",
      spoken_language: "",
      confidence: "",
      confidence_score: "",
      answer_mode: "",
      source_citations: "",
      guidelines_version: "",
      audit_status: translated.pending ? "Needs Review" : "Pending",
      related_ticket_id: "",
      episode_id: req.episode_id || "",
      dispute_submitted_at: req.dispute_submitted_at || "",
      dispute_due_at: disputeDue_(req.dispute_submitted_at),
      cutoff_date: cutoffDate_(),
      is_test: req.is_test ? "true" : ""
    });
    return { qid: qid, rowIndex: rowIndex };
  });
  if (locked && locked.__lockFail) return err_("busy", "The sheet is busy. Please try again.");
  if (locked && locked.ok && locked.data) return locked;
  qid = locked.qid;
  rowIndex = locked.rowIndex;

  var answer;
  try {
    if (req.client_answer) {
      answer = {
        answer_en: String(req.client_answer).slice(0, 2000),
        confidence: req.client_confidence || "Medium",
        confidence_score: 0.7,
        answer_mode: "realtime",
        citations: Array.isArray(req.client_citations) ? req.client_citations.slice(0, 6) : [],
        version: ""
      };
    } else answer = generateAnswer_(translated.pending ? question : translated.en, lane, p0, req, disputeType);
  } catch (ex) {
    answer = {
      answer_en: "I saved the question, but I could not finish the guideline lookup. Please try again or escalate to the team leader.",
      confidence: "Low",
      confidence_score: 0.1,
      answer_mode: "fallback",
      citations: [],
      version: ""
    };
  }
  if (lane === "Ego Exo" && answer.answer_en.indexOf("do not review Ego Exo") < 0) {
    answer.answer_en = "The guideline says do not review Ego Exo yet. " + answer.answer_en;
  }
  var spokenLang = lang === "tl" || lang === "tl-en" ? "tl" : "en";
  var spoken = answer.answer_en;
  if (spokenLang === "tl") {
    var back = translateFromEn_(answer.answer_en, "tl");
    if (back) spoken = back;
  }
  var updated = withLock_(function () {
    updateMapped_(book_().getSheetByName("Questions"), rowIndex, {
      question_en: translated.en,
      answer_en: answer.answer_en,
      answer_spoken: spoken,
      spoken_language: spokenLang,
      confidence: answer.confidence,
      confidence_score: answer.confidence_score,
      answer_mode: answer.answer_mode,
      source_citations: (answer.citations || []).join(" | "),
      guidelines_version: answer.version || "",
      audit_status: translated.pending ? "Needs Review" : "Pending"
    });
    var result = ok_({
      question_id: qid,
      question_en: translated.en,
      answer_en: answer.answer_en,
      answer_spoken: spoken,
      spoken_language: spokenLang,
      confidence: answer.confidence,
      citations: answer.citations || [],
      guideline_version: answer.version || "",
      saved: true,
      offer_ticket: answer.confidence === "Low"
    });
    dedupePut_(req.request_id, result);
    return result;
  });
  if (updated && updated.__lockFail) return err_("busy", "The sheet is busy. Please try again.");
  try {
    logEvent_(sess, {
      request_id: req.request_id || "",
      project_lane: lane,
      p0_lane: p0,
      event_type: req.follow_up ? "follow_up" : "scene",
      original_text: question,
      assistant_reply_en: answer.answer_en,
      recognition_locale: req.recognition_locale,
      is_test: req.is_test
    });
  } catch (logErr) {}
  return updated;
}

function createTicket_(sess, req) {
  var desc = String(req.description || "");
  if (desc.length > 4000) return err_("input", "Ticket description is too long.");
  desc = desc.slice(0, 4000);
  if (!desc) return err_("input", "Ticket description is empty.");
  var type = String(req.ticket_type || "Issue");
  if (["Issue", "Improvement", "Blocker"].indexOf(type) < 0) type = "Issue";
  var lang = detectLang_(desc, req.recognition_locale);
  var tr = translateToEn_(desc);
  var severity = type === "Blocker" ? "High" : (/urgent|asap|cannot work|blocked/i.test(desc) ? "High" : "Normal");
  var tid;
  var locked = withLock_(function () {
    var dup = dedupeGet_(req.request_id);
    if (dup) return dup;
    var sh = book_().getSheetByName("Tickets");
    tid = nextId_(sh, "ticket_id", "AD-T-");
    appendMapped_(sh, {
      ticket_id: tid,
      timestamp_ph: nowPh_(),
      updated_at_ph: nowPh_(),
      session_id: sess.session_id,
      request_id: req.request_id || "",
      asker: sess.name,
      project: PROJECT,
      project_lane: req.project_lane || "",
      p0_lane: req.p0_lane || "",
      ticket_type: type,
      severity: severity,
      original_language: lang,
      original_description: desc,
      description_en: tr.en,
      suggested_improvement_en: req.suggestion || (type === "Improvement" ? tr.en : ""),
      episode_id: req.episode_id || "",
      related_question_id: req.related_question_id || "",
      status: "Open",
      assignee: "",
      resolution_en: "",
      resolved_at_ph: "",
      is_test: req.is_test ? "true" : ""
    });
    var result = ok_({ ticket_id: tid, saved: true, status: "Open" });
    dedupePut_(req.request_id, result);
    return result;
  });
  if (locked && locked.__lockFail) return err_("busy", "The sheet is busy. Please try again.");
  return locked;
}

function myTickets_(sess) {
  var sh = book_().getSheetByName("Tickets");
  var info = headerMap_(sh);
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, info.width).getValues();
    for (var i = vals.length - 1; i >= 0 && out.length < 10; i--) {
      var asker = String(vals[i][info.map.asker] || "");
      if (asker === sess.name) {
        out.push({
          ticket_id: vals[i][info.map.ticket_id],
          ticket_type: vals[i][info.map.ticket_type],
          status: vals[i][info.map.status],
          description_en: vals[i][info.map.description_en]
        });
      }
    }
  }
  return ok_({ tickets: out });
}

function logEvent_(sess, req) {
  var original = String(req.original_text || "").slice(0, 2000);
  var textEn = translateToEn_(original).en;
  var locked = withLock_(function () {
    var ss = book_();
    var sh = ensureSheet_(ss, "Conversation", C_HEADERS);
    appendMapped_(sh, {
      event_id: nextId_(sh, "event_id", "AD-E-"),
      timestamp_ph: nowPh_(),
      session_id: sess.session_id,
      request_id: req.request_id || "",
      asker: sess.name,
      project: PROJECT,
      project_lane: req.project_lane || "",
      p0_lane: req.p0_lane || "",
      event_type: req.event_type || "note",
      original_language: detectLang_(original, req.recognition_locale),
      original_text: original,
      text_en: textEn,
      assistant_reply_en: req.assistant_reply_en || "",
      is_test: req.is_test ? "true" : ""
    });
    return ok_({ saved: true });
  });
  if (locked && locked.__lockFail) return err_("busy", "The sheet is busy. Please try again.");
  return locked;
}

function routeInstruction_(sess, req) {
  if (sess.role !== "owner") return err_("forbidden", "Only the owner can send instructions.");
  var original = String(req.instruction || "");
  if (original.length > 4000) return err_("input", "Instruction is too long.");
  original = original.slice(0, 4000);
  var tr = translateToEn_(original);
  var classified = classifyInstruction_(tr.pending ? original : tr.en, req.project);
  var iid;
  var locked = withLock_(function () {
    var dup = dedupeGet_(req.request_id);
    if (dup) return dup;
    var sh = book_().getSheetByName("Instructions");
    iid = nextId_(sh, "instruction_id", "AD-I-");
    appendMapped_(sh, {
      instruction_id: iid,
      timestamp_ph: nowPh_(),
      session_id: sess.session_id,
      request_id: req.request_id || "",
      author: sess.name,
      project_id: classified.project_id,
      scope: classified.scope,
      original_language: detectLang_(original, req.recognition_locale),
      original_instruction: original,
      instruction_en: tr.en,
      brain_sources: classified.brain_sources,
      routing_status: classified.routing_status,
      result_en: classified.result_en,
      is_test: req.is_test ? "true" : ""
    });
    var result = ok_({
      instruction_id: iid,
      saved: true,
      project_id: classified.project_id,
      routing_status: classified.routing_status,
      result_en: classified.result_en
    });
    dedupePut_(req.request_id, result);
    return result;
  });
  if (locked && locked.__lockFail) return err_("busy", "The sheet is busy. Please try again.");
  return locked;
}

function classifyInstruction_(text, explicit) {
  var t = String(text || "").toLowerCase();
  var hits = [];
  function add(id) { if (hits.indexOf(id) < 0) hits.push(id); }
  if (explicit) add(String(explicit));
  if (/\b(autoqa dispute|autoqa|auto qa)\b/.test(t)) add("autoqa-dispute");
  if (/\bworkspace dispute\b/.test(t)) add("workspace-dispute");
  var external = [
    ["budol", "budol"], [" rem", "rem"], ["rental partner", "rental-partner-ph"],
    ["rich mindset", "rich-mindset-daily"], ["same paycheck", "same-paycheck"],
    ["ayessa", "ayessa-kids-prints"], ["personal brand", "personal-brand"],
    ["staff dashboard", "staff-dashboards"], ["cad nexus", "cad-nexus"]
  ];
  if (/\brem\b/.test(t)) add("rem");
  for (var i = 0; i < external.length; i++) if (t.indexOf(external[i][0]) >= 0) add(external[i][1]);
  if (!hits.length) {
    return { project_id: "", scope: "", brain_sources: "", routing_status: "Needs Clarification", result_en: "Which project is this instruction for?" };
  }
  if (hits.length > 1 && t.indexOf(" and ") < 0 && t.indexOf(" plus ") < 0) {
    return { project_id: hits.join(","), scope: "conflict", brain_sources: "", routing_status: "Needs Clarification", result_en: "This names more than one project. Please clarify which project to update." };
  }
  if (hits.length > 1) {
    return { project_id: hits.join(","), scope: "multi", brain_sources: "", routing_status: "Needs Clarification", result_en: "Please send one instruction per project so brains never overlap." };
  }
  if (hits[0] === "autoqa-dispute") {
    var guide = loadGuidelines_(false);
    return {
      project_id: "autoqa-dispute",
      scope: "AutoQA Dispute Brain",
      brain_sources: "AutoQA guidelines " + guide.version,
      routing_status: "Proposed",
      result_en: "Saved as a proposed AutoQA update. Source guidelines were not rewritten."
    };
  }
  return {
    project_id: hits[0],
    scope: "external",
    brain_sources: "",
    routing_status: "Routed externally",
    result_en: "Routed to AI Office for " + hits[0] + ". AutoQA brain was not used."
  };
}

function detectLang_(text, locale) {
  var t = " " + String(text || "").toLowerCase() + " ";
  var markers = [" ang ", " ng ", " mga ", " ba ", " po ", " hindi ", " kailangan ", " paano ", " bakit ", " ako ", " ito "];
  var hits = 0;
  for (var i = 0; i < markers.length; i++) if (t.indexOf(markers[i]) >= 0) hits++;
  var hasEn = /\b(the|what|when|should|need|timestamp)\b/i.test(text);
  if (hits && hasEn) return "tl-en";
  if (hits) return "tl";
  return "en";
}

function preserveGlossary_(src, translated) {
  var out = String(translated || "");
  for (var i = 0; i < GLOSSARY.length; i++) {
    var term = GLOSSARY[i];
    if (new RegExp(term, "i").test(src) && !new RegExp(term, "i").test(out)) out += " " + term;
  }
  return out;
}

function normalizeQa_(text) {
  var terms = [
    ["pangalawang camera", "secondary camera"],
    ["pangunahing camera", "main camera"],
    ["hindi makita", "not visible"],
    ["hindi kita", "not visible"],
    ["di kita", "not visible"],
    ["paulit-ulit", "repetitive"],
    ["walang galaw", "inactivity"],
    ["side cam", "secondary camera"],
    ["main camera", "main camera"],
    ["nakatigil", "inactivity"],
    ["cellphone", "device usage"],
    ["selpon", "device usage"],
    ["dapat ba", "should"],
    ["pwede ba", "can"],
    ["kamay", "hand"],
    ["palad", "palm"],
    ["gilid", "secondary camera"],
    ["malabo", "blurry"],
    ["madilim", "dark"],
    ["bata", "child"],
    ["wala", "not visible"]
  ];
  var t = " " + String(text || "").toLowerCase().replace(/[^\w\s+\-\/]/g, " ") + " ";
  var matched = false;
  for (var i = 0; i < terms.length; i++) {
    var from = terms[i][0];
    var re = new RegExp("(^|\\s)" + from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=\\s|$)", "g");
    if (re.test(t)) {
      matched = true;
      t = t.replace(re, "$1" + terms[i][1]);
    }
  }
  t = t.replace(/\b(dapat ba|pwede ba|ba)\b/g, " ").replace(/\s+/g, " ").trim();
  if (/\bba\b/i.test(text) && t && t.charAt(t.length - 1) !== "?") t += "?";
  return { en: t, matched: matched };
}

function translateToEn_(text) {
  var src = String(text || "");
  if (!src) return { en: "", pending: false };
  var gloss = normalizeQa_(src);
  if (gloss.matched) return { en: gloss.en, pending: false };
  if (detectLang_(src) === "en") return { en: src, pending: false };
  try {
    var en = LanguageApp.translate(src, "", "en");
    if (!en) throw new Error("empty");
    return { en: preserveGlossary_(src, en), pending: false };
  } catch (e) {
    return { en: "TRANSLATION_PENDING", pending: true };
  }
}

function translateFromEn_(text, lang) {
  try { return LanguageApp.translate(String(text || ""), "en", lang === "tl" ? "tl" : lang); } catch (e) { return ""; }
}

function disputeDue_(submitted) {
  if (!submitted) return "";
  var d = new Date(submitted);
  if (isNaN(d.getTime())) return "";
  return Utilities.formatDate(new Date(d.getTime() + 12 * 3600000), TZ, "yyyy-MM-dd'T'HH:mm:ss") + "+08:00";
}

function cutoffDate_() {
  var now = new Date();
  var y = Number(Utilities.formatDate(now, TZ, "yyyy"));
  var m = Number(Utilities.formatDate(now, TZ, "MM"));
  var day = Number(Utilities.formatDate(now, TZ, "dd"));
  var last = new Date(y, m, 0).getDate();
  var cut = day <= 15 ? 15 : (last >= 30 ? 30 : last);
  if (day > cut) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    cut = 15;
  }
  return y + "-" + ("0" + m).slice(-2) + "-" + ("0" + cut).slice(-2);
}

function aiEnabled_() {
  if (String(prop_("AI_ENABLED", "false")).toLowerCase() !== "true") return false;
  if (!prop_("GEMINI_API_KEY", "")) return false;
  var pause = CacheService.getScriptCache().get("ai-pause");
  return !pause;
}

function classifyTab_(title) {
  var t = String(title || "").toLowerCase();
  if (t.indexOf("workspace") >= 0) return { scope: "workspace", lanes: [], status: "separate" };
  if (t.indexOf("bakugo") >= 0) return { scope: "lane", lanes: ["Bakugo"], status: "ok" };
  if (t.indexOf("home external") >= 0) return { scope: "lane", lanes: ["Home External"], status: "ok" };
  if (t.indexOf("ego") >= 0) return { scope: "lane", lanes: ["Ego Exo"], status: "ok" };
  if (t.indexOf("mono") >= 0 || t.indexOf("multicam") >= 0 || t.indexOf("insta") >= 0) return { scope: "lane", lanes: ["Mono", "Multicam", "Business CWC"], status: "ok" };
  if (t.indexOf("business") >= 0) return { scope: "business", lanes: ["Mono", "Multicam", "Business CWC", "Ego Exo"], status: "ok" };
  if (t.indexOf("p0 hard") >= 0) return { scope: "shared", lanes: LANES.slice(), status: "ok" };
  if (t.indexOf("daily") >= 0 || t.indexOf("workflow") >= 0 || t.indexOf("sop") >= 0 || t.indexOf("faq") >= 0 || t.indexOf("change log") >= 0 || t.indexOf("operational") >= 0) {
    return { scope: "shared", lanes: LANES.slice(), status: "ok" };
  }
  if (t.indexOf("home tasks") >= 0 || /^h\d/.test(t) || t.indexOf("commercial") >= 0 || /^c\d/.test(t) || t.indexOf("category index") >= 0) {
    return { scope: "lane", lanes: ["Bakugo", "Home External"], status: "ok" };
  }
  return { scope: "unclassified", lanes: [], status: "Needs Review" };
}

function readBody_(body) {
  var texts = [];
  if (!body || !body.getNumChildren) return "";
  var n = body.getNumChildren();
  for (var i = 0; i < n; i++) {
    try {
      var child = body.getChild(i);
      var type = child.getType();
      if (type === DocumentApp.ElementType.TABLE) {
        var table = child.asTable();
        for (var r = 0; r < table.getNumRows(); r++) {
          var row = table.getRow(r);
          var cells = [];
          for (var c = 0; c < row.getNumCells(); c++) cells.push(row.getCell(c).getText());
          texts.push(cells.join(" | "));
        }
      } else if (child.asText) {
        var tx = child.asText().getText();
        if (tx) texts.push(tx);
      } else if (child.getText) {
        var plain = child.getText();
        if (plain) texts.push(plain);
      }
    } catch (childErr) {
      console.error("readBody_ child failed: " + childErr.message);
    }
  }
  return texts.join("\n");
}

function walkTabs_(tabs, acc) {
  if (!tabs) return;
  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i];
    var title = "";
    try {
      title = tab.getTitle();
      var text = "";
      try {
        text = readBody_(tab.asDocumentTab().getBody());
      } catch (bodyErr) {
        console.error("walkTabs_ body failed for " + title + ": " + bodyErr.message);
      }
      acc.push({ title: title, text: text });
      var kids = [];
      try { kids = tab.getChildTabs ? tab.getChildTabs() : []; } catch (kidErr) { kids = []; }
      walkTabs_(kids, acc);
    } catch (tabErr) {
      console.error("walkTabs_ failed for " + title + ": " + tabErr.message);
    }
  }
}

function chunkText_(title, text, classif) {
  var parts = String(text || "").split(/\n{2,}/);
  var chunks = [];
  var buf = "";
  for (var i = 0; i < parts.length; i++) {
    if ((buf + "\n\n" + parts[i]).length > 1200 && buf) {
      chunks.push({ tab: title, section: title, text: buf, lanes: classif.lanes, scope: classif.scope, status: classif.status });
      buf = parts[i];
    } else buf = buf ? buf + "\n\n" + parts[i] : parts[i];
  }
  if (buf) chunks.push({ tab: title, section: title, text: buf, lanes: classif.lanes, scope: classif.scope, status: classif.status });
  return chunks;
}

function extractP0_(tabs) {
  var p0 = {};
  LANES.forEach(function (l) { p0[l] = ["General"]; });
  tabs.forEach(function (tab) {
    var classif = classifyTab_(tab.title);
    var lines = String(tab.text || "").split("\n");
    lines.forEach(function (line) {
      var cells = line.split("|").map(function (s) { return s.trim(); });
      if (cells.length >= 1 && cells[0] && cells[0].length < 60 && !/^p0$/i.test(cells[0]) && !/^code$/i.test(cells[0]) && !/^issue$/i.test(cells[0])) {
        if (/p0|reject|dropdown|classification/i.test(tab.title + " " + tab.text.slice(0, 400)) || classif.scope === "lane" || classif.scope === "business") {
          classif.lanes.forEach(function (lane) {
            if (p0[lane] && p0[lane].indexOf(cells[0]) < 0 && cells[0] !== "—" && !/^\d+$/.test(cells[0])) p0[lane].push(cells[0]);
          });
        }
      }
    });
  });
  return p0;
}

function failStep_(step, ex) {
  var msg = "guideline refresh failed: " + step + ": " + (ex && ex.message ? ex.message : ex) + " " + (ex && ex.stack ? ex.stack : "");
  console.error(msg);
  return msg;
}

function loadGuidelines_(force) {
  var cache = CacheService.getScriptCache();
  var props = props_();
  var docId = prop_("GUIDELINES_DOC_ID", "18jQJr6w84YAxBZEJSzMGh3NtG8Ge02wO__PSzWnTTa4");
  var checked = Number(cache.get("guide-checked") || 0);
  if (!force && checked && Date.now() - checked < 10 * 60 * 1000) {
    var cached = readChunkCache_(cache);
    if (cached) return cached;
  }
  var modified = String(Date.now());
  try {
    var file = DriveApp.getFileById(docId);
    modified = String(file.getLastUpdated().getTime());
    var prev = props.getProperty("GUIDE_MODIFIED") || "";
    if (!force && prev === modified) {
      var again = readChunkCache_(cache);
      if (again) {
        cache.put("guide-checked", String(Date.now()), 600);
        return again;
      }
    }
  } catch (driveErr) {
    failStep_("DriveApp.getFileById", driveErr);
  }
  var doc;
  try {
    doc = DocumentApp.openById(docId);
  } catch (openErr) {
    failStep_("DocumentApp.openById", openErr);
    var cachedFail = readChunkCache_(cache);
    if (cachedFail) { cachedFail.cached = true; return cachedFail; }
    return { version: "unavailable", chunks: [], p0: defaultP0_(), cached: true };
  }
  var tabs = [];
  try {
    if (doc.getTabs) walkTabs_(doc.getTabs(), tabs);
    else tabs.push({ title: doc.getName(), text: readBody_(doc.getBody()) });
  } catch (walkErr) {
    failStep_("walkTabs_", walkErr);
  }
  var chunks = [];
  try {
    tabs.forEach(function (tab) {
      chunks = chunks.concat(chunkText_(tab.title, tab.text, classifyTab_(tab.title)));
    });
  } catch (chunkErr) {
    failStep_("chunking", chunkErr);
  }
  var payload = { version: modified, chunks: chunks, p0: defaultP0_(), cached: false };
  try { payload.p0 = extractP0_(tabs); } catch (p0Err) { failStep_("chunking", p0Err); }
  try { writeChunkCache_(cache, payload); } catch (cacheErr) { failStep_("writeChunkCache_", cacheErr); }
  try { props.setProperty("GUIDE_MODIFIED", modified); } catch (modErr) { failStep_("props.setProperty", modErr); }
  try {
    props.setProperty("GUIDE_SNAPSHOT", JSON.stringify({ version: modified, tabCount: tabs.length }));
  } catch (snapErr) { failStep_("props.setProperty", snapErr); }
  try { cache.put("guide-checked", String(Date.now()), 600); } catch (checkErr) { failStep_("writeChunkCache_", checkErr); }
  try { saveSnapshot_(payload, tabs); } catch (saveErr) { failStep_("saveSnapshot_", saveErr); }
  return payload;
}

function diagnose() {
  var lines = [];
  function note(step, ok, detail) {
    var line = (ok ? "PASS" : "FAIL") + " " + step + (detail ? " — " + detail : "");
    lines.push(line);
    console.log(line);
  }
  var docId = prop_("GUIDELINES_DOC_ID", "18jQJr6w84YAxBZEJSzMGh3NtG8Ge02wO__PSzWnTTa4");
  try {
    DriveApp.getFileById(docId).getLastUpdated();
    note("DriveApp.getFileById", true, "file opened");
  } catch (e) {
    note("DriveApp.getFileById", false, e.message);
  }
  var doc = null;
  try {
    doc = DocumentApp.openById(docId);
    note("DocumentApp.openById", true, "doc opened");
  } catch (e2) {
    note("DocumentApp.openById", false, e2.message);
  }
  var tabs = [];
  try {
    if (doc && doc.getTabs) walkTabs_(doc.getTabs(), tabs);
    else if (doc) tabs.push({ title: doc.getName(), text: readBody_(doc.getBody()) });
    note("walkTabs_", tabs.length > 0, tabs.length + " tabs: " + tabs.map(function (t) { return t.title; }).join(", "));
  } catch (e3) {
    note("walkTabs_", false, e3.message);
  }
  var chunks = [];
  try {
    tabs.forEach(function (tab) {
      chunks = chunks.concat(chunkText_(tab.title, tab.text, classifyTab_(tab.title)));
    });
    note("chunking", chunks.length > 0, chunks.length + " chunks");
  } catch (e4) {
    note("chunking", false, e4.message);
  }
  try {
    writeChunkCache_(CacheService.getScriptCache(), { version: "diagnose", chunks: chunks, p0: defaultP0_() });
    note("writeChunkCache_", true, "cache written");
  } catch (e5) {
    note("writeChunkCache_", false, e5.message);
  }
  try {
    props_().setProperty("GUIDE_SNAPSHOT", JSON.stringify({ version: "diagnose", tabCount: tabs.length }));
    note("props.setProperty", true, "snapshot metadata stored");
  } catch (e6) {
    note("props.setProperty", false, e6.message);
  }
  try {
    saveSnapshot_({ version: "diagnose", chunks: chunks }, tabs);
    note("saveSnapshot_", true, prop_("BRAIN_FOLDER_ID", "") ? "snapshot saved" : "skipped, no folder");
  } catch (e7) {
    note("saveSnapshot_", false, e7.message);
  }
  var summary = { ok: lines.every(function (l) { return l.indexOf("PASS") === 0; }), tabCount: tabs.length, chunkCount: chunks.length, steps: lines };
  console.log("diagnose tabs=" + tabs.length + " chunks=" + chunks.length);
  return summary;
}

function defaultP0_() {
  var p0 = {};
  LANES.forEach(function (l) { p0[l] = ["General"]; });
  return p0;
}

function writeChunkCache_(cache, payload) {
  var raw = JSON.stringify({ version: payload.version, chunks: payload.chunks, p0: payload.p0, cached: false });
  var size = 90000;
  var n = Math.ceil(raw.length / size) || 1;
  var bag = { "guide-n": String(n) };
  for (var i = 0; i < n; i++) bag["guide-" + i] = raw.slice(i * size, (i + 1) * size);
  if (cache.putAll) cache.putAll(bag, 21600);
  else {
    cache.put("guide-n", String(n), 21600);
    for (var j = 0; j < n; j++) cache.put("guide-" + j, bag["guide-" + j], 21600);
  }
}

function readChunkCache_(cache) {
  var n = Number(cache.get("guide-n") || 0);
  if (!n) return null;
  var raw = "";
  for (var i = 0; i < n; i++) {
    var part = cache.get("guide-" + i);
    if (part == null) return null;
    raw += part;
  }
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function saveSnapshot_(payload, tabs) {
  var folderId = prop_("BRAIN_FOLDER_ID", "");
  if (!folderId) return;
  try {
    var folder = DriveApp.getFolderById(folderId);
    var name = "guidelines-snapshot-" + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd-HHmm");
    folder.createFile(name + ".json", JSON.stringify({ version: payload.version, tabs: tabs.map(function (t) { return t.title; }), chunks: payload.chunks.length }), MimeType.PLAIN_TEXT);
  } catch (e) {
    console.error("saveSnapshot_ failed: " + e.message);
  }
}

function tokenize_(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9+\.]+/g, " ").split(/\s+/).filter(function (w) { return w.length > 1; });
}

function filterChunks_(chunks, lane, question, disputeType) {
  var q = String(question || "").toLowerCase();
  var home = /home/i.test(disputeType || "") || lane === "Bakugo" || lane === "Home External";
  return (chunks || []).filter(function (ch) {
    if (ch.status === "Needs Review") return false;
    if (ch.scope === "workspace") return false;
    if (ch.scope === "shared") return true;
    if (home) return (ch.lanes || []).indexOf("Bakugo") >= 0 || (ch.lanes || []).indexOf("Home External") >= 0;
    return (ch.lanes || []).indexOf(lane) >= 0;
  });
}

function bm25_(chunks, query, p0) {
  var qTokens = tokenize_(query + " " + (p0 || ""));
  var docs = chunks.map(function (ch) { return tokenize_(ch.tab + " " + ch.text); });
  var N = docs.length || 1;
  var df = {};
  docs.forEach(function (toks) {
    var seen = {};
    toks.forEach(function (t) { if (!seen[t]) { df[t] = (df[t] || 0) + 1; seen[t] = 1; } });
  });
  var avg = docs.reduce(function (s, d) { return s + d.length; }, 0) / N;
  var k1 = 1.2, b = 0.75;
  var scored = chunks.map(function (ch, i) {
    var toks = docs[i];
    var tf = {};
    toks.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
    var score = 0;
    qTokens.forEach(function (qt) {
      var f = tf[qt] || 0;
      if (!f) return;
      var idf = Math.log(1 + (N - (df[qt] || 0) + 0.5) / ((df[qt] || 0) + 0.5));
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * toks.length / (avg || 1)));
    });
    if (p0 && p0 !== "General" && String(ch.text).toLowerCase().indexOf(String(p0).toLowerCase()) >= 0) score += 2.5;
    var codes = String(query).match(/\b[HC]\d+(?:\.\d+)?\b/gi) || [];
    codes.forEach(function (code) { if (String(ch.text).toUpperCase().indexOf(code.toUpperCase()) >= 0) score += 3; });
    return { chunk: ch, score: score };
  });
  scored.sort(function (a, b) { return b.score - a.score; });
  return scored;
}

function verdictFrom_(text) {
  var t = String(text || "").toLowerCase();
  if (/submitter right|submitter is right/.test(t)) return "Submitter Right";
  if (/autoqa correct|autoqa is right|autoqa right/.test(t)) return "AutoQA Correct";
  return "Guideline match";
}

function clarifyFor_(question, p0, follow) {
  if (follow) return "";
  var q = String(question || "").toLowerCase();
  if (/wrist|palm/i.test(p0) && !/(palm|wrist|hand|kamay)/.test(q)) return "Was the palm visible at all in the wrist cam?";
  if (/children in frame/i.test(p0) && !/(child|kid|bata|baby|timestamp)/.test(q) && q.split(/\s+/).length < 6) return "Was a child visible in the frame?";
  return "";
}

function generateAnswer_(questionEn, lane, p0, req, disputeType) {
  var guide = loadGuidelines_(false);
  var filtered = filterChunks_(guide.chunks, lane, questionEn, disputeType);
  var follow = !!(req && req.follow_up);
  var scene = String((req && req.scene) || "");
  var query = ((follow && scene) ? scene + " " : "") + questionEn + " " + (p0 && p0.indexOf("All reasons") < 0 ? p0 : "");
  if (follow && req.prior_answer) query += " " + String(req.prior_answer).slice(0, 220);
  var clarify = clarifyFor_(follow ? scene : questionEn, p0, follow);
  if (/bad angle/i.test(p0) && /(secondary|side|second)\s*cam/i.test(query)) {
    var tableHit = null;
    for (var bi = 0; bi < filtered.length; bi++) {
      var blob = String(filtered[bi].text + " " + filtered[bi].tab);
      if (/bad angle/i.test(blob) && /main cam/i.test(blob)) { tableHit = filtered[bi]; break; }
    }
    if (!tableHit) {
      for (var bj = 0; bj < filtered.length; bj++) {
        if (/bad angle/i.test(filtered[bj].text + " " + filtered[bj].tab)) { tableHit = filtered[bj]; break; }
      }
    }
    var cite = tableHit ? tableHit.tab + " · " + tableHit.section : "Business P0 dropdown table · Bad Angle";
    var excerptHit = tableHit ? tableHit.text.replace(/\s+/g, " ").slice(0, 180) : "P0 Bad Angle maps to QA tag Main Cam Bad Angle. Side Camera Unusable is a separate P0.";
    return {
      answer_en: "Bad Angle applies to the main camera only, so a hand not visible on the secondary camera is not Bad Angle by itself. Check whether the side camera is unusable, which would be Side Camera Unusable, or whether it is the wrist cam palm, which would be Wrist Palm Not Visible. If the main camera angle is fine, Bad Angle does not hold, so Submitter Right for that P0. Name the affected camera in the notes. " + excerptHit + " Source: " + cite + ". Is the main camera angle okay?",
      confidence: tableHit ? "High" : "Medium",
      confidence_score: tableHit ? 0.9 : 0.6,
      answer_mode: "retrieval",
      citations: [cite],
      version: guide.version
    };
  }
  var ranked = bm25_(filtered, query, p0 && p0.indexOf("All reasons") < 0 ? p0 : "");
  if (p0 && p0.indexOf("All reasons") < 0) {
    ranked.forEach(function (r) {
      if (String(r.chunk.text + " " + r.chunk.tab).toLowerCase().indexOf(String(p0).toLowerCase()) >= 0) r.score += 3;
    });
    ranked.sort(function (a, b) { return b.score - a.score; });
  }
  var top = ranked.filter(function (r) { return r.score > 0.4; }).slice(0, 2);
  if (aiEnabled_() && top.length) {
    var gem = callGemini_(questionEn, lane, p0, top, req);
    if (gem) return gem;
  }
  var best = ranked[0];
  var closest = best && best.chunk ? best.chunk : null;
  if (clarify && (!best || best.score < 4)) {
    return {
      answer_en: clarify,
      confidence: "Low",
      confidence_score: 0.3,
      answer_mode: "clarify",
      citations: closest ? [closest.tab + " · " + closest.section] : [],
      version: guide.version
    };
  }
  if (!best || best.score < 1.5) {
    var closeText = closest ? closest.text.replace(/\s+/g, " ").slice(0, 240) : "";
    return {
      answer_en: "No exact rule in the guidelines for this scene." + (closeText ? " Closest rule: " + closeText + " (" + closest.tab + " · " + closest.section + ")." : "") + " Do you want me to log a ticket?",
      confidence: "Low",
      confidence_score: 0.15,
      answer_mode: guide.cached ? "fallback" : "unresolved",
      citations: closest ? [closest.tab + " · " + closest.section] : [],
      version: guide.version
    };
  }
  var excerpt = best.chunk.text.replace(/\s+/g, " ").slice(0, 180);
  var conf = best.score > 4 ? "High" : (best.score > 1.5 ? "Medium" : "Low");
  var prefix = guide.cached ? "Using a cached guideline version. " : "";
  var policy = "";
  if (lane === "Ego Exo") policy = "The guideline says do not review Ego Exo yet. ";
  else if (/home/i.test(disputeType || "") || lane === "Bakugo" || lane === "Home External") policy = "Home External reviews only the disputed P0 and ignores other violations. ";
  else policy = "Business review adds every other applicable P0. ";
  var lead = follow ? "Same scene. " : "";
  if (follow && /\b(are you sure|bakit|why)\b/i.test(questionEn) && req.prior_answer) {
    return {
      answer_en: "Yes, based on the same guideline. " + String(req.prior_answer).slice(0, 220),
      confidence: conf,
      confidence_score: Math.min(0.95, best.score / 8),
      answer_mode: "retrieval",
      citations: [best.chunk.tab + " · " + best.chunk.section],
      version: guide.version
    };
  }
  return {
    answer_en: prefix + lead + policy + verdictFrom_(best.chunk.text) + ". " + excerpt + " Source: " + best.chunk.tab + " · " + best.chunk.section + ". Want to push on that?",
    confidence: conf,
    confidence_score: Math.min(0.95, best.score / 8),
    answer_mode: "retrieval",
    citations: [best.chunk.tab + " · " + best.chunk.section],
    version: guide.version
  };
}

function callGemini_(questionEn, lane, p0, top, req) {
  var key = prop_("GEMINI_API_KEY", "");
  var model = prop_("GEMINI_MODEL", "gemini-2.0-flash-lite");
  var chunks = top.map(function (r, i) { return { id: i + 1, tab: r.chunk.tab, text: r.chunk.text.slice(0, 900) }; });
  var prompt = {
    contents: [{
      role: "user",
      parts: [{
        text: "You are a senior QA teammate. Answer only from the supplied guideline chunks. Do not invent a rule. If the scene is ambiguous, ask one short clarifying question. If nothing matches, say No exact rule in the guidelines for this scene and give the closest chunk. Keep the reply short: verdict direction, the rule, then invite a follow-up. Return JSON only with keys answer_en, citations, confidence, needs_clarification, clarifying_question. citations must be tab names from the chunks. Limit answer_en to 80 words. Lane: " + lane + ". P0: " + p0 + ". Scene: " + String((req && req.scene) || "") + ". Follow-up: " + (!!(req && req.follow_up)) + ". History: " + JSON.stringify((req && req.history) || []).slice(0, 1500) + ". Question: " + questionEn + ". Chunks: " + JSON.stringify(chunks)
      }]
    }]
  };
  try {
    var res = UrlFetchApp.fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "post",
      contentType: "application/json",
      headers: { "x-goog-api-key": key },
      payload: JSON.stringify(prompt),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code === 401 || code === 403) {
      console.error("Gemini auth failed");
      return null;
    }
    if (code === 429 || code === 503) {
      CacheService.getScriptCache().put("ai-pause", "1", 900);
      return null;
    }
    if (code >= 400) return null;
    var body = JSON.parse(res.getContentText());
    var text = body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts[0].text;
    var parsed = parseGeminiJson_(text);
    if (!parsed) {
      var retry = UrlFetchApp.fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
        method: "post",
        contentType: "application/json",
        headers: { "x-goog-api-key": key },
        payload: JSON.stringify(prompt),
        muteHttpExceptions: true
      });
      parsed = parseGeminiJson_(JSON.parse(retry.getContentText()).candidates[0].content.parts[0].text);
    }
    if (!parsed) return null;
    var allowed = {};
    chunks.forEach(function (c) { allowed[c.tab] = true; });
    var cites = (parsed.citations || []).filter(function (c) { return allowed[c] || String(c).length < 80; });
    return {
      answer_en: String(parsed.answer_en || "").slice(0, 1400),
      confidence: parsed.confidence || "Medium",
      confidence_score: 0.7,
      answer_mode: "gemini",
      citations: cites,
      version: ""
    };
  } catch (e) {
    return null;
  }
}

function parseGeminiJson_(text) {
  if (!text) return null;
  var m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

/* Test helpers: used by Node mocks. Harmless in Apps Script. */
function _test() {
  return {
    literal: literal_,
    cutoffDate: cutoffDate_,
    disputeDue: disputeDue_,
    classifyTab: classifyTab_,
    classifyInstruction: classifyInstruction_,
    filterChunks: filterChunks_,
    detectLang: detectLang_,
    bm25: bm25_,
    translateToEn: translateToEn_,
    normalizeQa: normalizeQa_,
    diagnose: diagnose,
    geminiDefault: function () { return prop_("GEMINI_MODEL", "gemini-2.0-flash-lite"); }
  };
}
