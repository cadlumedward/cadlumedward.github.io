(function (root) {
  var store = {
    questions: [],
    tickets: [],
    instructions: [],
    conversation: [],
    sessions: {},
    codes: {},
    seq: { q: 0, t: 0, i: 0, e: 0 }
  };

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
  function translate(text) {
    var key = String(text || "").toLowerCase().replace(/[?!.]/g, "").trim();
    if (TL[key]) return { en: TL[key], pending: false };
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

  function demoAnswer(lane, p0, qEn) {
    var caveat = "";
    if (lane === "Ego Exo") {
      caveat = "The guideline says do not review Ego Exo yet. ";
    }
    var low = /unknown|not sure|asdf|xyzzy/i.test(qEn);
    if (low) {
      return {
        answer_en: "The draft guidelines do not settle this. Please escalate to the team leader. Do you want me to create a ticket?",
        confidence: "Low",
        confidence_score: 0.2,
        answer_mode: "unresolved",
        citations: [],
        offer_ticket: true
      };
    }
    return {
      answer_en: caveat + "DEMO answer for " + lane + " / " + p0 + ". I cannot see the video, so this is not a verdict for a specific episode. Live guideline retrieval starts after the Apps Script backend is connected. You asked: " + qEn,
      confidence: "Medium",
      confidence_score: 0.55,
      answer_mode: "fallback",
      citations: ["DEMO · sample only"],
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
      return { ok: true, data: { sent: true, demo_code: "000000", message: "DEMO MODE: type 000000 as the one-time code." } };
    }
    if (action === "verifyCode") {
      var em = String(req.email || "").toLowerCase().trim();
      var rec = store.codes[em];
      if (!rec || rec.exp < Date.now() || String(req.code) !== rec.code) {
        if (rec) rec.attempts += 1;
        return { ok: false, error: { code: "auth", message: "That code did not match. Please try again." } };
      }
      var role = em.indexOf("owner") >= 0 ? "owner" : "team";
      var token = "demo-" + Math.random().toString(36).slice(2);
      var name = role === "owner" ? "Edward" : "Demo Reviewer";
      store.sessions[token] = { email: em, role: role, display_name: name, exp: Date.now() + 48 * 3600000 };
      return { ok: true, data: { session_token: token, display_name: name, role: role, expiry: store.sessions[token].exp } };
    }

    var sess = store.sessions[req.session_token];
    if (!sess || sess.exp < Date.now()) return { ok: false, error: { code: "auth", message: "Please verify again." } };

    if (action === "getConfig") {
      return {
        ok: true,
        data: {
          lanes: ["Multicam", "Business CWC", "Mono", "Ego Exo", "Home External", "Bakugo"],
          p0: root.AutoQAParse.P0_BY_LANE,
          version: "demo"
        }
      };
    }
    if (action === "ask") {
      var q = String(req.question || "").slice(0, 2000);
      var lang = req.original_language || root.AutoQAParse.detectLanguage(q, req.recognition_locale);
      var tr = translate(q);
      var ans = demoAnswer(req.project_lane, req.p0_lane || "General", tr.pending ? q : tr.en);
      var qid = id("q", "AD-Q-");
      var row = {
        question_id: qid,
        timestamp_ph: nowPh(),
        session_id: sess.email,
        request_id: req.request_id,
        asker: sess.display_name,
        project: "AutoQA Dispute",
        project_lane: req.project_lane,
        p0_lane: req.p0_lane || "General",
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

  root.AutoQADemo = { handle: handle, store: store, classifyInstruction: classifyInstruction, translate: translate };
})(typeof window !== "undefined" ? window : globalThis);
