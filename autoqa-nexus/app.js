(function () {
  var NS = "autoqa.nexus.";
  var state = "BOOT";
  var inputState = "BOOT";
  var session = loadSession();
  var captions = document.getElementById("captions");
  var interimEl = document.getElementById("interim");
  var statusEl = document.getElementById("status");
  var laneLine = document.getElementById("laneLine");
  var typeField = document.getElementById("typeField");
  var typeHint = document.getElementById("typeHint");
  var mic = document.getElementById("mic");
  var permHint = document.getElementById("permHint");
  var lanePick = document.getElementById("lanePick");
  var disputeTypeEl = document.getElementById("disputeType");
  var laneSelectEl = document.getElementById("laneSelect");
  var p0LaneEl = document.getElementById("p0Lane");
  var recogLangEl = document.getElementById("recogLang");
  var demoBanner = document.getElementById("demoBanner");
  var lastSpoken = "";
  var speakLang = "en";
  var silentCycles = 0;
  var silenceTimer = 0;
  var pendingQuestion = "";
  var ticketDraft = null;
  var awaitingConfirm = "";
  var lastActivity = Date.now();
  var authEmail = "";
  var woken = false;
  var idle = false;
  var TEST = /(?:\?|&)test=1(?:&|$)/.test(location.search);
  var micDenied = false;
  var lastAnswerEn = "";
  var followUpSpoken = false;
  if (!session.turns) session.turns = [];

  function loadSession() {
    try { return JSON.parse(sessionStorage.getItem(NS + "session") || "{}"); } catch (e) { return {}; }
  }
  function saveSession() {
    sessionStorage.setItem(NS + "session", JSON.stringify(session));
  }
  function token() {
    return localStorage.getItem(NS + "token") || "";
  }
  function setToken(t, meta) {
    localStorage.setItem(NS + "token", t || "");
    localStorage.setItem(NS + "meta", JSON.stringify(meta || {}));
  }
  function meta() {
    try { return JSON.parse(localStorage.getItem(NS + "meta") || "{}"); } catch (e) { return {}; }
  }

  function setStatus(s) {
    statusEl.textContent = s;
    document.body.dataset.state = s.toLowerCase();
  }
  function showCaption(text) {
    captions.textContent = text || "";
  }
  function updateLaneLine() {
    var bits = [];
    if (session.dispute_type) bits.push(session.dispute_type === "home" ? "Home External Partner Dispute (Bakugo)" : "Business AutoQA Dispute");
    if (session.lane) bits.push(session.lane);
    if (session.p0_lane) bits.push(session.p0_lane);
    laneLine.textContent = bits.join(" · ");
  }

  function fillSelect(el, values, placeholder, selected) {
    el.innerHTML = "";
    var blank = document.createElement("option");
    blank.value = "";
    blank.textContent = placeholder;
    el.appendChild(blank);
    values.forEach(function (name) {
      var opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      el.appendChild(opt);
    });
    el.disabled = !values.length;
    if (selected) el.value = selected;
  }

  function fillLanes() {
    var lanes = AutoQAParse.LANES_BY_DISPUTE[session.dispute_type] || [];
    if (session.dispute_type === "home") session.lane = "Mono";
    fillSelect(laneSelectEl, lanes, "Choose lane", session.lane || "");
    fillP0();
  }

  function fillP0() {
    if (!session.dispute_type || !session.lane) {
      fillSelect(p0LaneEl, [], "Choose P0 reason", "");
      return;
    }
    fillSelect(p0LaneEl, AutoQAParse.p0For(session.dispute_type), "Choose P0 reason", session.p0_lane || "");
  }

  function showLanePick(on) {
    lanePick.classList.toggle("hidden", !on);
    if (on) {
      disputeTypeEl.value = session.dispute_type || "";
      fillLanes();
    }
  }

  function syncLaneKey() {
    session.project_lane = AutoQAParse.laneKey(session.dispute_type, session.lane);
  }

  function goDescribeScene() {
    showLanePick(true);
    updateLaneLine();
    saveSession();
    speakThen("Go ahead, describe the scene.", "READY", function () { state = "READY"; inputState = "READY"; setStatus("Listening"); listen(); });
  }

  function orb(s) { if (window.AutoQAOrb) AutoQAOrb.setState(s); }

  function hasFilipinoVoice() {
    var voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    for (var i = 0; i < voices.length; i++) {
      var lang = String(voices[i].lang || "").toLowerCase();
      if (lang.indexOf("fil") === 0 || lang.indexOf("tl") === 0) return true;
    }
    return false;
  }

  function setMic(mode) {
    if (!mic) return;
    mic.classList.remove("hidden", "wake-mic", "status-mic");
    if (mode === "hidden") {
      mic.classList.add("hidden");
      mic.removeAttribute("role");
      mic.tabIndex = -1;
      return;
    }
    if (mode === "status") {
      mic.classList.add("status-mic");
      mic.removeAttribute("role");
      mic.tabIndex = -1;
      mic.setAttribute("aria-hidden", "true");
      return;
    }
    mic.classList.add("wake-mic");
    mic.setAttribute("role", "button");
    mic.tabIndex = 0;
    mic.removeAttribute("aria-hidden");
  }

  function speakThen(text, nextState, after, englishAlt) {
    lastSpoken = text;
    showCaption(text);
    setStatus("Speaking");
    orb("talking");
    setMic(woken ? "status" : "wake");
    state = "SPEAKING";
    var finish = function (info) {
      if (info && info.fallbackEnglish && speakLang === "tl") showCaption(text);
      if (after) after();
      else enter(nextState);
    };
    if (TEST) {
      setTimeout(finish, 40);
      return;
    }
    var spoken = text;
    if (speakLang === "tl" && englishAlt && !hasFilipinoVoice()) spoken = englishAlt;
    AutoQAVoice.speak(spoken, speakLang, finish);
  }

  function listen() {
    interimEl.textContent = "";
    if (idle) {
      orb("idle");
      setStatus("Idle");
      setMic("wake");
    } else {
      orb(state === "PAUSED" ? "paused" : "listening");
      setStatus(state === "PAUSED" ? "Paused" : "Listening");
      setMic(micDenied ? "wake" : "status");
    }
    if (TEST || micDenied || !AutoQAVoice.hasRecognizer) {
      showTypeFallback(true);
      armSilence();
      return;
    }
    AutoQAVoice.start(onUtterance, function (t) { interimEl.textContent = t; }, onVoiceError);
    armSilence();
  }

  function showTypeFallback(on) {
    typeField.classList.toggle("hidden", !on);
    typeHint.classList.toggle("hidden", !on);
    if (on) typeField.focus();
  }

  function armSilence() {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = setTimeout(function () {
      if (state === "SPEAKING" || state === "THINKING" || state === "PAUSED" || state === "ENDED") return;
      goIdle();
    }, 30000);
  }

  function goIdle() {
    idle = true;
    AutoQAVoice.stop();
    orb("idle");
    setStatus("Idle");
    setMic("wake");
    showCaption("");
    if (!TEST && !micDenied && AutoQAVoice.hasRecognizer) {
      AutoQAVoice.start(onUtterance, function (t) { interimEl.textContent = t; }, onVoiceError);
    } else {
      showTypeFallback(true);
    }
  }

  function wakeFromIdle() {
    if (!idle) return;
    idle = false;
    silentCycles = 0;
    setMic("status");
  }

  function onVoiceError(err) {
    micDenied = err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture" || err === "mic-denied";
    setMic("wake");
    showTypeFallback(true);
    var hint = "Allow microphone and sound for this site in the browser lock icon, then click the mic again. You can also type and press Enter.";
    if (err === "audio-capture") hint = "The microphone is busy or missing. Close other apps using it, then click the mic again. You can also type and press Enter.";
    if (err === "language-not-supported") hint = "This browser cannot hear that language. Click the mic to try English recognition, or type and press Enter.";
    if (err === "service-not-allowed") hint = "Speech recognition is blocked. Allow it for this site, then click the mic again. You can also type and press Enter.";
    permHint.textContent = hint;
    permHint.classList.remove("hidden");
    showCaption(hint);
  }

  function enter(next) {
    state = next;
    inputState = next;
    saveSession();
    updateLaneLine();
    if (next === "AUTH") {
      showTypeFallback(true);
      typeField.placeholder = authEmail ? "6-digit code" : "Work email";
      speakThen(authEmail ? "Enter the 6-digit code." : "Enter your work email.", "AUTH", function () { state = "AUTH"; listen(); });
      return;
    }
    if (next === "ASK_PROJECT") {
      showLanePick(true);
      speakThen("Pick the project lane, or say it.", "ASK_PROJECT", function () { state = "ASK_PROJECT"; setStatus("Listening"); listen(); });
      return;
    }
    if (next === "ASK_P0") {
      showLanePick(true);
      speakThen("Pick the P0 lane, or say it.", "ASK_P0", function () { state = "ASK_P0"; setStatus("Listening"); listen(); });
      return;
    }
    if (next === "READY") {
      goDescribeScene();
      return;
    }
    if (next === "FOLLOW_UP") {
      state = "FOLLOW_UP";
      inputState = "FOLLOW_UP";
      if (!followUpSpoken) {
        followUpSpoken = true;
        speakThen(speakLang === "tl" ? "May follow-up ka ba, o next scene?" : "Any follow-up, or say next scene.", "FOLLOW_UP", function () {
          state = "FOLLOW_UP";
          inputState = "FOLLOW_UP";
          setStatus("Listening");
          listen();
        }, "Any follow-up, or say next scene.");
      } else {
        setStatus("Listening");
        listen();
      }
      return;
    }
    if (next === "PAUSED") {
      AutoQAVoice.stop();
      orb("paused");
      setStatus("Paused");
      showCaption("Paused. Say Nexus, continue, or tuloy.");
      AutoQAVoice.start(onUtterance, function () {}, onVoiceError);
      return;
    }
    if (next === "ENDED") {
      AutoQAVoice.cancelSpeak();
      AutoQAVoice.stop();
      sessionStorage.removeItem(NS + "session");
      localStorage.removeItem(NS + "token");
      session = {};
      orb("paused");
      setStatus("Ended");
      showCaption("Session ended. Reload the page to start again.");
      return;
    }
  }

  function clearAuth() {
    localStorage.removeItem(NS + "token");
    localStorage.removeItem(NS + "meta");
  }

  function recoverSession(question) {
    clearAuth();
    authEmail = "";
    if (question) pendingQuestion = question;
    state = "AUTH";
    inputState = "AUTH";
    showTypeFallback(true);
    typeField.placeholder = "Work email";
    speakThen("Session expired, please sign in again.", "AUTH");
  }

  function api(action, payload) {
    payload = payload || {};
    payload.session_token = token();
    return AutoQAApi.call(action, payload).then(function (res) {
      if (res && !res.ok && res.error && res.error.code === "auth" && action !== "verifyCode" && action !== "requestCode") {
        recoverSession(action === "ask" ? payload.question : pendingQuestion);
        res.recovered = true;
      }
      return res;
    });
  }

  function afterAuth() {
    var m = meta();
    session.display_name = m.display_name;
    session.role = m.role;
    saveSession();
    showLanePick(true);
    speakThen("Ready.", "ASK_PROJECT", function () {
      if (session.dispute_type && session.lane && session.p0_lane) goDescribeScene();
      else if (session.dispute_type) enter("ASK_P0");
      else enter("ASK_PROJECT");
      if (pendingQuestion && session.project_lane && session.p0_lane) ask(pendingQuestion);
    });
  }

  function ask(question) {
    pendingQuestion = "";
    state = "THINKING";
    setStatus("Thinking");
    orb("thinking");
    showCaption(question);
    AutoQAVoice.think();
    var followUp = !!(session.scene && session.turns && session.turns.length);
    if (!followUp) session.scene = question;
    session.turns = (session.turns || []).concat([{ role: "user", text: question }]).slice(-8);
    saveSession();
    var payload = {
      project: "AutoQA Dispute",
      dispute_type: session.dispute_type === "home" ? "Home External Partner Dispute (Bakugo)" : "Business AutoQA Dispute",
      lane: session.lane || "",
      project_lane: session.project_lane,
      p0_reason: session.p0_lane || AutoQAParse.ALL_REASONS,
      p0_lane: session.p0_lane || AutoQAParse.ALL_REASONS,
      question: question,
      scene: session.scene || question,
      follow_up: followUp,
      history: session.turns,
      prior_answer: session.last_answer || "",
      prior_citations: session.last_citations || [],
      recognition_locale: AutoQAVoice.getLocale(),
      original_language: AutoQAParse.detectLanguage(question, AutoQAVoice.getLocale())
    };
    var note = document.getElementById("offlineNote");
    var useRealtime = window.AutoQARealtime && (!TEST || /(?:\?|&)realtime=1(?:&|$)/.test(location.search));
    var realtimeAsk = useRealtime ? AutoQARealtime.ask(question, payload, token()).then(function (live) {
      if (!live.lookup) throw new Error("no lookup");
      payload.client_answer = live.answer;
      payload.client_citations = live.citations || [];
      if (note) note.classList.add("hidden");
      return api("ask", payload);
    }).catch(function () {
      if (note) note.classList.remove("hidden");
      return api("ask", payload);
    }) : api("ask", payload);
    realtimeAsk.then(function (res) {
      if (res && res.recovered) return;
      if (!res || !res.ok) {
        speakThen((res && res.error && res.error.message) || "I could not save that question. Please try again.", "FOLLOW_UP");
        return;
      }
      session.last_question_id = res.data.question_id;
      session.last_answer = res.data.answer_spoken || res.data.answer_en;
      session.last_citations = res.data.citations || [];
      lastAnswerEn = res.data.answer_en || spokenSafe(res.data);
      session.turns = (session.turns || []).concat([{ role: "assistant", text: lastAnswerEn }]).slice(-8);
      followUpSpoken = false;
      saveSession();
      orb("success");
      var spoken = res.data.answer_spoken || res.data.answer_en;
      if (!res.data.saved) spoken = "I could not confirm the save. " + spoken;
      speakThen(spoken, "FOLLOW_UP", null, lastAnswerEn);
    }).catch(function () {
      speakThen("The network failed. I kept your question and you can try again.", "FOLLOW_UP");
    });
  }

  function spokenSafe(data) {
    return (data && (data.answer_en || data.answer_spoken)) || "";
  }

  function startTicket(kind, text) {
    ticketDraft = { ticket_type: kind || "Issue", description: text || "", step: text ? "confirm" : "describe" };
    state = "TICKET";
    if (!ticketDraft.description) {
      speakThen("Please describe the " + ticketDraft.ticket_type.toLowerCase() + ".", "TICKET", function () { state = "TICKET"; listen(); });
    } else {
      speakThen("I will save a " + ticketDraft.ticket_type + " ticket: " + ticketDraft.description + ". Should I save it?", "TICKET", function () { state = "TICKET"; listen(); });
    }
  }

  function saveTicket() {
    api("createTicket", {
      project_lane: session.project_lane,
      p0_lane: session.p0_lane,
      ticket_type: ticketDraft.ticket_type,
      description: ticketDraft.description,
      related_question_id: session.last_question_id || ""
    }).then(function (res) {
      if (res && res.recovered) return;
      if (!res || !res.ok || !res.data.saved) {
        speakThen("The ticket was not saved. Please try again.", "FOLLOW_UP");
        return;
      }
      ticketDraft = null;
      speakThen("Ticket saved. The ID is " + res.data.ticket_id + ".", "FOLLOW_UP");
    });
  }

  function routeInstruction(text) {
    if (session.role !== "owner") {
      speakThen("Team members cannot change guidelines. I can create an improvement ticket instead. Should I?", "FOLLOW_UP");
      awaitingConfirm = "ticket-improve";
      ticketDraft = { ticket_type: "Improvement", description: text, step: "confirm" };
      return;
    }
    state = "OWNER_ROUTER";
    orb("thinking");
    api("routeInstruction", { instruction: text }).then(function (res) {
      if (res && res.recovered) return;
      if (!res || !res.ok) {
        speakThen((res && res.error && res.error.message) || "The instruction was not saved.", "FOLLOW_UP");
        return;
      }
      speakThen(res.data.result_en + " Instruction ID " + res.data.instruction_id + ".", "FOLLOW_UP");
    });
  }

  function applySlots(slots) {
    if (slots.project && session.project_lane && slots.project !== session.project_lane && state !== "ASK_PROJECT") {
      awaitingConfirm = "switch:" + slots.project;
      speakThen("You mentioned " + slots.project + ". Should I switch project and clear the current P0 lane?", state, function () { listen(); });
      return true;
    }
    if (/\bhome external\b|\bbakugo\b/i.test(slots.raw || "")) {
      session.dispute_type = "home";
      session.lane = "Mono";
    } else if (slots.project) {
      session.dispute_type = "business";
      session.lane = slots.project === "Business CWC" ? "Multicam + CWC" : slots.project;
    }
    if (slots.project || session.dispute_type) syncLaneKey();
    if (slots.p0) session.p0_lane = slots.p0;
    saveSession();
    updateLaneLine();
    return false;
  }

  function samePrompt(text) {
    var a = String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    var b = String(lastSpoken || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (!a || !b) return false;
    return a === b || b.indexOf(a) >= 0 && a.split(" ").length >= 4;
  }

  function onUtterance(text) {
    silentCycles = 0;
    lastActivity = Date.now();
    interimEl.textContent = "";
    if (samePrompt(text)) {
      listen();
      return;
    }
    AutoQAVoice.stop();
    if (idle) {
      wakeFromIdle();
      if (!/\b(nexus[, ]+continue|tuloy|continue|resume)\b/i.test(text) && inputState === "FOLLOW_UP") {
        handleText(text);
        return;
      }
    }
    handleText(text);
  }

  function handleText(text) {
    var raw = String(text || "").trim();
    if (!raw) { listen(); return; }
    showCaption(raw);

    if (inputState === "AUTH" || state === "AUTH") {
      if (!authEmail) {
        authEmail = raw;
        api("requestCode", { email: authEmail }).then(function (res) {
          var msg = (res.data && res.data.message) || "If that email is on the team list, a code was sent.";
          speakThen(msg, "AUTH");
        });
        return;
      }
      api("verifyCode", { email: authEmail, code: raw.replace(/\s/g, "") }).then(function (res) {
        if (!res.ok) { speakThen(res.error.message, "AUTH"); return; }
        setToken(res.data.session_token, res.data);
        api("getConfig", {}).then(function (cfg) {
          if (cfg && cfg.ok && cfg.data && cfg.data.p0) {
            session.p0_catalog = cfg.data.p0;
            fillP0();
          }
        });
        showTypeFallback(micDenied || !AutoQAVoice.hasRecognizer);
        afterAuth();
      });
      return;
    }

    if (inputState === "PAUSED" || state === "PAUSED") {
      if (/\b(nexus[, ]+continue|tuloy|continue|resume)\b/i.test(raw)) {
        enter(session.p0_lane ? "FOLLOW_UP" : "ASK_PROJECT");
      } else listen();
      return;
    }

    if (/\bworkspace dispute\b/i.test(raw)) {
      speakThen("Workspace Dispute is not available yet.", session.p0_lane ? "FOLLOW_UP" : (inputState || "ASK_PROJECT"));
      return;
    }

    var slots = AutoQAParse.parseSlots(raw, session.lane || session.project_lane);
    if (slots.command === "end") {
      speakThen("Goodbye. Session ended.", "ENDED", function () { enter("ENDED"); });
      return;
    }
    if (slots.command === "pause") { enter("PAUSED"); return; }
    if (slots.command === "resume") { enter(session.p0_lane ? "FOLLOW_UP" : "ASK_PROJECT"); return; }
    if (slots.command === "repeat") { speakThen(lastSpoken || "I have nothing to repeat yet.", state === "FOLLOW_UP" ? "FOLLOW_UP" : state); return; }
    if (slots.command === "stop_talking") { AutoQAVoice.cancelSpeak(); listen(); return; }
    if (slots.command === "english") { setRecognition("en-US"); speakLang = "en"; speakThen("I will speak English.", session.p0_lane ? "FOLLOW_UP" : state); return; }
    if (slots.command === "tagalog") { setRecognition("fil-PH"); speakLang = "tl"; speakThen("Magsasalita ako sa Tagalog.", session.p0_lane ? "FOLLOW_UP" : state, null, "I will speak Tagalog."); return; }
    if (slots.command === "change_project") { session.p0_lane = ""; session.project_lane = ""; saveSession(); enter("ASK_PROJECT"); return; }
    if (slots.command === "change_p0") { session.p0_lane = ""; saveSession(); enter("ASK_P0"); return; }
    if (slots.command === "instruction" || /^nexus[, ]+new instruction/i.test(raw)) { routeInstruction(raw); return; }
    if (slots.command === "ticket") {
      var kind = /block/i.test(raw) ? "Blocker" : (/suggest/i.test(raw) ? "Improvement" : "Issue");
      startTicket(kind, AutoQAParse.looksLikeQuestion(raw) ? "" : "");
      return;
    }

    if (awaitingConfirm) {
      if (slots.command === "yes") {
        if (awaitingConfirm.indexOf("switch:") === 0) {
          session.project_lane = awaitingConfirm.slice(7);
          session.p0_lane = "";
          awaitingConfirm = "";
          saveSession();
          enter("ASK_P0");
          return;
        }
        if (awaitingConfirm === "ticket-improve" || (ticketDraft && ticketDraft.step === "confirm")) {
          awaitingConfirm = "";
          saveTicket();
          return;
        }
      }
      if (slots.command === "no") {
        awaitingConfirm = "";
        ticketDraft = null;
        speakThen("Okay, cancelled.", "FOLLOW_UP");
        return;
      }
    }

    if ((inputState === "TICKET" || state === "TICKET") && ticketDraft) {
      if (ticketDraft.step === "describe") {
        ticketDraft.description = raw;
        ticketDraft.step = "confirm";
        speakThen("I will save a " + ticketDraft.ticket_type + " ticket: " + raw + ". Should I save it?", "TICKET", function () { state = "TICKET"; listen(); });
        return;
      }
      if (slots.command === "yes") { saveTicket(); return; }
      if (slots.command === "no") { ticketDraft = null; speakThen("Ticket cancelled.", "FOLLOW_UP"); return; }
    }

    var hadProject = !!session.project_lane;
    var hadP0 = !!session.p0_lane;
    if (applySlots(slots)) return;

    if (slots.businessOnly) {
      speakThen("Which business lane: Multicam, Multicam plus CWC, Mono, or Ego Exo?", "ASK_PROJECT", function () { state = "ASK_PROJECT"; listen(); });
      return;
    }

    if (!session.project_lane) {
      if (slots.question || AutoQAParse.looksLikeQuestion(raw)) pendingQuestion = raw;
      if (slots.project && slots.p0) {
        if (pendingQuestion) { ask(pendingQuestion); return; }
        enter("READY");
        return;
      }
      if (slots.project) { enter(slots.p0 ? "READY" : "ASK_P0"); return; }
      speakThen("I did not catch the project. Please say Business Multicam, Multicam plus CWC, Mono, Ego Exo, Home External, or Bakugo.", "ASK_PROJECT", function () { state = "ASK_PROJECT"; listen(); });
      return;
    }

    if (!session.p0_lane) {
      if (slots.question) pendingQuestion = raw;
      if (slots.p0) {
        if (pendingQuestion) { ask(pendingQuestion); return; }
        enter("READY");
        return;
      }
      speakThen("Please name the P0 lane, or say general.", "ASK_P0", function () { state = "ASK_P0"; listen(); });
      return;
    }

    if (!hadP0 && session.p0_lane && !slots.question && (inputState === "ASK_P0" || inputState === "ASK_PROJECT" || !hadProject)) {
      if (pendingQuestion) { ask(pendingQuestion); return; }
      enter("READY");
      return;
    }

    if (/\b(new scene|next scene)\b/i.test(raw) || /^(next)$/i.test(raw.trim())) {
      session.scene = "";
      session.turns = [];
      session.last_answer = "";
      session.last_citations = [];
      followUpSpoken = false;
      saveSession();
      goDescribeScene();
      return;
    }
    if ((inputState === "FOLLOW_UP" || state === "FOLLOW_UP") && /^(that's it|thats it|tapos|yun lang|go ahead)$/i.test(raw.trim())) {
      followUpSpoken = true;
      setStatus("Listening");
      listen();
      return;
    }
    if (state === "FOLLOW_UP" && /^(yes|yeah|oo)$/i.test(raw) && !session.scene) {
      enter("READY");
      return;
    }

    ask(raw);
  }

  function setRecognition(locale) {
    var next = locale === "en-US" ? "en-US" : "fil-PH";
    localStorage.setItem(NS + "recog", next);
    if (recogLangEl) recogLangEl.value = next;
    if (window.AutoQAVoice) AutoQAVoice.setLocale(next);
  }

  function boot() {
    AutoQAOrb.start(document.getElementById("orb"));
    setRecognition(localStorage.getItem(NS + "recog") || "fil-PH");
    if (recogLangEl) {
      recogLangEl.addEventListener("change", function () {
        setRecognition(recogLangEl.value);
      });
    }
    if (AutoQAApi.isDemo()) demoBanner.classList.remove("hidden");
    typeField.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        var v = typeField.value;
        typeField.value = "";
        handleText(v);
      }
    });
    disputeTypeEl.addEventListener("change", function () {
      if (disputeTypeEl.value === "workspace") {
        disputeTypeEl.value = session.dispute_type || "";
        speakThen("Workspace Dispute is not available yet.", inputState || "ASK_PROJECT");
        return;
      }
      session.dispute_type = disputeTypeEl.value;
      session.lane = session.dispute_type === "home" ? "Mono" : "";
      session.p0_lane = "";
      syncLaneKey();
      saveSession();
      fillLanes();
      updateLaneLine();
    });
    laneSelectEl.addEventListener("change", function () {
      session.lane = laneSelectEl.value;
      session.p0_lane = "";
      syncLaneKey();
      saveSession();
      fillP0();
      updateLaneLine();
    });
    p0LaneEl.addEventListener("change", function () {
      session.p0_lane = p0LaneEl.value;
      syncLaneKey();
      saveSession();
      updateLaneLine();
      if (session.dispute_type && session.lane && session.p0_lane) goDescribeScene();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "/" && document.activeElement !== typeField) {
        ev.preventDefault();
        showTypeFallback(true);
      } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && document.activeElement !== typeField && state !== "BOOT") {
        showTypeFallback(true);
      }
    });

    function unlockMedia(done) {
      try {
        var u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch (e) {}
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          done(true);
        }).catch(function () { done(false); });
      } else done(true);
    }

    function wakeUp() {
      if (woken && !idle && !micDenied) return;
      unlockMedia(function (ok) {
        if (!ok) {
          micDenied = true;
          onVoiceError("not-allowed");
          if (!woken) {
            woken = true;
            begin();
          }
          return;
        }
        micDenied = false;
        if (AutoQAVoice.unlockAudio) AutoQAVoice.unlockAudio();
        permHint.classList.add("hidden");
        if (idle) {
          wakeFromIdle();
          listen();
          return;
        }
        woken = true;
        setMic("status");
        begin();
      });
    }
    mic.addEventListener("click", wakeUp);
    mic.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        wakeUp();
      }
    });
    document.addEventListener("pointerdown", function () {
      if (idle) {
        wakeFromIdle();
        listen();
      }
    });
    document.addEventListener("keydown", function () {
      if (idle) {
        wakeFromIdle();
        listen();
      }
    });

    AutoQAApi.health().then(function () {
      if (!TEST && !sessionStorage.getItem(NS + "woke")) {
        setMic("wake");
        showCaption("");
        setStatus("Ready");
      } else {
        woken = true;
        setMic("status");
        begin();
      }
    }).catch(function () {
      woken = true;
      setMic("status");
      begin();
    });
  }

  function begin() {
    sessionStorage.setItem(NS + "woke", "1");
    var m = meta();
    if (token() && m.expiry && Number(m.expiry) > Date.now()) {
      session.display_name = m.display_name;
      session.role = m.role;
      showLanePick(true);
      speakThen("Welcome back.", "ASK_PROJECT", function () {
        if (session.dispute_type && session.lane && session.p0_lane) goDescribeScene();
        else if (session.dispute_type) enter("ASK_P0");
        else enter("ASK_PROJECT");
      });
    } else {
      speakThen("Enter your work email.", "AUTH");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.AutoQAApp = {
    handleText: handleText,
    getState: function () { return inputState || state; },
    getSession: function () { return session; },
    getStore: function () { return window.AutoQADemo && AutoQADemo.store; }
  };
})();
