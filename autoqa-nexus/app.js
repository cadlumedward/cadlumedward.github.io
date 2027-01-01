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
    if (session.project_lane) bits.push(session.project_lane);
    if (session.p0_lane) bits.push(session.p0_lane);
    laneLine.textContent = bits.join(" · ");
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
      silentCycles += 1;
      if (silentCycles >= 2) goIdle();
      else listen();
    }, 18000);
  }

  function goIdle() {
    idle = true;
    AutoQAVoice.stop();
    orb("idle");
    setStatus("Idle");
    setMic("wake");
    showCaption("Idle. Click the mic, tap, or speak to continue.");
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
      speakThen(authEmail
        ? "Please type the 6-digit code from your email, then press Enter."
        : "Please type your work email, then press Enter. I will send a one-time code.", "AUTH", function () { state = "AUTH"; listen(); });
      return;
    }
    if (next === "ASK_PROJECT") {
      speakThen("Which project are you working on: Business Multicam, Multicam plus CWC, Mono, Ego Exo, Home External, or Bakugo?", "ASK_PROJECT", function () { state = "ASK_PROJECT"; setStatus("Listening"); listen(); });
      return;
    }
    if (next === "ASK_P0") {
      var ex = AutoQAParse.p0Examples(session.project_lane).join(", ");
      speakThen("Which P0 lane are you working on? For example: " + ex + ", or say general.", "ASK_P0", function () { state = "ASK_P0"; setStatus("Listening"); listen(); });
      return;
    }
    if (next === "READY") {
      speakThen("What is your question?", "READY", function () { state = "READY"; setStatus("Listening"); listen(); });
      return;
    }
    if (next === "FOLLOW_UP") {
      speakThen("Do you have another question for the same lane?", "FOLLOW_UP", function () { state = "FOLLOW_UP"; setStatus("Listening"); listen(); });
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

  function api(action, payload) {
    payload = payload || {};
    payload.session_token = token();
    return AutoQAApi.call(action, payload);
  }

  function afterAuth() {
    var m = meta();
    session.display_name = m.display_name;
    session.role = m.role;
    saveSession();
    speakThen("Hello " + (m.display_name || "") + ". I am AutoQA Cad Nexus.", "ASK_PROJECT", function () {
      if (session.project_lane && session.p0_lane) enter(pendingQuestion ? "THINKING" : "READY");
      else if (session.project_lane) enter("ASK_P0");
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
    api("ask", {
      project: "AutoQA Dispute",
      project_lane: session.project_lane,
      p0_lane: session.p0_lane || "General",
      question: question,
      recognition_locale: AutoQAVoice.getLocale(),
      original_language: AutoQAParse.detectLanguage(question, AutoQAVoice.getLocale())
    }).then(function (res) {
      if (!res || !res.ok) {
        speakThen((res && res.error && res.error.message) || "I could not save that question. Please try again.", "FOLLOW_UP");
        return;
      }
      session.last_question_id = res.data.question_id;
      session.last_answer = res.data.answer_spoken || res.data.answer_en;
      lastAnswerEn = res.data.answer_en || spokenSafe(res.data);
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
    if (slots.project) session.project_lane = slots.project;
    if (slots.p0) session.p0_lane = slots.p0;
    saveSession();
    updateLaneLine();
    return false;
  }

  function onUtterance(text) {
    silentCycles = 0;
    lastActivity = Date.now();
    interimEl.textContent = "";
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
          if (cfg && cfg.ok && cfg.data && cfg.data.p0) session.p0_catalog = cfg.data.p0;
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

    var slots = AutoQAParse.parseSlots(raw, session.project_lane);
    if (slots.language === "tl" || slots.language === "tl-en") speakLang = "tl";

    if (slots.command === "end") {
      speakThen("Goodbye. Session ended.", "ENDED", function () { enter("ENDED"); });
      return;
    }
    if (slots.command === "pause") { enter("PAUSED"); return; }
    if (slots.command === "resume") { enter(session.p0_lane ? "FOLLOW_UP" : "ASK_PROJECT"); return; }
    if (slots.command === "repeat") { speakThen(lastSpoken || "I have nothing to repeat yet.", state === "FOLLOW_UP" ? "FOLLOW_UP" : state); return; }
    if (slots.command === "stop_talking") { AutoQAVoice.cancelSpeak(); listen(); return; }
    if (slots.command === "english") { speakLang = "en"; AutoQAVoice.setLocale("en-US"); speakThen("I will speak English.", session.p0_lane ? "FOLLOW_UP" : state); return; }
    if (slots.command === "tagalog") { speakLang = "tl"; AutoQAVoice.setLocale("fil-PH"); speakThen("Magsasalita ako sa Tagalog.", session.p0_lane ? "FOLLOW_UP" : state, null, "I will speak Tagalog."); return; }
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

    if (state === "FOLLOW_UP" && /^(yes|yeah|oo)$/i.test(raw)) {
      enter("READY");
      return;
    }
    if (state === "FOLLOW_UP" && /^(no|nope|hindi)$/i.test(raw)) {
      enter("PAUSED");
      return;
    }

    ask(raw);
  }

  function boot() {
    AutoQAOrb.start(document.getElementById("orb"));
    if (AutoQAApi.isDemo()) demoBanner.classList.remove("hidden");
    typeField.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        var v = typeField.value;
        typeField.value = "";
        handleText(v);
      }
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
      speakThen("Welcome back" + (m.display_name ? ", " + m.display_name : "") + ".", "ASK_PROJECT", function () {
        if (session.project_lane && session.p0_lane) enter("FOLLOW_UP");
        else if (session.project_lane) enter("ASK_P0");
        else enter("ASK_PROJECT");
      });
    } else {
      speakThen("Hello. I am AutoQA Cad Nexus, here for AutoQA Dispute questions.", "AUTH");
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
