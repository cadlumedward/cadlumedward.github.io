(function (root) {
  var SESS_KEY = "autoqa.nexus.demo.sessions";
  var CODE_KEY = "autoqa.nexus.demo.codes";

  function storageGet(key) {
    try { return JSON.parse(root.localStorage.getItem(key) || "{}"); } catch (e) { return {}; }
  }
  function storageSet(key, value) {
    try { root.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var store = {
    questions: [],
    tickets: [],
    instructions: [],
    conversation: [],
    sessions: storageGet(SESS_KEY),
    codes: storageGet(CODE_KEY),
    seq: { q: 0, t: 0, i: 0, e: 0 }
  };

  function persistAuth() {
    storageSet(SESS_KEY, store.sessions);
    storageSet(CODE_KEY, store.codes);
  }

  var TL = {
    "kailangan ba ng timestamp": "do I need a timestamp",
    "kailangan ko ba ng timestamp": "do I need a timestamp",
    "ano ang gagawin ko": "what should I do",
    "paano i-review": "how do I review this",
    "may bata sa frame": "there is a child in the frame",
    "tama ba ang reject": "was the reject correct"
  };

  function pad(n, w) {
    var s = String(n);
    while (s.length < w) s = "0" + s;
    return s;
  }
  function id(kind, prefix) {
    store.seq[kind] += 1;
    return prefix + pad(store.seq[kind], 6);
  }
  function nowPh() {
    var d = new Date();
    var utc = d.getTime() + d.getTimezoneOffset() * 60000;
    var ph = new Date(utc + 8 * 3600000);
    var iso = ph.toISOString().replace("Z", "");
    return iso.slice(0, 19) + "+08:00";
  }
  var QA_TERMS = [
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
    ["wala", "not visible"],
    ["main", "main camera"]
  ];

  function normalizeQa(text) {
    var t = " " + String(text || "").toLowerCase().replace(/[^\w\s+\-\/]/g, " ") + " ";
    var matched = false;
    for (var i = 0; i < QA_TERMS.length; i++) {
      var from = QA_TERMS[i][0];
      var re = from === "main"
        ? /(^|\s)main(?!\s+camera)(?=\s|$)/g
        : new RegExp("(^|\\s)" + from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=\\s|$)", "g");
      if (re.test(t)) {
        matched = true;
        t = t.replace(re, "$1" + QA_TERMS[i][1]);
      }
    }
    t = t.replace(/\b(dapat ba|pwede ba|ba)\b/g, " ").replace(/\s+/g, " ").trim();
    if (/\b(ba|should|can)\b/i.test(text) && t && !/\?$/.test(t)) t += "?";
    return { en: t, matched: matched };
  }

  function translate(text) {
    var key = String(text || "").toLowerCase().replace(/[?!.]/g, "").trim();
    if (TL[key]) return { en: TL[key], pending: false };
    var norm = normalizeQa(text);
    if (norm.matched) return { en: norm.en, pending: false };
    if (root.AutoQAParse.detectLanguage(text) === "en") return { en: text, pending: false };
    var swapped = key
      .replace(/\bkailangan\b/g, "need")
      .replace(/\bng timestamp\b/g, "a timestamp")
      .replace(/\bba\b/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (swapped && swapped !== key) return { en: swapped, pending: false };
    return { en: "TRANSLATION_PENDING", pending: true };
  }
  function cutoffDate() {
    var d = new Date();
    var utc = d.getTime() + d.getTimezoneOffset() * 60000;
    var ph = new Date(utc + 8 * 3600000);
    var y = ph.getFullYear(), m = ph.getMonth(), day = ph.getDate();
    var last = new Date(y, m + 1, 0).getDate();
    var cutDay = day <= 15 ? 15 : (last >= 30 ? 30 : last);
    if (day > cutDay) {
      m += 1;
      if (m > 11) { m = 0; y += 1; }
      cutDay = 15;
    }
    return y + "-" + pad(m + 1, 2) + "-" + pad(cutDay, 2);
  }

  var DEMO_RULES = [
    { lane: "Multicam", p0: "Children in Frame", tab: "DEMO Multicam notes", section: "Children in Frame", verdict: "AutoQA Correct", text: "Sample rule: if a child is visible in the scene, the AutoQA reject stands. Mark AutoQA Correct and add a timestamp.", keys: ["child", "children", "kid", "timestamp", "visible", "frame"] },
    { lane: "Multicam", p0: "Device Usage", tab: "DEMO Multicam notes", section: "Device Usage", verdict: "AutoQA Correct", text: "Sample rule: a phone or other device in use during the task supports the Device Usage reject.", keys: ["phone", "device", "screen", "tablet"] },
    { lane: "Multicam", p0: "Blurry Lens / Defocus", tab: "DEMO Multicam notes", section: "Blurry Lens / Defocus", verdict: "AutoQA Correct", text: "Sample rule: a blurry or defocused main camera supports the Blurry Lens reject.", keys: ["blurry", "blur", "defocus", "malabo", "lens", "main"] },
    { lane: "Business CWC", p0: "Children in Frame", tab: "DEMO CWC notes", section: "Children in Frame", verdict: "AutoQA Correct", text: "Sample rule: a visible child in a Multicam plus CWC scene keeps the AutoQA reject.", keys: ["child", "children", "kid", "visible"] },
    { lane: "Mono", p0: "Children in Frame", tab: "DEMO Mono notes", section: "Children in Frame", verdict: "AutoQA Correct", text: "Sample rule: if a child is visible on the Mono clip, mark AutoQA Correct and add a timestamp.", keys: ["child", "children", "timestamp", "visible"] },
    { lane: "Ego Exo", p0: "Inactivity and Test Video", tab: "DEMO Ego Exo notes", section: "Inactivity and Test Video", verdict: "Needs review hold", text: "Sample rule: Ego Exo is on hold. Do not review yet. Inactivity notes stay unused until that hold is lifted.", keys: ["inactive", "inactivity", "still", "hold"] },
    { lane: "Bakugo", p0: "Inactivity and Test Video", tab: "DEMO Bakugo notes", section: "Inactivity and Test Video", verdict: "AutoQA Correct", text: "Sample rule: idle with no task supports the disputed inactivity reason only. Ignore other visible violations.", keys: ["idle", "inactive", "inactivity", "no task"] },
    { lane: "Bakugo", p0: "Wrong Task", tab: "DEMO Bakugo notes", section: "Wrong Task", verdict: "Submitter Right", text: "Sample rule: if the scene shows the exact named task, the submitter can be right on a wrong-task dispute.", keys: ["task", "match", "named", "exact", "wrong"] }
  ];

  function scoreRule(rule, lane, p0, qEn) {
    if (rule.lane !== lane) return 0;
    var q = String(qEn || "").toLowerCase();
    var score = 0;
    if (p0 && p0.indexOf("All reasons") < 0 && rule.p0 === p0) score += 2;
    else if (p0 && p0.indexOf("All reasons") >= 0) score += 0.4;
    rule.keys.forEach(function (k) { if (q.indexOf(k) >= 0) score += 1.4; });
    return score;
  }

  function demoAnswer(lane, p0, qEn, disputeType, req) {
    req = req || {};
    var caveat = "";
    if (lane === "Ego Exo") caveat = "The guideline says do not review Ego Exo yet. ";
    else if (/home/i.test(disputeType || "") || lane === "Bakugo") caveat = "Home External reviews only the disputed P0 and ignores other violations. ";
    else caveat = "Business review adds every other applicable P0. ";
    var scene = String(req.scene || "");
    var follow = !!req.follow_up;
    var query = ((follow && scene) ? scene + " " : "") + qEn;
    if (/bad angle/i.test(p0) && /(secondary|side|second)\s*cam|pangalawang camera|\bgilid\b/i.test(query)) {
      return {
        answer_en: "Bad Angle applies to the main camera only, so a hand not visible on the secondary camera is not Bad Angle by itself. Check whether the side camera is unusable, which would be Side Camera Unusable, or whether it is the wrist cam palm, which would be Wrist Palm Not Visible. If the main camera angle is fine, Bad Angle does not hold, so Submitter Right for that P0. Name the affected camera in the notes. Source: Business P0 dropdown table, Dec 22, 2026. Is the main camera angle okay?",
        confidence: "High",
        confidence_score: 0.9,
        answer_mode: "retrieval",
        citations: ["Business P0 dropdown table · Bad Angle"],
        offer_ticket: false
      };
    }
    if (/wrist|palm/i.test(p0) && !/(palm|wrist|hand|kamay)/i.test(follow ? scene : qEn)) {
      return {
        answer_en: "Was the palm visible at all in the wrist cam?",
        confidence: "Low",
        confidence_score: 0.3,
        answer_mode: "clarify",
        citations: [],
        offer_ticket: false
      };
    }
    if (follow && /\b(are you sure|bakit|why)\b/i.test(qEn) && req.prior_answer) {
      return {
        answer_en: "Yes, based on the same sample rule. " + String(req.prior_answer).slice(0, 220),
        confidence: "Medium",
        confidence_score: 0.7,
        answer_mode: "retrieval",
        citations: req.prior_citations || [],
        offer_ticket: false
      };
    }
    var ranked = DEMO_RULES.map(function (rule) {
      return { rule: rule, score: scoreRule(rule, lane, p0, query) };
    }).sort(function (a, b) { return b.score - a.score; });
    var best = ranked[0];
    if (!best || best.score < 2.4) {
      var closest = best && best.rule ? best.rule : DEMO_RULES.filter(function (r) { return r.lane === lane; })[0];
      return {
        answer_en: caveat + "No exact rule in the guidelines for this scene." + (closest ? " Closest sample rule: " + closest.text + " (" + closest.tab + " · " + closest.section + ")." : "") + " Want me to log a ticket?",
        confidence: "Low",
        confidence_score: 0.2,
        answer_mode: "unresolved",
        citations: closest ? [closest.tab + " · " + closest.section] : [],
        offer_ticket: true
      };
    }
    var conf = best.score >= 4.5 ? "High" : "Medium";
    return {
      answer_en: (follow ? "Same scene. " : "") + caveat + best.rule.verdict + ". " + best.rule.text + " Source: " + best.rule.tab + " · " + best.rule.section + ". Want to push on that?",
      confidence: conf,
      confidence_score: Math.min(0.95, best.score / 6),
      answer_mode: "retrieval",
      citations: [best.rule.tab + " · " + best.rule.section],
      offer_ticket: false
    };
  }

  function classifyInstruction(text) {
    var t = String(text || "").toLowerCase();
    var hits = [];
    if (/\b(autoqa|auto qa|dispute qa)\b/.test(t)) hits.push("autoqa-dispute");
    if (/\bworkspace dispute\b/.test(t)) hits.push("workspace-dispute");
    var external = [
      ["budol", "budol"],
      ["rem", "rem"],
      ["rental partner", "rental-partner-ph"],
      ["rich mindset", "rich-mindset-daily"],
      ["same paycheck", "same-paycheck"],
      ["ayessa", "ayessa-kids-prints"],
      ["personal brand", "personal-brand"],
      ["staff dashboard", "staff-dashboards"],
      ["cad nexus", "cad-nexus"]
    ];
    for (var i = 0; i < external.length; i++) {
      if (t.indexOf(external[i][0]) >= 0) hits.push(external[i][1]);
    }
    if (hits.length === 0) return { project_id: "", routing_status: "Needs Clarification", result_en: "Which project is this instruction for?" };
    if (hits.length > 1) return { project_id: hits.join(","), routing_status: "Needs Clarification", result_en: "This names more than one project. Please send one project at a time, or clearly split the instruction." };
    if (hits[0] === "autoqa-dispute") return { project_id: "autoqa-dispute", routing_status: "Proposed", result_en: "Saved as a proposed AutoQA update. Guidelines were not rewritten." };
    if (hits[0] === "workspace-dispute") return { project_id: "workspace-dispute", routing_status: "Routed externally", result_en: "Workspace Dispute is separate. Routed to AI Office. AutoQA brain was not used." };
    return { project_id: hits[0], routing_status: "Routed externally", result_en: "Routed to AI Office for " + hits[0] + ". AutoQA brain was not used." };
  }

  function handle(action, req) {
    req = req || {};
    if (action === "health") {
      return { ok: true, data: { service: "AutoQA Cad Nexus", version: "1.0.0-demo", answer_mode: "demo" } };
    }
    if (action === "requestCode") {
      var email = String(req.email || "").toLowerCase().trim();
      if (!email || email.indexOf("@") < 0) return { ok: true, data: { sent: true, message: "If that email is on the team list, a code was sent." } };
      store.codes[email] = { code: "000000", exp: Date.now() + 600000, attempts: 0 };
      persistAuth();
      return { ok: true, data: { sent: true, demo_code: "000000", message: "DEMO MODE: type 000000 as the one-time code." } };
    }
    if (action === "verifyCode") {
      var em = String(req.email || "").toLowerCase().trim();
      var rec = store.codes[em];
      if (!rec || rec.exp < Date.now() || String(req.code) !== rec.code) {
        if (rec) rec.attempts += 1;
        persistAuth();
        return { ok: false, error: { code: "auth", message: "That code did not match. Please try again." } };
      }
      var role = em.indexOf("owner") >= 0 ? "owner" : "team";
      var token = "demo-" + Math.random().toString(36).slice(2);
      var name = role === "owner" ? "Edward" : "Demo Reviewer";
      store.sessions[token] = { email: em, role: role, display_name: name, exp: Date.now() + 48 * 3600000 };
      persistAuth();
      return { ok: true, data: { session_token: token, display_name: name, role: role, expiry: store.sessions[token].exp } };
    }

    var sess = store.sessions[req.session_token];
    if (!sess || sess.exp < Date.now()) return { ok: false, error: { code: "auth", message: "Please verify again." } };

    if (action === "getConfig") {
      return {
        ok: true,
        data: {
          dispute_types: root.AutoQAParse.DISPUTE_TYPES,
          lanes: root.AutoQAParse.LANES_BY_DISPUTE,
          p0: { business: root.AutoQAParse.P0_BUSINESS, home: root.AutoQAParse.P0_HOME },
          version: "demo"
        }
      };
    }
    if (action === "retrieve") {
      var laneR = req.project_lane || req.lane;
      if (/home/i.test(req.dispute_type || "")) laneR = "Bakugo";
      var qR = String(req.query || "");
      var normR = normalizeQa(qR);
      if (normR.matched) qR = normR.en;
      var rankedR = DEMO_RULES.map(function (rule) {
        return { rule: rule, score: scoreRule(rule, laneR, req.p0_reason || req.p0_lane || "", qR) };
      }).sort(function (a, b) { return b.score - a.score; });
      if (/bad angle/i.test(req.p0_reason || req.p0_lane || "") && /secondary camera|side cam/i.test(qR)) {
        rankedR.unshift({ rule: { tab: "Business P0 dropdown table", section: "Bad Angle", text: "P0 Bad Angle maps to QA tag Main Cam Bad Angle only. Side Camera Unusable is a separate P0. Wrist Palm Not Visible maps to Wrist Cam Obstructed/Missing/Bad Angle. Name the affected camera in notes." }, score: 9 });
      }
      return { ok: true, data: { chunks: rankedR.slice(0, 4).map(function (r) { return { tab: r.rule.tab, section: r.rule.section, text: r.rule.text, score: r.score }; }) } };
    }
    if (action === "ask") {
      var q = String(req.question || "").slice(0, 2000);
      var lang = req.original_language || root.AutoQAParse.detectLanguage(q, req.recognition_locale);
      var tr = translate(q);
      if (/workspace/i.test(req.dispute_type || "") || /workspace dispute/i.test(q)) {
        return { ok: false, error: { code: "input", message: "Workspace Dispute is not available yet." } };
      }
      var lane = req.project_lane || req.lane;
      if (/home/i.test(req.dispute_type || "")) lane = "Bakugo";
      var ans = req.client_answer ? { answer_en: String(req.client_answer), confidence: "Medium", confidence_score: 0.7, answer_mode: "realtime", citations: req.client_citations || [], offer_ticket: false } : demoAnswer(lane, req.p0_reason || req.p0_lane || "All reasons / not sure", tr.pending ? q : tr.en, req.dispute_type, req);
      var qid = id("q", "AD-Q-");
      var row = {
        question_id: qid,
        timestamp_ph: nowPh(),
        session_id: sess.email,
        request_id: req.request_id,
        asker: sess.display_name,
        project: "AutoQA Dispute",
        project_lane: lane,
        p0_lane: req.p0_reason || req.p0_lane || "All reasons / not sure",
        dispute_type: req.dispute_type || "",
        lane: req.lane || "",
        p0_reason: req.p0_reason || req.p0_lane || "",
        original_language: lang,
        original_question: q,
        question_en: tr.en,
        answer_en: ans.answer_en,
        answer_spoken: ans.answer_en,
        spoken_language: "en",
        confidence: ans.confidence,
        confidence_score: ans.confidence_score,
        answer_mode: ans.answer_mode,
        source_citations: (ans.citations || []).join(" | "),
        guidelines_version: "demo",
        audit_status: tr.pending ? "Needs Review" : "Pending",
        related_ticket_id: "",
        episode_id: req.episode_id || "",
        dispute_submitted_at: req.dispute_submitted_at || "",
        dispute_due_at: "",
        cutoff_date: cutoffDate(),
        is_test: "true"
      };
      store.questions.push(row);
      store.conversation.push({
        event_id: id("e", "AD-E-"),
        event_type: req.follow_up ? "follow_up" : "scene",
        text: q,
        assistant_reply_en: ans.answer_en
      });
      return {
        ok: true,
        data: {
          question_id: qid,
          question_en: tr.en,
          answer_en: ans.answer_en,
          answer_spoken: ans.answer_en,
          spoken_language: "en",
          confidence: ans.confidence,
          citations: ans.citations,
          guideline_version: "demo",
          saved: true,
          offer_ticket: ans.offer_ticket,
          original_language: lang,
          log: row
        }
      };
    }
    if (action === "createTicket") {
      var tid = id("t", "AD-T-");
      var type = req.ticket_type || "Issue";
      var ticket = {
        ticket_id: tid,
        timestamp_ph: nowPh(),
        ticket_type: type,
        description: req.description,
        status: "Open",
        project_lane: req.project_lane,
        p0_lane: req.p0_lane,
        saved: true
      };
      store.tickets.push(ticket);
      return { ok: true, data: { ticket_id: tid, saved: true, status: "Open" } };
    }
    if (action === "myTickets") {
      return { ok: true, data: { tickets: store.tickets.slice(-10) } };
    }
    if (action === "logEvent") {
      store.conversation.push({ event_id: id("e", "AD-E-"), event_type: req.event_type, text: req.original_text });
      return { ok: true, data: { saved: true } };
    }
    if (action === "routeInstruction") {
      if (sess.role !== "owner") return { ok: false, error: { code: "forbidden", message: "Only the owner can send instructions." } };
      var routed = classifyInstruction(req.instruction);
      var iid = id("i", "AD-I-");
      store.instructions.push({ instruction_id: iid, instruction: req.instruction, routed: routed });
      return { ok: true, data: { instruction_id: iid, saved: true, project_id: routed.project_id, routing_status: routed.routing_status, result_en: routed.result_en } };
    }
    return { ok: false, error: { code: "unknown", message: "Unknown action" } };
  }

  root.AutoQADemo = { handle: handle, store: store, classifyInstruction: classifyInstruction, translate: translate, normalizeQa: normalizeQa };
})(typeof window !== "undefined" ? window : globalThis);
